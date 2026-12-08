import { describe, expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite.ts'
import { createApp } from '../src/server/app.ts'
import {
  ensureSchema,
  NOTEBOOK_UNDO_MS,
  scopedOwner,
} from '../src/server/db.ts'
import {
  GUEST_COOKIE,
  MAX_GUEST_WORKSPACES,
  guestLimit,
  guestOwner,
  guestWorkspaces,
  newGuest,
  pickViewer,
  purgeGuestWorkspaces,
} from '../src/node/guest.ts'

const ID = '3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab'

const request = (cookie?: string) =>
  new Request('https://studydeck.example/api/data', {
    headers: cookie === undefined ? {} : { cookie },
  })

describe('guest workspaces', () => {
  test('reads the owner out of the cookie', () => {
    expect(guestOwner(request(`${GUEST_COOKIE}=${ID}`))).toBe(`guest-${ID}`)
    // Other cookies on the same request are left alone.
    expect(
      guestOwner(request(`theme=dark; ${GUEST_COOKIE}=${ID}; other=1`)),
    ).toBe(`guest-${ID}`)
  })

  test('refuses a missing, malformed or foreign cookie', () => {
    expect(guestOwner(request())).toBeNull()
    expect(guestOwner(request('theme=dark'))).toBeNull()
    expect(guestOwner(request(`${GUEST_COOKIE}=`))).toBeNull()
    expect(guestOwner(request(`${GUEST_COOKIE}=not-a-uuid`))).toBeNull()
    expect(guestOwner(request(`${GUEST_COOKIE}=${ID}x`))).toBeNull()
  })

  test('hands out a fresh id and a cookie that lasts', () => {
    const first = newGuest()
    const second = newGuest()
    expect(first.owner).toStartWith('guest-')
    expect(first.owner).not.toBe(second.owner)
    expect(first.cookie).toContain(`${GUEST_COOKIE}=`)
    expect(first.cookie).toContain('Path=/')
    expect(first.cookie).toContain('HttpOnly')
    expect(first.cookie).toContain('SameSite=Lax')
    // The id in the cookie is the owner the worker will read back.
    const id = first.cookie.split(';')[0]!.split('=')[1]!
    expect(guestOwner(request(`${GUEST_COOKIE}=${id}`))).toBe(first.owner)
  })

  test('an account wins over a guest cookie on the same request', () => {
    const both = request(`${GUEST_COOKIE}=${ID}`)
    expect(pickViewer({ sub: 'user-42' }, both)).toEqual({ sub: 'user-42' })
    expect(pickViewer(null, both)).toEqual({
      sub: `guest-${ID}`,
      guest: true,
    })
    expect(pickViewer(null, request())).toBeNull()
  })

  test('reads the cap from the deployment, and refuses a bad one', () => {
    expect(guestLimit('25')).toBe(25)
    expect(guestLimit(7)).toBe(7)
    for (const bad of ['', '0', '-3', 'many', '2.5', undefined, null])
      expect(guestLimit(bad)).toBe(MAX_GUEST_WORKSPACES)
  })

  test('counts only the guest workspaces in the database', async () => {
    const db = openDatabase(':memory:')
    await ensureSchema(db)
    const add = (id: string, owner: string) =>
      db
        .prepare(
          'INSERT INTO notebooks (id, owner_sub, name, created_at) VALUES (?, ?, ?, ?)',
        )
        .bind(id, owner, 'Book', 0)
        .run()

    await add('b-local', 'local')
    await add('b-account', 'user-42')
    expect(await guestWorkspaces(db)).toBe(0)

    await add('b-guest', `guest-${ID}`)
    expect(await guestWorkspaces(db)).toBe(1)
  })
})

describe('purging guest workspaces', () => {
  const OTHER = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f'

  const add = (
    db: ReturnType<typeof openDatabase>,
    id: string,
    owner: string,
    deletedAt = 0,
  ) =>
    db
      .prepare(
        'INSERT INTO notebooks (id, owner_sub, name, created_at, deleted_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(id, owner, 'Book', 0, deletedAt)
      .run()

  const note = (db: ReturnType<typeof openDatabase>, id: string, owner: string) =>
    db
      .prepare(
        `INSERT INTO study_notes (id, owner_sub, title, body, created_at, updated_at)
         VALUES (?, ?, 'Cells', 'Q: A?', 1, 1)`,
      )
      .bind(id, owner)
      .run()

  test('removes an empty guest workspace, keeps one with a note', async () => {
    const db = openDatabase(':memory:')
    await ensureSchema(db)
    await add(db, 'b-empty', `guest-${ID}`)
    await add(db, 'b-note', `guest-${OTHER}`)
    await note(db, 'n-1', scopedOwner('b-note', `guest-${OTHER}`))

    expect(await purgeGuestWorkspaces(db)).toBe(1)
    expect(await guestWorkspaces(db)).toBe(1)
    const kept = await db
      .prepare("SELECT id FROM notebooks WHERE owner_sub LIKE 'guest-%'")
      .all<{ id: string }>()
    expect(kept.results.map((row) => row.id)).toEqual(['b-note'])
  })

  test('removes a deleted guest notebook once its undo window passes', async () => {
    const db = openDatabase(':memory:')
    await ensureSchema(db)
    const now = 1_700_000_000_000
    await add(db, 'b-old', `guest-${ID}`, now - NOTEBOOK_UNDO_MS - 1)
    await note(db, 'n-old', scopedOwner('b-old', `guest-${ID}`))
    await add(db, 'b-recent', `guest-${OTHER}`, now - 1)
    await note(db, 'n-recent', scopedOwner('b-recent', `guest-${OTHER}`))

    expect(await purgeGuestWorkspaces(db, now)).toBe(1)
    const left = await db
      .prepare("SELECT id FROM notebooks WHERE owner_sub LIKE 'guest-%'")
      .all<{ id: string }>()
    expect(left.results.map((row) => row.id)).toEqual(['b-recent'])
    const rows = await db
      .prepare('SELECT COUNT(*) AS count FROM study_notes')
      .first<{ count: number }>()
    expect(rows?.count).toBe(1)
  })

  test('leaves accounts and a guest with class setup alone', async () => {
    const db = openDatabase(':memory:')
    await ensureSchema(db)
    await add(db, 'b-local', 'local')
    await add(db, 'b-account', 'user-42')
    await add(db, 'b-setup', `guest-${ID}`)
    await db
      .prepare(
        `INSERT INTO profiles (owner_sub, class_level, school_days, school_start, school_end, period_length, study_hours, setup_at)
         VALUES (?, 10, '0,1,2,3,4', 480, 900, 45, 3, 1)`,
      )
      .bind(`guest-${ID}`)
      .run()

    expect(await purgeGuestWorkspaces(db)).toBe(0)
    expect(await guestWorkspaces(db)).toBe(1)
  })

  test('a guest can remove its own whole workspace', async () => {
    const db = openDatabase(':memory:')
    const app = createApp(db, {}, {
      getUser: () => ({ sub: `guest-${ID}`, guest: true }),
    })
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`http://localhost${path}`, {
        method,
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    await call('GET', '/api/data')
    expect(
      (
        await call('POST', '/api/notes', {
          title: 'Cells',
          body: 'Q: What is a cell?\nA: The unit of life.',
        })
      ).status,
    ).toBe(201)

    expect((await call('DELETE', '/api/guest')).status).toBe(200)
    const rows = await db
      .prepare('SELECT COUNT(*) AS count FROM notebooks WHERE owner_sub = ?')
      .bind(`guest-${ID}`)
      .first<{ count: number }>()
    expect(rows?.count).toBe(0)

    // An account cannot use the guest exit.
    const account = createApp(db, {}, { getUser: () => ({ sub: 'user-42' }) })
    const refused = await account.request('http://localhost/api/guest', {
      method: 'DELETE',
      headers: { Origin: 'http://localhost' },
    })
    expect(refused.status).toBe(403)
  })
})
