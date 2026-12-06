import { expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import type { WorkspaceData } from '../src/shared/types'

/*
 * The Library keeps three references side by side: the NCERT book, the
 * supplementary books a student adds, and their own class notes. Each piece
 * says which one it is, that answer survives a backup, and choosing a reference
 * keeps the others out of the answer.
 */

const make = () => {
  const app = createApp(openDatabase(':memory:'), {})
  const call = (path: string, method = 'GET', body?: unknown) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const data = async () =>
    (await (await call('/api/data')).json()) as WorkspaceData
  return { app, call, data }
}

test('each piece of material says which reference it is', async () => {
  const { call, data } = make()
  for (const [kind, title] of [
    ['ncert', 'Light — Reflection and Refraction'],
    ['book', 'Concepts of Physics — chapter 10'],
    ['notes', 'Monday, physics period'],
  ] as const) {
    const response = await call('/api/sources', 'POST', {
      subjectId: null,
      title,
      origin: 'Pasted',
      body: 'A paragraph of text about mirrors.',
      kind,
    })
    expect(response.status).toBe(201)
  }
  const kinds = (await data()).sources.map((source) => source.kind)
  expect(kinds.sort()).toEqual(['book', 'ncert', 'notes'])
})

test('material that names no reference is kept as a book', async () => {
  const { call, data } = make()
  await call('/api/sources', 'POST', {
    subjectId: null,
    title: 'The chapter I scanned',
    origin: 'Pasted',
    body: 'Some text.',
  })
  await call('/api/sources', 'POST', {
    subjectId: null,
    title: 'Filed in the wrong place',
    origin: 'Pasted',
    body: 'Some text.',
    kind: 'podcast',
  })
  expect((await data()).sources.map((source) => source.kind)).toEqual([
    'book',
    'book',
  ])
})

test('a piece can be moved to another reference, and comes back in a backup', async () => {
  const { call, data } = make()
  const created = await call('/api/sources', 'POST', {
    subjectId: null,
    title: 'Chapter 6 · Life processes',
    origin: 'Pasted',
    body: 'Nutrition, respiration, transportation and excretion.',
    kind: 'book',
  })
  const source = (await created.json()).source
  const moved = await call(`/api/sources/${source.id}`, 'PATCH', {
    subjectId: null,
    title: source.title,
    origin: source.origin,
    body: source.body,
    kind: 'ncert',
  })
  expect(moved.status).toBe(200)
  expect((await moved.json()).source.kind).toBe('ncert')

  const file = await (await call('/api/export')).json()
  expect(file.version).toBe(7)
  expect(file.notebooks[0].sources[0].kind).toBe('ncert')

  const restored = make()
  const imported = await restored.call('/api/import', 'POST', file)
  expect(imported.status).toBe(200)
  expect((await restored.data()).sources[0]!.kind).toBe('ncert')
})

test('a chapter is stored on the material, so a rename keeps it', async () => {
  const { call, data } = make()
  const created = await call('/api/sources', 'POST', {
    subjectId: null,
    title: 'Light – Reflection and Refraction',
    origin: 'NCERT',
    body: 'The mirror formula and the sign convention.',
    kind: 'ncert',
    chapter: 'Light – Reflection and Refraction',
  })
  const source = (await created.json()).source
  expect(source.chapter).toBe('Light – Reflection and Refraction')

  // The student renames their own copy of the chapter.
  const renamed = await call(`/api/sources/${source.id}`, 'PATCH', {
    subjectId: null,
    title: 'My summary of light',
    origin: source.origin,
    body: source.body,
    kind: 'ncert',
    chapter: source.chapter,
  })
  expect(renamed.status).toBe(200)
  const after = (await renamed.json()).source
  expect(after.title).toBe('My summary of light')
  expect(after.chapter).toBe('Light – Reflection and Refraction')

  // And the chapter travels with the item in a backup.
  const file = await (await call('/api/export')).json()
  expect(file.notebooks[0].sources[0].chapter).toBe(
    'Light – Reflection and Refraction',
  )
  const restored = make()
  await restored.call('/api/import', 'POST', file)
  expect((await restored.data()).sources[0]!.chapter).toBe(
    'Light – Reflection and Refraction',
  )
})

test('a backup written before references still imports, as books', async () => {
  const source = make()
  await source.call('/api/sources', 'POST', {
    subjectId: null,
    title: 'Old material',
    origin: 'Pasted',
    body: 'Written before the Library had references.',
    kind: 'ncert',
  })
  const file = await (await source.call('/api/export')).json()
  // A file from the previous version: no kind on any row.
  file.version = 5
  for (const notebook of file.notebooks)
    for (const row of notebook.sources) delete row.kind

  const restored = make()
  expect((await restored.call('/api/import', 'POST', file)).status).toBe(200)
  expect((await restored.data()).sources[0]!.kind).toBe('book')
})

test('a transformation asked of the NCERT book reads only the NCERT book', async () => {
  const { call } = make()
  const subject = await call('/api/subjects', 'POST', {
    name: 'Science',
    color: '#3f6b52',
    teacher: '',
    examDate: '',
  })
  const subjectId = (await subject.json()).subject.id
  await call('/api/sources', 'POST', {
    subjectId,
    title: 'Light — NCERT chapter 10',
    origin: 'Pasted',
    body: 'The mirror formula relates the object and image distances.',
    kind: 'ncert',
  })
  // Class notes were chosen, and this subject holds none, so the NCERT chapter
  // is left out rather than read behind the student's back.
  const empty = await call('/api/library/transform', 'POST', {
    subjectId,
    kind: 'summary',
    reference: 'notes',
  })
  expect(empty.status).toBe(400)
  expect((await empty.json()).error).toContain('Add some material to Science')
})
