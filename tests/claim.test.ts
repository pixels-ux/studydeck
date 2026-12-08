import { describe, expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { scopedOwner } from '../src/server/db'

/*
 * A visitor can work without an account and still build a real workspace. When
 * they sign in, the account opens its own notebooks and the guest ones are left
 * behind in the browser. Claiming them moves the rows — ids and all — onto the
 * account, so the deck they built keeps its cards and its schedule.
 */

const GUEST = 'guest-3f2b1c4d-5e6f-4a7b-8c9d-0123456789ab'
const USER = 'x-test-user'
const CARRIES_GUEST = 'x-test-guest'

function harness() {
  const db = openDatabase(':memory:')
  const app = createApp(db, {}, {
    getUser: (request) => {
      const sub = request.headers.get(USER)
      return sub ? { sub, guest: sub.startsWith('guest-') } : null
    },
    guestOwner: (request) =>
      request.headers.get(CARRIES_GUEST) ? GUEST : null,
  })
  const call = (
    sub: string,
    path: string,
    method = 'GET',
    body?: unknown,
    notebook?: string,
    carriesGuest = false,
  ) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        [USER]: sub,
        ...(carriesGuest ? { [CARRIES_GUEST]: '1' } : {}),
        ...(notebook ? { 'x-notebook': notebook } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const guestCall = (
    path: string,
    method = 'GET',
    body?: unknown,
    notebook?: string,
  ) => call(GUEST, path, method, body, notebook, true)
  return { db, call, guestCall }
}

/** A guest deck with two cards, and the class setup that goes with it. */
async function guestWorkspace(
  guestCall: ReturnType<typeof harness>['guestCall'],
  db: ReturnType<typeof harness>['db'],
) {
  // The first read is what gives a guest their own notebook; it becomes the
  // Biology book, so the workspace holds exactly the one.
  const first = (await (await guestCall('/api/data')).json()) as WorkspaceData
  const made = { notebook: { id: first.notebookId } }
  await guestCall(`/api/notebooks/${made.notebook.id}`, 'PATCH', {
    name: 'Biology',
  })
  await guestCall(
    '/api/notes',
    'POST',
    {
      title: 'Cells',
      body: 'Q: What is a cell?\nA: The unit of life.\n\nQ: What are chromosomes?\nA: Threads of DNA.',
    },
    made.notebook.id,
  )
  await db
    .prepare(
      `INSERT INTO profiles (owner_sub, class_level, school_days, school_start, school_end, period_length, study_hours, setup_at)
       VALUES (?, 9, '0,1,2,3,4', 480, 900, 45, 3, 111)`,
    )
    .bind(GUEST)
    .run()
  return made.notebook.id
}

const booksOf = async (call: ReturnType<typeof harness>['call'], sub: string, carriesGuest = false) =>
  (await (
    await call(sub, '/api/notebooks', 'GET', undefined, undefined, carriesGuest)
  ).json()) as {
    notebooks: { id: string; name: string }[]
    summaries: Record<string, { cardsDue: number }>
  }

describe('claiming a guest workspace', () => {
  test('moves its notebooks and cards onto the account that signed in', async () => {
    const { db, call, guestCall } = harness()
    const biology = await guestWorkspace(guestCall, db)

    // The account starts with a notebook and a task of its own.
    const before = (await (
      await call('user-b', '/api/data', 'GET', undefined, undefined, true)
    ).json()) as WorkspaceData
    expect(before.account).toMatchObject({ hosted: true, guest: false })
    expect(before.account.guestNotebooks).toBe(1)
    await call(
      'user-b',
      '/api/tasks',
      'POST',
      { title: 'Only mine', priority: 'normal' },
      before.notebookId,
    )

    const claim = await call(
      'user-b',
      '/api/account/claim',
      'POST',
      undefined,
      undefined,
      true,
    )
    expect(claim.status).toBe(200)
    expect(await claim.json()).toEqual({ moved: 1 })

    // The account now holds both books, and the deck is still whole.
    const books = await booksOf(call, 'user-b', true)
    expect(books.notebooks.map((book) => book.id)).toContain(biology)
    expect(books.summaries[biology]?.cardsDue).toBe(2)

    const data = (await (
      await call('user-b', '/api/data', 'GET', undefined, biology, true)
    ).json()) as WorkspaceData
    expect(data.notes).toHaveLength(1)
    expect(data.account.guestNotebooks).toBe(0)
    // The class setup came with the work, because the account had none.
    expect(data.profile?.classLevel).toBe(9)

    const mine = (await (
      await call('user-b', '/api/data', 'GET', undefined, before.notebookId, true)
    ).json()) as WorkspaceData
    expect(mine.tasks.map((task) => task.title)).toEqual(['Only mine'])

    // Nothing of the deck is left behind in the guest workspace.
    const stranded = (await (
      await guestCall('/api/data', 'GET', undefined, biology)
    ).json()) as WorkspaceData
    expect(stranded.notebookId).not.toBe(biology)
    expect(stranded.notes).toHaveLength(0)
    const left = await db
      .prepare('SELECT COUNT(*) AS count FROM study_notes WHERE owner_sub = ?')
      .bind(scopedOwner(biology, GUEST))
      .first<{ count: number }>()
    expect(left?.count).toBe(0)
  })

  test('keeps the class setup an account already has', async () => {
    const { db, call, guestCall } = harness()
    await guestWorkspace(guestCall, db)
    await call('user-b', '/api/data')
    await db
      .prepare(
        `INSERT INTO profiles (owner_sub, class_level, school_days, school_start, school_end, period_length, study_hours, setup_at)
         VALUES ('user-b', 11, '0,1,2,3,4', 500, 800, 40, 2, 900)`,
      )
      .run()

    const claim = await call(
      'user-b',
      '/api/account/claim',
      'POST',
      undefined,
      undefined,
      true,
    )
    expect(claim.status).toBe(200)
    const data = (await (await call('user-b', '/api/data')).json()) as WorkspaceData
    expect(data.profile?.classLevel).toBe(11)
  })

  test('refuses a guest, or a signed-in browser with no guest workspace', async () => {
    const { db, call, guestCall } = harness()
    await guestWorkspace(guestCall, db)

    const asGuest = await guestCall('/api/account/claim', 'POST')
    expect(asGuest.status).toBe(401)

    const noGuest = await call('user-b', '/api/account/claim', 'POST')
    expect(noGuest.status).toBe(400)

    // Nothing moved on either refusal: the guest still holds its notebook.
    expect((await booksOf(call, 'user-b')).notebooks).toHaveLength(1)
    const held = await db
      .prepare('SELECT COUNT(*) AS count FROM notebooks WHERE owner_sub = ?')
      .bind(GUEST)
      .first<{ count: number }>()
    expect(held?.count).toBe(1)

    // A second claim finds nothing left to move.
    const first = await call(
      'user-b',
      '/api/account/claim',
      'POST',
      undefined,
      undefined,
      true,
    )
    expect(await first.json()).toEqual({ moved: 1 })
    const again = await call(
      'user-b',
      '/api/account/claim',
      'POST',
      undefined,
      undefined,
      true,
    )
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ moved: 0 })
  })
})
