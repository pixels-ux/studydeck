import { expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import type { NotebookSummary, Notebook, WorkspaceData } from '../src/shared/types'
import { ensureSchema, scopedOwner } from '../src/server/db'
import type { SqlDatabase } from '../src/server/sql'
import { cardKey } from '../src/shared/revision'

/*
 * A student can keep several notebooks. Opening one should be a choice between
 * two books, so the picker reads what each holds, and two books can never share
 * a name that the picker would show twice.
 */

const USER = 'x-notebook-user'

const make = () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {}, {
    getUser: (request) => {
      const sub = request.headers.get(USER)
      return sub ? { sub } : null
    },
  })
  const call = (
    path: string,
    method = 'GET',
    body?: unknown,
    sub = 'student',
    notebook?: string,
  ) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        [USER]: sub,
        ...(notebook ? { 'X-Notebook': notebook } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const data = async (sub = 'student', notebook?: string) =>
    (await (await call('/api/data', 'GET', undefined, sub, notebook)).json()) as
      WorkspaceData
  const summaries = async (sub = 'student') =>
    (
      (await (await call('/api/notebooks', 'GET', undefined, sub)).json()) as {
        summaries: Record<string, NotebookSummary>
      }
    ).summaries
  return { app, db, call, data, summaries }
}

test('the picker reads what each notebook holds, and only that notebook', async () => {
  const { call, data, summaries } = make()
  const open = (await data()).notebookId

  const subject = (
    (await (
      await call('/api/subjects', 'POST', { name: 'Science', color: '#3f6b52' })
    ).json()) as { subject: { id: string } }
  ).subject.id
  const task = (
    (await (
      await call('/api/tasks', 'POST', {
        title: 'Finish the worksheet',
        dueDate: '2026-12-08',
        priority: 'normal',
        details: '',
        done: false,
      })
    ).json()) as { task: { id: string } }
  ).task
  await call('/api/notes', 'POST', { title: 'Light', body: 'Mirrors flip.' })
  await call('/api/sources', 'POST', {
    title: 'Electricity',
    origin: 'Pasted',
    body: 'Current is the flow of charge.',
    kind: 'ncert',
  })
  await call('/api/syllabus', 'POST', {
    subjectId: subject,
    chapter: 'Electricity',
    done: true,
  })

  const second = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Personal' })
    ).json()) as { notebook: { id: string } }
  ).notebook.id
  // One task belongs to the second book, and nothing else does.
  await call(
    '/api/tasks',
    'POST',
    { title: 'Call grandmother', dueDate: '', priority: 'low', details: '', done: false },
    'student',
    second,
  )

  const counts = await summaries()
  expect(counts[open]).toEqual({
    subjects: 1,
    tasksDue: 1,
    notes: 1,
    cardsDue: 0,
    material: 1,
    chapters: 1,
  })
  expect(counts[second]).toEqual({
    subjects: 0,
    tasksDue: 1,
    notes: 0,
    cardsDue: 0,
    material: 0,
    chapters: 0,
  })

  // Finishing the work takes it out of the due count.
  await call(`/api/tasks/${task.id}`, 'PATCH', {
    title: 'Finish the worksheet',
    dueDate: '2026-12-08',
    priority: 'normal',
    details: '',
    done: true,
  })
  expect((await summaries())[open]?.tasksDue).toBe(0)
})

test('the picker says how many cards each notebook has due', async () => {
  const { call, summaries, data } = make()
  const open = (await data()).notebookId
  const second = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Biology' })
    ).json()) as { notebook: { id: string } }
  ).notebook.id
  await call(
    '/api/notes',
    'POST',
    {
      title: 'Nutrition',
      body: 'Q: What is chlorophyll?\nA: The green pigment.\n\nQ: Where does photosynthesis happen?\nA: In the chloroplast.',
    },
    'student',
    second,
  )
  expect((await summaries())[second]?.cardsDue).toBe(2)
  expect((await summaries())[open]?.cardsDue).toBe(0)
})

test('a rewritten question is a new card, not an answered one', async () => {
  const { call, summaries, data } = make()
  const open = (await data()).notebookId
  const saved = (await (
    await call('/api/notes', 'POST', {
      title: 'Cells',
      body: 'Q: What is a cell?\nA: The unit of life.',
    })
  ).json()) as { note: { id: string } }
  const queue = (await (await call('/api/review')).json()) as {
    cards: { key: string }[]
  }
  const answered = await call('/api/review', 'POST', {
    noteId: saved.note.id,
    cardKey: queue.cards[0]!.key,
    result: 'good',
  })
  expect(answered.status).toBe(200)
  // Answered well: the one card is scheduled for tomorrow, so nothing is due.
  expect((await summaries())[open]?.cardsDue).toBe(0)

  // Rewriting the question leaves a card nobody has answered, so one is due.
  await call(`/api/notes/${saved.note.id}`, 'PATCH', {
    title: 'Cells',
    body: 'Q: What is a nucleus?\nA: The control centre of the cell.',
  })
  expect((await summaries())[open]?.cardsDue).toBe(1)

  // A note with no cards left owes nothing: the old answer cannot make the
  // count go below zero.
  await call(`/api/notes/${saved.note.id}`, 'PATCH', {
    title: 'Cells',
    body: 'A cell is the unit of life.',
  })
  expect((await summaries())[open]?.cardsDue).toBe(0)
})

test('a deck whose cards were never counted is repaired on the next start', async () => {
  const db = openDatabase(':memory:')
  await ensureSchema(db)
  const home = (await (
    await createApp(db).request('http://localhost/api/data')
  ).json()) as WorkspaceData
  const owner = scopedOwner(home.notebookId)
  const write = (id: string, body: string) =>
    db
      .prepare(
        'INSERT INTO study_notes (id, owner_sub, subject_id, title, body, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, 1, 1)',
      )
      .bind(id, owner, id, body)
      .run()

  // One deck the app counted as it was saved...
  await write('counted', 'Q: a?\nA: b.')
  await db
    .prepare(
      'INSERT INTO card_entries (owner_sub, note_id, card_key) VALUES (?, ?, ?)',
    )
    .bind(owner, 'counted', cardKey('a?'))
    .run()
  // ...and one that arrived without its inventory, the way an import used to.
  await write('missed', 'Q: c?\nA: d.\n\nQ: e?\nA: f.')

  // A fresh process on the same database, like a worker starting up: the repair
  // runs again instead of deciding it already had its one turn.
  // Counts the card rows a start tries to add, so a start that finds nothing
  // missing is seen to write nothing.
  let added = 0
  const cold = () =>
    new Proxy(db, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver)
        if (typeof value !== 'function') return value
        if (property === 'prepare')
          return (sql: string) => {
            if (/INSERT[^;]*INTO\s+card_entries/i.test(sql)) added += 1
            return target.prepare(sql)
          }
        return value.bind(target)
      },
    }) as unknown as SqlDatabase
  const summaries = async () =>
    ((await (
      await createApp(cold()).request('http://localhost/api/notebooks')
    ).json()) as { summaries: Record<string, NotebookSummary> }).summaries

  await ensureSchema(cold())
  expect((await summaries())[home.notebookId]?.cardsDue).toBe(3)
  expect(added).toBe(2)

  // The next start finds the inventory already complete and writes nothing.
  await ensureSchema(cold())
  expect((await summaries())[home.notebookId]?.cardsDue).toBe(3)
  expect(added).toBe(2)
})

test('a deleted notebook keeps its work until its undo window closes', async () => {
  const { app, db, call, data } = make()
  const home = (await data()).notebookId
  await call('/api/notes', 'POST', { title: 'Light', body: 'Mirrors flip.' })
  const second = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Personal' })
    ).json()) as { notebook: { id: string } }
  ).notebook.id

  expect((await call(`/api/notebooks/${home}`, 'DELETE')).status).toBe(200)
  expect((await data()).notebookId).toBe(second)

  // The undo strip's one job: the book comes back with everything it held.
  expect((await call(`/api/notebooks/${home}/restore`, 'POST')).status).toBe(200)
  const back = await data('student', home)
  expect(back.notebookId).toBe(home)
  expect(back.notes.map((note) => note.title)).toEqual(['Light'])

  // Delete again and let the window pass: the next list empties it for good.
  await call(`/api/notebooks/${home}`, 'DELETE')
  await db
    .prepare('UPDATE notebooks SET deleted_at = 1 WHERE id = ?')
    .bind(home)
    .run()
  const listed = (await (await call('/api/notebooks')).json()) as {
    notebooks: Notebook[]
  }
  expect(listed.notebooks.map((b) => b.id)).toEqual([second])
  const left = await db
    .prepare('SELECT COUNT(*) AS n FROM study_notes WHERE owner_sub = ?')
    .bind(scopedOwner(home))
    .first<{ n: number }>()
  expect(left?.n).toBe(0)
  expect((await call(`/api/notebooks/${home}/restore`, 'POST')).status).toBe(404)
})

test('a book that comes back after its name was taken returns beside it', async () => {
  const { call, data } = make()
  const home = (await data()).notebookId
  const other = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Personal' })
    ).json()) as { notebook: { id: string } }
  ).notebook.id
  expect((await call(`/api/notebooks/${home}`, 'DELETE')).status).toBe(200)
  expect(
    (await call('/api/notebooks', 'POST', { name: 'My notebook' })).status,
  ).toBe(200)
  const restored = (
    await (await call(`/api/notebooks/${home}/restore`, 'POST')).json()
  ) as { notebook: { name: string } }
  expect(restored.notebook.name).toBe('My notebook (restored)')
})

test('two notebooks cannot share a name, and a book may keep its own', async () => {
  const { call, data } = make()
  const first = (await data()).notebooks[0]!
  const second = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Personal' })
    ).json()) as { notebook: { id: string } }
  ).notebook.id

  // A new book may not take a name already listed, whatever its case.
  expect(
    (await call('/api/notebooks', 'POST', { name: 'personal' })).status,
  ).toBe(409)
  // Nor may a rename land on the other book's name…
  expect(
    (
      await call(`/api/notebooks/${second}`, 'PATCH', {
        name: first.name,
      })
    ).status,
  ).toBe(409)
  // …while saving a book under its own name is not a clash.
  expect(
    (await call(`/api/notebooks/${second}`, 'PATCH', { name: 'Personal' }))
      .status,
  ).toBe(200)
  expect(
    (await call(`/api/notebooks/${first.id}`, 'PATCH', { name: 'Term 1' }))
      .status,
  ).toBe(200)
  expect((await call('/api/notebooks', 'POST', { name: 'term 1' })).status).toBe(
    409,
  )
})

test('one student’s picker never counts another student’s notebooks', async () => {
  const { call, summaries } = make()
  const mine = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Mine' }, 'alice')
    ).json()) as { notebook: { id: string } }
  ).notebook.id
  const theirs = (
    (await (
      await call('/api/notebooks', 'POST', { name: 'Theirs' }, 'bob')
    ).json()) as { notebook: { id: string } }
  ).notebook.id
  await call(
    '/api/tasks',
    'POST',
    { title: 'Only Alice’s', dueDate: '', priority: 'normal', details: '', done: false },
    'alice',
    mine,
  )

  const alice = await summaries('alice')
  const bob = await summaries('bob')
  expect(Object.keys(alice).sort()).not.toContain(theirs)
  expect(Object.keys(bob).sort()).not.toContain(mine)
  expect(alice[mine]?.tasksDue).toBe(1)
  expect(bob[theirs]?.tasksDue).toBe(0)
})
