import { describe, expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'

const DATE = '2026-12-07'

function harness() {
  const db = openDatabase(':memory:')
  const app = createApp(db)
  const call = (
    path: string,
    method = 'GET',
    body?: unknown,
    notebook?: string,
  ) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        ...(notebook ? { 'x-notebook': notebook } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const data = async (notebook?: string) =>
    (await (await call('/api/data', 'GET', undefined, notebook)).json()) as WorkspaceData
  return { db, call, data }
}

describe('planner', () => {
  test('adds a line to a day, ticks it and removes it', async () => {
    const { call, data } = harness()

    const created = await call('/api/planner', 'POST', {
      date: DATE,
      title: 'Football practice',
      done: false,
    })
    expect(created.status).toBe(201)
    const item = ((await created.json()) as { item: WorkspaceData['planner'][number] })
      .item
    expect(item).toMatchObject({
      date: DATE,
      title: 'Football practice',
      done: false,
    })
    expect(typeof item.createdAt).toBe('number')

    expect((await data()).planner).toEqual([item])

    const ticked = await call(`/api/planner/${item.id}`, 'PATCH', {
      date: DATE,
      title: 'Football practice',
      done: true,
    })
    expect(ticked.status).toBe(200)
    expect((await data()).planner[0]?.done).toBe(true)

    expect((await call(`/api/planner/${item.id}`, 'DELETE')).status).toBe(200)
    expect((await data()).planner).toEqual([])
  })

  test('refuses a line without a title or with a date it cannot read', async () => {
    const { call, data } = harness()

    for (const body of [
      { date: DATE, title: '   ', done: false },
      { date: 'tomorrow', title: 'Read a chapter', done: false },
    ]) {
      const response = await call('/api/planner', 'POST', body)
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: string }).error).toBeTruthy()
    }
    expect((await data()).planner).toEqual([])
  })

  test('cuts a long title to the column it has room for', async () => {
    const { call, data } = harness()

    const response = await call('/api/planner', 'POST', {
      date: DATE,
      title: `  ${'x'.repeat(200)}  `,
      done: false,
    })
    expect(response.status).toBe(201)
    expect((await data()).planner[0]?.title).toHaveLength(120)
  })

  test('answers 404 for a line that is not there', async () => {
    const { call } = harness()

    expect(
      (
        await call('/api/planner/missing', 'PATCH', {
          date: DATE,
          title: 'Anything',
          done: true,
        })
      ).status,
    ).toBe(404)
    expect((await call('/api/planner/missing', 'DELETE')).status).toBe(404)
  })

  test('keeps each notebook to its own week', async () => {
    const { call, data } = harness()
    const second = (
      (await (await call('/api/notebooks', 'POST', { name: 'Personal' })).json()) as {
        notebook: { id: string }
      }
    ).notebook.id

    const item = (
      (await (
        await call('/api/planner', 'POST', {
          date: DATE,
          title: 'Chemistry revision',
          done: false,
        })
      ).json()) as { item: { id: string } }
    ).item

    expect((await data(second)).planner).toEqual([])
    expect(
      (
        await call(
          `/api/planner/${item.id}`,
          'PATCH',
          { date: DATE, title: 'Hijacked', done: true },
          second,
        )
      ).status,
    ).toBe(404)
    expect((await data()).planner[0]?.title).toBe('Chemistry revision')
  })

  test('travels in a backup and comes back on import', async () => {
    const source = harness()
    await source.call('/api/planner', 'POST', {
      date: DATE,
      title: 'Call grandmother',
      done: true,
    })

    const file = (await (await source.call('/api/export')).json()) as {
      notebooks: { planner: unknown[] }[]
    }
    expect(file.notebooks[0]?.planner).toHaveLength(1)

    const target = harness()
    expect((await target.call('/api/import', 'POST', file)).status).toBe(200)
    expect((await target.data()).planner).toMatchObject([
      { date: DATE, title: 'Call grandmother', done: true },
    ])
  })
})
