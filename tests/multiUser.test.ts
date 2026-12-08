import { describe, expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'

/*
 * The hosted worker keeps one app instance for the whole isolate, so two
 * signed-in students share it. The owner must come from the request, never from
 * a value the app remembers: otherwise one visitor's request can be answered
 * with another's notebook.
 */

const USER = 'x-test-user'

const app = createApp(openDatabase(':memory:'), {}, {
  getUser: (request) => {
    const sub = request.headers.get(USER)
    return sub ? { sub } : null
  },
})

const call = (sub: string, path: string, method = 'GET', body?: unknown) =>
  app.request(`http://localhost${path}`, {
    method,
    headers: {
      Origin: 'http://localhost',
      'Content-Type': 'application/json',
      [USER]: sub,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

const dataFor = async (sub: string): Promise<WorkspaceData> =>
  (await (await call(sub, '/api/data')).json()) as WorkspaceData

describe('two signed-in users', () => {
  test('are told the workspace is on an account, locals are not', async () => {
    expect((await dataFor('user-alice')).account).toEqual({
      hosted: true,
      guest: false,
      guestNotebooks: 0,
    })

    const local = createApp(openDatabase(':memory:'), {})
    const answer = await local.request('http://localhost/api/data', {
      headers: { Origin: 'http://localhost' },
    })
    const data = (await answer.json()) as WorkspaceData
    expect(data.account).toEqual({
      hosted: false,
      guest: false,
      guestNotebooks: 0,
    })
  })

  test('can work as a guest, and are told so', async () => {
    const guest = createApp(openDatabase(':memory:'), {}, {
      getUser: () => ({ sub: 'guest-0b1f2c3d', guest: true }),
    })
    const answer = await guest.request('http://localhost/api/data', {
      headers: { Origin: 'http://localhost' },
    })
    const data = (await answer.json()) as WorkspaceData
    expect(data.account).toEqual({
      hosted: true,
      guest: true,
      guestNotebooks: 0,
    })
    // A guest still gets a workspace of their own to write into.
    expect(data.notebooks).toHaveLength(1)
  })

  test('never see each other’s notebook', async () => {
    const aliceFirst = await dataFor('user-alice')
    const bobFirst = await dataFor('user-bob')
    const aliceBook = aliceFirst.notebooks[0]!
    const bobBook = bobFirst.notebooks[0]!
    expect(bobBook.id).not.toBe(aliceBook.id)

    await call('user-alice', `/api/notebooks/${aliceBook.id}`, 'PATCH', {
      name: 'Alice book',
    })
    await call('user-bob', `/api/notebooks/${bobBook.id}`, 'PATCH', {
      name: 'Bob book',
    })
    await call('user-alice', '/api/tasks', 'POST', {
      title: 'Alice only',
      priority: 'normal',
    })
    await call('user-bob', '/api/tasks', 'POST', {
      title: 'Bob only',
      priority: 'normal',
    })

    // Sixteen overlapping reads, the way two accounts actually arrive.
    const reads = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        dataFor(index % 2 === 0 ? 'user-bob' : 'user-alice'),
      ),
    )
    for (const [index, workspace] of reads.entries()) {
      const alice = index % 2 === 1
      expect(workspace.notebooks.map((book) => book.name)).toEqual([
        alice ? 'Alice book' : 'Bob book',
      ])
      expect(workspace.tasks.map((task) => task.title)).toEqual([
        alice ? 'Alice only' : 'Bob only',
      ])
    }
  })
})
