import { describe, expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite.ts'
import { ensureSchema } from '../src/server/db.ts'
import {
  GUEST_COOKIE,
  MAX_GUEST_WORKSPACES,
  guestLimit,
  guestOwner,
  guestWorkspaces,
  newGuest,
  pickViewer,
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
