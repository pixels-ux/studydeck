import { describe, expect, test } from 'bun:test'
import { openDatabase } from '../src/node/sqlite.ts'
import { ensureSchema } from '../src/server/db.ts'
import type { SqlDatabase } from '../src/server/sql.ts'
import worker from '../src/node/worker.ts'
import type { WorkspaceData } from '../src/shared/types.ts'

/*
 * The worker itself, with the local SQLite adapter standing in for D1 and a
 * stub for the asset binding. Signing in is not exercised here: the account's
 * precedence over a guest cookie is covered in tests/guest.test.ts.
 */

const ORIGIN = 'https://studydeck.example'

function environment(overrides: Record<string, unknown> = {}) {
  return {
    DB: openDatabase(':memory:'),
    ASSETS: {
      fetch: async () =>
        new Response('<!doctype html><title>Studydeck</title>', {
          headers: { 'Content-Type': 'text/html' },
        }),
    },
    FREEBUFF_CLIENT_ID: 'client-1',
    FREEBUFF_ISSUER: 'https://freebuff.com/oidc',
    APP_ORIGIN: ORIGIN,
    ...overrides,
  } as any
}

const cookieOf = (response: Response): string =>
  response.headers.get('set-cookie')?.split(';')[0] ?? ''

describe('the worker /guest route', () => {
  test('hands a browser a workspace of its own', async () => {
    const env = environment()
    const response = await worker.fetch(new Request(`${ORIGIN}/guest`), env, {})
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/')
    const cookie = cookieOf(response)
    expect(cookie).toStartWith('studydeck_guest=')

    // That cookie is what opens the workspace.
    const data = await worker.fetch(
      new Request(`${ORIGIN}/api/data`, { headers: { cookie } }),
      env,
      {},
    )
    expect(data.status).toBe(200)
    const body = (await data.json()) as WorkspaceData
    expect(body.account).toEqual({
      hosted: true,
      guest: true,
      guestNotebooks: 0,
    })
    expect(body.notebooks).toHaveLength(1)
  })

  test('does not hand the same browser a second workspace', async () => {
    const env = environment()
    const first = await worker.fetch(new Request(`${ORIGIN}/guest`), env, {})
    const again = await worker.fetch(
      new Request(`${ORIGIN}/guest`, {
        headers: { cookie: cookieOf(first) },
      }),
      env,
      {},
    )
    expect(again.status).toBe(303)
    expect(again.headers.get('location')).toBe('/')
    expect(again.headers.get('set-cookie')).toBeNull()
  })

  test('sends the visitor to sign in once the cap is reached', async () => {
    const env = environment({ MAX_GUEST_WORKSPACES: '1' })
    const db = env.DB as SqlDatabase
    await ensureSchema(db)
    await db
      .prepare(
        'INSERT INTO notebooks (id, owner_sub, name, created_at) VALUES (?, ?, ?, ?)',
      )
      .bind('b-guest', 'guest-3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab', 'Book', 0)
      .run()
    // A note keeps the workspace from looking emptied out.
    await db
      .prepare(
        `INSERT INTO study_notes (id, owner_sub, title, body, created_at, updated_at)
         VALUES (?, ?, 'Cells', 'Q: A?', 1, 1)`,
      )
      .bind(
        'guest-3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab:b-guest',
        'guest-3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab:b-guest',
      )
      .run()

    const response = await worker.fetch(new Request(`${ORIGIN}/guest`), env, {})
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/?guest=full')
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  test('clears an empty guest workspace before counting the cap', async () => {
    const env = environment({ MAX_GUEST_WORKSPACES: '1' })
    const db = env.DB as SqlDatabase
    await ensureSchema(db)
    // At the cap, but holding nothing: it must not turn a visitor away.
    await db
      .prepare(
        'INSERT INTO notebooks (id, owner_sub, name, created_at) VALUES (?, ?, ?, ?)',
      )
      .bind('b-empty', 'guest-3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab', 'Book', 0)
      .run()

    const response = await worker.fetch(new Request(`${ORIGIN}/guest`), env, {})
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/')
    expect(cookieOf(response)).toStartWith('studydeck_guest=')
  })

  test('accepts only a GET', async () => {
    const env = environment()
    const response = await worker.fetch(
      new Request(`${ORIGIN}/guest`, { method: 'POST' }),
      env,
      {},
    )
    expect(response.status).toBe(405)
  })

  test('keeps automatic copies of a guest workspace in the database', async () => {
    const env = environment()
    const started = await worker.fetch(new Request(`${ORIGIN}/guest`), env, {})
    const cookie = cookieOf(started)

    const made = await worker.fetch(
      new Request(`${ORIGIN}/api/notes`, {
        method: 'POST',
        headers: {
          cookie,
          origin: ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Light',
          body: 'Light is both a wave and a particle.',
        }),
      }),
      env,
      {},
    )
    expect(made.status).toBe(201)

    const listed = (await (
      await worker.fetch(
        new Request(`${ORIGIN}/api/backups`, { headers: { cookie } }),
        env,
        {},
      )
    ).json()) as { backups: { name: string; summary: string }[] }
    expect(listed.backups).toHaveLength(1)
    expect(listed.backups[0]!.summary).toBe('1 notebook · 1 note')

    const restored = await worker.fetch(
      new Request(
        `${ORIGIN}/api/backups/${encodeURIComponent(listed.backups[0]!.name)}/restore`,
        { method: 'POST', headers: { cookie, origin: ORIGIN } },
      ),
      env,
      {},
    )
    expect(restored.status).toBe(200)
  })
})
