import { describe, expect, test } from 'bun:test'
import { GUEST_COOKIE, guestOwner, newGuest } from '../src/node/guest.ts'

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
})
