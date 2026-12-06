import { expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import type { WorkspaceData } from '../src/shared/types'
import { cardKey, parseCards } from '../src/shared/revision'

/*
 * Undoing a deleted deck should not start its cards over: the schedule, the
 * answers logged and the one answer still takeable back come with it. The
 * server keeps them beside the delete, and the restore puts them all back under
 * the deck's own id.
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
  return { call, data }
}

const DECK = 'Q: What is a real image?\nA: One formed by rays that actually meet.'

test('undoing a deleted deck keeps its review progress', async () => {
  const { call, data } = make()
  const created = await call('/api/notes', 'POST', {
    subjectId: null,
    title: 'Reflection rules',
    body: DECK,
  })
  const note = (await created.json()).note
  const card = parseCards(DECK)[0]!

  const graded = await call('/api/review', 'POST', {
    noteId: note.id,
    cardKey: cardKey(card.question),
    result: 'good',
  })
  expect(graded.status).toBe(200)
  const scheduled = (await data()).review
  expect(scheduled.total).toBe(1)

  const deleted = await call(`/api/notes/${note.id}`, 'DELETE')
  const kept = ((await deleted.json()) as { kept: unknown }).kept
  expect((await data()).review.total).toBe(0)

  const back = await call('/api/notes/restore', 'POST', { kept })
  expect(back.status).toBe(201)
  const restored = (await back.json()).note
  expect(restored.id).toBe(note.id)
  expect(restored.title).toBe('Reflection rules')
  // The card is back on the day it earned, not fresh again.
  expect((await data()).review).toEqual(scheduled)
})

test('a copy that does not read as a deck is refused', async () => {
  const { call } = make()
  const empty = await call('/api/notes/restore', 'POST', { kept: {} })
  expect(empty.status).toBe(400)
  const untitled = await call('/api/notes/restore', 'POST', {
    kept: { note: { id: crypto.randomUUID(), title: '  ', body: '   ' } },
  })
  expect(untitled.status).toBe(400)
})

test('undoing twice puts back one deck, not two', async () => {
  const { call, data } = make()
  const created = await call('/api/notes', 'POST', {
    subjectId: null,
    title: 'Life processes',
    body: 'Q: What is nutrition?\nA: Taking in food for energy.',
  })
  const note = (await created.json()).note
  const deleted = await call(`/api/notes/${note.id}`, 'DELETE')
  const kept = ((await deleted.json()) as { kept: unknown }).kept
  expect((await call('/api/notes/restore', 'POST', { kept })).status).toBe(201)
  expect((await call('/api/notes/restore', 'POST', { kept })).status).toBe(200)
  expect((await data()).notes).toHaveLength(1)
})
