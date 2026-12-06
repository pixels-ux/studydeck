import { expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { cardKey } from '../src/shared/revision'

const call = (
  app: ReturnType<typeof createApp>,
  path: string,
  method = 'GET',
  body?: unknown,
) =>
  app.request(`http://localhost${path}`, {
    method,
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

const note = async (
  app: ReturnType<typeof createApp>,
  title: string,
  body: string,
) => {
  const response = await call(app, '/api/notes', 'POST', {
    subjectId: null,
    title,
    body,
  })
  return (await response.json()).note.id as string
}

test('a note written as Q:/A: pairs becomes a deck Review can hand out', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const id = await note(
    app,
    'Reflection rules',
    [
      'Q: What is the first law of reflection?',
      'A: The angle of incidence equals the angle of reflection.',
      '',
      'Q: Where do the incident ray, the normal and the reflected ray lie?',
      'A: In the same plane.',
    ].join('\n'),
  )

  const decks = (await (
    await call(app, '/api/review/decks')
  ).json()) as {
    decks: { noteId: string; noteTitle: string; total: number; fresh: number }[]
  }
  expect(decks.decks).toHaveLength(1)
  expect(decks.decks[0]).toMatchObject({
    noteId: id,
    noteTitle: 'Reflection rules',
    total: 2,
    fresh: 2,
  })

  const queue = (await (await call(app, '/api/review')).json()) as {
    cards: { question: string; noteId: string }[]
  }
  expect(queue.cards.map((card) => card.question)).toContain(
    'What is the first law of reflection?',
  )

  // Grading a hand-written card is the same request as a Library deck's.
  const graded = await call(app, '/api/review', 'POST', {
    noteId: id,
    cardKey: cardKey('What is the first law of reflection?'),
    result: 'good',
  })
  expect(graded.status).toBe(200)
})

test('notes with no pairs stay notes, and a slides deck stays slides', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  await note(app, 'Light and reflection', 'Angle of incidence equals angle of reflection.')
  await note(
    app,
    'Slides · Light',
    'Q: What is a mirror?\nA: A surface that reflects light.',
  )

  const decks = (await (
    await call(app, '/api/review/decks')
  ).json()) as { decks: unknown[] }
  expect(decks.decks).toHaveLength(0)
})

test('a deck started for a chapter is empty until an answer is written', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  // A new deck starts as a title and nothing else: no instruction text and no
  // empty Q:/A: pair left behind in the student's notebook.
  const id = await note(
    app,
    'Flashcards · Science · Light – Reflection and Refraction',
    '',
  )

  const workspace = (await (await call(app, '/api/data')).json()) as {
    notes: { id: string; body: string }[]
  }
  expect(workspace.notes.find((note) => note.id === id)?.body).toBe('')

  const empty = (await (
    await call(app, '/api/review/decks')
  ).json()) as { decks: unknown[] }
  expect(empty.decks).toHaveLength(0)

  const saved = await call(app, `/api/notes/${id}`, 'PATCH', {
    subjectId: null,
    title: 'Flashcards · Science · Light – Reflection and Refraction',
    body: [
      'Every pair below is a card for Light – Reflection and Refraction.',
      '',
      'Q: What makes a real image?',
      'A: Rays that actually meet after reflection.',
    ].join('\n'),
  })
  expect(saved.status).toBe(200)

  const decks = (await (
    await call(app, '/api/review/decks')
  ).json()) as { decks: { noteId: string; total: number }[] }
  expect(decks.decks).toHaveLength(1)
  expect(decks.decks[0]).toMatchObject({ noteId: id, total: 1 })
})

test('a note still needs a title or some words', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const blank = await call(app, '/api/notes', 'POST', {
    subjectId: null,
    title: '',
    body: '',
  })
  expect(blank.status).toBe(400)

  const titled = await call(app, '/api/notes', 'POST', {
    subjectId: null,
    title: 'Names to learn',
    body: '',
  })
  expect(titled.status).toBe(201)
  expect((await titled.json()).note).toMatchObject({
    title: 'Names to learn',
    body: '',
  })
})

/*
 * The daily queue reads across a signed-in student's notebooks, so it has to
 * scope each one to that student. Scoping to the local owner instead leaves the
 * queue empty no matter how many decks the student has.
 */
test('a signed-in student’s queue finds the decks in their notebook', async () => {
  const app = createApp(openDatabase(':memory:'), {}, {
    getUser: (request) => {
      const sub = request.headers.get('x-test-user')
      return sub ? { sub } : null
    },
  })
  const headers = { 'x-test-user': 'note-user' }
  const signedIn = (path: string, method = 'GET', body?: unknown) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  await signedIn('/api/notes', 'POST', {
    subjectId: null,
    title: 'Reflection rules',
    body: 'Q: What is the first law of reflection?\nA: The angle of incidence equals the angle of reflection.',
  })

  const queue = (await (await signedIn('/api/review')).json()) as {
    cards: { question: string }[]
    summary: { total: number }
  }
  expect(queue.summary.total).toBe(1)
  expect(queue.cards.map((card) => card.question)).toContain(
    'What is the first law of reflection?',
  )
})
