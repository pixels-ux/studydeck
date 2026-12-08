import { describe, expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite'
import { BACKUP_KEEP } from '../src/server/backups'
import { BACKUP_CHUNK, dbBackups } from '../src/server/dbBackups'
import { createApp } from '../src/server/app'
import { ensureSchema } from '../src/server/db'
import type { WorkspaceData } from '../src/shared/types'

/*
 * The hosted app has no folder beside a data file, so its automatic copies live
 * in the same database as the workspace. Everything the local folder promises
 * has to hold here too: a copy before a wipe, the newest seven, a restore that
 * only touches the account that asked, and nothing left behind by a guest.
 */

const USER = 'x-test-user'
const CARRIES_GUEST = 'x-test-guest'
const GUEST = 'guest-3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab'

async function harness(options: { now?: () => number } = {}) {
  const db = openDatabase(':memory:')
  await ensureSchema(db)
  const hosted = dbBackups(db, options)
  const app = createApp(db, {}, {
    getUser: (request) => {
      const sub = request.headers.get(USER)
      return sub ? { sub, guest: sub.startsWith('guest-') } : null
    },
    guestOwner: (request) => request.headers.get(CARRIES_GUEST),
    backups: hosted.store,
    automaticBackups: hosted.policy,
  })
  const call = (
    sub: string,
    path: string,
    method = 'GET',
    body?: unknown,
    carriesGuest = false,
  ) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        [USER]: sub,
        ...(carriesGuest ? { [CARRIES_GUEST]: GUEST } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const copies = async (sub: string) =>
    (
      (await (await call(sub, '/api/backups')).json()) as {
        backups: { name: string; summary: string; notebooks: string[]; bytes: number }[]
      }
    ).backups
  return { db, hosted, app, call, copies }
}

describe('hosted automatic backups', () => {
  test('a write earns a copy Settings lists and can put back', async () => {
    const { call, copies } = await harness()
    await call('user-a', '/api/notes', 'POST', {
      title: 'Light',
      body: 'Light is both a wave and a particle.',
    })

    const listed = await copies('user-a')
    expect(listed).toHaveLength(1)
    expect(listed[0]!.notebooks).toEqual(['My notebook'])
    expect(listed[0]!.summary).toBe('1 notebook · 1 note')
    expect(listed[0]!.bytes).toBeGreaterThan(0)

    // A bad edit. Within the half hour, editing does not churn the store.
    const data = (await (await call('user-a', '/api/data')).json()) as WorkspaceData
    const note = data.notes[0]!
    await call('user-a', `/api/notes/${note.id}`, 'PATCH', {
      title: 'Light',
      body: 'Rewritten badly.',
    })
    expect(await copies('user-a')).toHaveLength(1)

    const restored = await call(
      'user-a',
      `/api/backups/${encodeURIComponent(listed[0]!.name)}/restore`,
      'POST',
    )
    expect(restored.status).toBe(200)
    const back = (await (await call('user-a', '/api/data')).json()) as WorkspaceData
    expect(back.notes[0]!.body).toBe('Light is both a wave and a particle.')

    // The restore copied what it replaced, and kept the copy it put back.
    const after = await copies('user-a')
    expect(after).toHaveLength(2)
    expect(after.map((copy) => copy.name)).toContain(listed[0]!.name)
  })

  test('a workspace that already has rows is copied on its next write', async () => {
    // A student who wrote before this release: rows, but no copy yet.
    const db = openDatabase(':memory:')
    await ensureSchema(db)
    const before = createApp(db, {})
    await before.request('http://localhost/api/notes', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'From before', body: 'Kept.' }),
    })

    const hosted = dbBackups(db)
    const app = createApp(db, {}, {
      backups: hosted.store,
      automaticBackups: hosted.policy,
    })
    // A read alone is not a write: it must not pay for an export.
    await app.request('http://localhost/api/data')
    expect(await hosted.store.list('local')).toHaveLength(0)

    await app.request('http://localhost/api/tasks', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Homework',
        dueDate: '',
        priority: 'normal',
        details: '',
        done: false,
      }),
    })
    const listed = await hosted.store.list('local')
    expect(listed).toHaveLength(1)
    expect(listed[0]!.summary).toBe('1 notebook · 1 note · 1 task')
  })

  test('only the newest seven copies stay', async () => {
    let clock = 1_700_000_000_000
    const { hosted } = await harness({ now: () => clock })
    const read = async () =>
      JSON.stringify({
        app: 'Studydeck',
        notebooks: [
          {
            notebook: { name: 'Book' },
            notes: [{ title: `copy-${clock}`, body: 'x' }],
          },
        ],
      })

    for (let index = 0; index < BACKUP_KEEP + 3; index += 1) {
      await hosted.policy.after('POST', '/api/notes', true, 'user-a', read)
      clock += 31 * 60 * 1000
    }

    const kept = await hosted.store.list('user-a')
    expect(kept).toHaveLength(BACKUP_KEEP)
    // Newest first, so the oldest kept copy is the fourth one written.
    const titles: string[] = []
    for (const copy of kept) {
      const body = await hosted.store.read('user-a', copy.name)
      titles.push(JSON.parse(body!).notebooks[0].notes[0].title)
    }
    expect(titles.at(-1)).toBe(`copy-${1_700_000_000_000 + 3 * 31 * 60 * 1000}`)
    expect(new Set(kept.map((copy) => copy.name)).size).toBe(BACKUP_KEEP)
  })

  test('a copy bigger than one D1 row is split and read back whole', async () => {
    const { hosted } = await harness()
    const long = 'x'.repeat(BACKUP_CHUNK * 2 + 123)
    const body = JSON.stringify({
      app: 'Studydeck',
      notebooks: [
        { notebook: { name: 'Big' }, notes: [{ title: 'Long', body: long }] },
      ],
    })
    await hosted.policy.after('POST', '/api/notes', true, 'user-a', async () => body)

    const [copy] = await hosted.store.list('user-a')
    expect(copy!.bytes).toBeGreaterThan(BACKUP_CHUNK * 2)
    expect(await hosted.store.read('user-a', copy!.name)).toBe(body)
  })

  test('copies belong to one account and cannot be restored by another', async () => {
    const { call, copies } = await harness()
    await call('user-a', '/api/notes', 'POST', {
      title: 'Alice only',
      body: 'a',
    })

    expect(await copies('user-b')).toHaveLength(0)
    const alice = (await copies('user-a'))[0]!
    const stolen = await call(
      'user-b',
      `/api/backups/${encodeURIComponent(alice.name)}/restore`,
      'POST',
    )
    expect(stolen.status).toBe(404)
    const unanswered = await call('user-a', '/api/backups/nope/restore', 'POST')
    expect(unanswered.status).toBe(404)
  })

  test('a restore puts back only the account that asked', async () => {
    const { call, copies } = await harness()
    await call('user-a', '/api/notes', 'POST', { title: 'Alice note', body: 'a' })
    const alice = (await copies('user-a'))[0]!
    await call('user-b', '/api/notes', 'POST', { title: 'Bob note', body: 'b' })

    const restored = await call(
      'user-a',
      `/api/backups/${encodeURIComponent(alice.name)}/restore`,
      'POST',
    )
    expect(restored.status).toBe(200)

    const bob = (await (await call('user-b', '/api/data')).json()) as WorkspaceData
    expect(bob.notebooks).toHaveLength(1)
    expect(bob.notes.map((note) => note.title)).toEqual(['Bob note'])
  })

  test('a guest workspace takes its copies to the account, or drops them', async () => {
    const { call, copies } = await harness()
    await call(GUEST, '/api/notes', 'POST', {
      title: 'Cells',
      body: 'Q: What is a cell?\nA: The unit of life.',
    })
    expect(await copies(GUEST)).toHaveLength(1)

    // Signing in and keeping the notebooks keeps the safety net with them.
    const claimed = await call(
      'user-a',
      '/api/account/claim',
      'POST',
      undefined,
      true,
    )
    expect(claimed.status).toBe(200)
    expect(await copies(GUEST)).toHaveLength(0)
    expect(await copies('user-a')).toHaveLength(1)
  })

  test('dropping a guest workspace drops its copies too', async () => {
    const { call, copies } = await harness()
    await call(GUEST, '/api/notes', 'POST', {
      title: 'Again',
      body: 'Q: What is a chromosome?\nA: A thread of DNA.',
    })
    expect(await copies(GUEST)).toHaveLength(1)
    expect((await call(GUEST, '/api/guest', 'DELETE')).status).toBe(200)
    expect(await copies(GUEST)).toHaveLength(0)
  })
})
