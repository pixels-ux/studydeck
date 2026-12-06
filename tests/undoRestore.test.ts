import { expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'

/*
 * Undo puts a deleted row back by writing it again, so each of these endpoints
 * has to accept the snapshot the app holds after the delete: the same fields in,
 * the same row out. This holds that contract for the four things a student can
 * delete from the notebook.
 */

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

test('a deleted task written back is the same task', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const made = await call(app, '/api/tasks', 'POST', {
    subjectId: null,
    title: 'Finish the lab report',
    dueDate: '2026-12-09',
    priority: 'high',
    details: 'Pages 40-42',
  })
  const task = (await made.json()).task
  await call(app, `/api/tasks/${task.id}`, 'DELETE')

  const back = await call(app, '/api/tasks', 'POST', {
    subjectId: task.subjectId,
    title: task.title,
    dueDate: task.dueDate,
    priority: task.priority,
    details: task.details,
    done: task.done,
  })
  expect(back.status).toBe(201)
  expect((await back.json()).task).toMatchObject({
    title: 'Finish the lab report',
    dueDate: '2026-12-09',
    priority: 'high',
    details: 'Pages 40-42',
    done: false,
  })
})

test('a deleted note written back is the same note', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const body = 'Q: What is a real image?\nA: Rays that meet after reflection.'
  const made = await call(app, '/api/notes', 'POST', {
    subjectId: null,
    title: 'Reflection rules',
    body,
  })
  const note = (await made.json()).note
  await call(app, `/api/notes/${note.id}`, 'DELETE')

  const back = await call(app, '/api/notes', 'POST', {
    subjectId: note.subjectId,
    title: note.title,
    body: note.body,
  })
  expect(back.status).toBe(201)
  expect((await back.json()).note).toMatchObject({
    title: 'Reflection rules',
    body,
  })
})

test('a deleted Library item written back is the same item', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const made = await call(app, '/api/sources', 'POST', {
    subjectId: null,
    title: 'Light — NCERT chapter 10',
    origin: 'Pasted',
    body: 'Reflection of light, spherical mirrors and the mirror formula.',
  })
  const source = (await made.json()).source
  await call(app, `/api/sources/${source.id}`, 'DELETE')

  const back = await call(app, '/api/sources', 'POST', {
    subjectId: source.subjectId,
    title: source.title,
    origin: source.origin,
    body: source.body,
  })
  expect(back.status).toBe(201)
  expect((await back.json()).source).toMatchObject({
    title: 'Light — NCERT chapter 10',
    origin: 'Pasted',
    body: 'Reflection of light, spherical mirrors and the mirror formula.',
  })
})

test('a deleted planner line written back is the same line', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const made = await call(app, '/api/planner', 'POST', {
    date: '2026-12-09',
    title: 'Return library books',
  })
  const item = (await made.json()).item
  await call(app, `/api/planner/${item.id}`, 'DELETE')

  const back = await call(app, '/api/planner', 'POST', {
    date: item.date,
    title: item.title,
    done: item.done,
  })
  expect(back.status).toBe(201)
  expect((await back.json()).item).toMatchObject({
    date: '2026-12-09',
    title: 'Return library books',
    done: false,
  })
})
