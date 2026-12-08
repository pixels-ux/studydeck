/**
 * A production smoke check, safe to run against the live site.
 *
 * It asks for health, checks the card count of a known notebook, then reads a
 * two-card backup into a guest workspace it creates for the run, checks the
 * cards were counted, and empties that workspace again. It never writes to
 * anyone's notebooks.
 *
 *   bun run smoke
 *   SMOKE_BASE_URL=https://studydeck.example bun run smoke
 *
 * The known-notebook check is optional: its guest cookie is a credential, so it
 * comes from the environment and never from the repository.
 *
 *   SMOKE_GUEST_COOKIE='studydeck_guest=…' SMOKE_NOTEBOOK=<id> bun run smoke
 *
 * `SMOKE_CARDS` is the count that notebook should report (default 1). A fresh
 * guest workspace is created each run; `SMOKE_THROWAWAY_COOKIE` reuses one
 * instead, which keeps the guest cap from filling with smoke workspaces.
 */

const BASE = (
  process.env.SMOKE_BASE_URL ?? 'https://studydeck-kd2a7v.freebuff.site'
).replace(/\/+$/, '')

const BIOLOGY_COOKIE = process.env.SMOKE_GUEST_COOKIE ?? ''
const BIOLOGY_NOTEBOOK = process.env.SMOKE_NOTEBOOK ?? ''
const BIOLOGY_CARDS = Number(process.env.SMOKE_CARDS ?? '1')
const THROWAWAY_COOKIE = process.env.SMOKE_THROWAWAY_COOKIE ?? ''

let failures = 0

function pass(label: string, detail: string): void {
  console.log(`ok   ${label} (${detail})`)
}

function fail(label: string, detail: string): void {
  failures += 1
  console.error(`FAIL ${label}: ${detail}`)
}

function check(ok: boolean, label: string, detail: string): void {
  if (ok) pass(label, detail)
  else fail(label, detail)
}

/** The two cards the throwaway import must bring, and the count it proves. */
const CARDS = 2

function fixture(): Record<string, unknown> {
  const now = Date.now()
  return {
    app: 'Studydeck',
    version: 7,
    exportedAt: now,
    profile: null,
    notebooks: [
      {
        notebook: { id: 'smoke-notebook', name: 'My notebook', createdAt: now },
        subjects: [],
        entries: [],
        tasks: [],
        planner: [],
        notes: [
          {
            id: 'smoke-note',
            subjectId: null,
            title: 'Smoke deck',
            body: 'Q: What is 2 + 2?\nA: 4.\n\nQ: What is 3 + 3?\nA: 6.',
            createdAt: now,
            updatedAt: now,
          },
        ],
        actions: [],
        sources: [],
        library: [],
        days: [],
        syllabus: [],
        sessions: [],
        reviews: [],
        reviewLog: [],
      },
    ],
  }
}

type Notebooks = {
  current?: { id: string; name: string }
  summaries?: Record<string, { cardsDue?: number }>
}

async function notebooks(cookie: string): Promise<Notebooks | null> {
  const response = await fetch(`${BASE}/api/notebooks`, {
    headers: { cookie },
  })
  if (!response.ok) {
    fail('notebook list', `HTTP ${response.status}`)
    return null
  }
  return (await response.json()) as Notebooks
}

/** The guest cookie a fresh `/guest` hands this browser. */
async function newGuest(): Promise<string | null> {
  const response = await fetch(`${BASE}/guest`, { redirect: 'manual' })
  const header = response.headers.get('set-cookie') ?? ''
  const match = /studydeck_guest=[0-9a-f-]{36}/.exec(header)
  if (!match) {
    fail(
      'guest workspace',
      response.headers.get('location') === '/?guest=full'
        ? 'the deployment has no guest workspaces left'
        : `no cookie in ${response.status}`,
    )
    return null
  }
  return match[0]
}

async function main(): Promise<void> {
  const health = await fetch(`${BASE}/api/health`)
  const body = (await health.json().catch(() => null)) as { ok?: boolean } | null
  check(
    health.ok && body?.ok === true,
    'health',
    `${BASE} answered ${health.status}`,
  )

  if (BIOLOGY_COOKIE && BIOLOGY_NOTEBOOK) {
    const books = await notebooks(BIOLOGY_COOKIE)
    if (books) {
      const due = books.summaries?.[BIOLOGY_NOTEBOOK]?.cardsDue
      check(
        due === BIOLOGY_CARDS,
        'known notebook card count',
        `cardsDue ${due ?? 'missing'}, expected ${BIOLOGY_CARDS}`,
      )
    }
  } else {
    console.log(
      'skip known notebook (set SMOKE_GUEST_COOKIE and SMOKE_NOTEBOOK)',
    )
  }

  const cookie = THROWAWAY_COOKIE || (await newGuest())
  if (!cookie) return finish()

  const books = await notebooks(cookie)
  const target = books?.current?.id
  if (!target) return finish()

  // A reused throwaway workspace starts empty, so the import always adds one.
  if (THROWAWAY_COOKIE) {
    const cleared = await fetch(`${BASE}/api/workspace`, {
      method: 'DELETE',
      headers: {
        cookie,
        Origin: BASE,
        'x-notebook': target,
      },
    })
    check(
      cleared.ok,
      'throwaway workspace emptied',
      `HTTP ${cleared.status}`,
    )
  }

  const imported = await fetch(`${BASE}/api/import`, {
    method: 'POST',
    headers: {
      cookie,
      Origin: BASE,
      'content-type': 'application/json',
      'x-notebook': target,
    },
    body: JSON.stringify(fixture()),
  })
  const result = (await imported.json().catch(() => null)) as {
    added?: { notes?: number }
    error?: string
  } | null
  check(
    imported.ok && result?.added?.notes === 1,
    'throwaway import',
    imported.ok
      ? `notes ${result?.added?.notes ?? 0}`
      : `HTTP ${imported.status}: ${result?.error ?? 'no body'}`,
  )

  const counted = await notebooks(cookie)
  const due = counted?.summaries?.[target]?.cardsDue
  check(
    due === CARDS,
    'imported cards counted',
    `cardsDue ${due ?? 'missing'}, expected ${CARDS}`,
  )

  const cleared = await fetch(`${BASE}/api/workspace`, {
    method: 'DELETE',
    headers: { cookie, Origin: BASE, 'x-notebook': target },
  })
  check(cleared.ok, 'throwaway workspace emptied', `HTTP ${cleared.status}`)

  const after = await notebooks(cookie)
  const left = after?.summaries?.[target]?.cardsDue
  check(
    left === 0,
    'throwaway workspace is clean',
    `cardsDue ${left ?? 'missing'}, expected 0`,
  )

  if (!THROWAWAY_COOKIE)
    console.log(
      'note: the throwaway guest workspace stays, empty; set SMOKE_THROWAWAY_COOKIE to reuse one',
    )
  finish()
}

function finish(): void {
  if (failures > 0) {
    console.error(`\n${failures} check(s) failed against ${BASE}`)
    process.exit(1)
  }
  console.log(`\nAll checks passed against ${BASE}`)
}

await main()

export {}
