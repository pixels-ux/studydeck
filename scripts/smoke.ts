/**
 * A production smoke check, safe to run against the live site.
 *
 * It asks for health, optionally checks a known notebook's card count, then
 * reads a two-card backup into a throwaway guest workspace, checks the cards
 * were counted, and empties it again. It never writes to anyone's notebooks.
 *
 * Repeating it does not add another guest workspace: the cookie names one fixed
 * smoke workspace, emptied at the end of every run, instead of asking `/guest`
 * for a new one each time. The id is public on purpose and holds nothing but
 * the smoke deck between its import and its cleanup.
 *
 *   bun run smoke
 *   SMOKE_BASE_URL=https://preview.example bun run smoke
 *
 * The known-notebook check is optional: its guest cookie is a credential, so it
 * comes from the environment and never from the repository.
 *
 *   SMOKE_GUEST_COOKIE='studydeck_guest=…' SMOKE_NOTEBOOK=<id> bun run smoke
 *
 * `SMOKE_CARDS` is the count that notebook should report (default 1).
 */

const BASE = (
  process.env.SMOKE_BASE_URL ?? 'https://studydeck-kd2a7v.freebuff.site'
).replace(/\/+$/, '')

/** The one workspace every run reuses, so empty ones cannot pile up. */
const SMOKE_COOKIE = 'studydeck_guest=5e1f8a2c-9b4d-4f6e-8a1c-3d2e4f5a6b7c'

/** The cards the import brings, which the picker must then count. */
const CARDS = 2

const KNOWN_COOKIE = process.env.SMOKE_GUEST_COOKIE ?? ''
const KNOWN_NOTEBOOK = process.env.SMOKE_NOTEBOOK ?? ''
const KNOWN_CARDS = Number(process.env.SMOKE_CARDS ?? '1')

let failures = 0

function check(ok: boolean, label: string, detail: string): void {
  if (ok) console.log(`ok   ${label} (${detail})`)
  else {
    failures += 1
    console.error(`FAIL ${label}: ${detail}`)
  }
}

type Notebooks = {
  current?: { id: string }
  summaries?: Record<string, { cardsDue?: number }>
}

/** A request to the site under test, as the smoke workspace unless told else. */
async function call(
  path: string,
  options: {
    method?: string
    notebook?: string
    cookie?: string
    body?: unknown
  } = {},
): Promise<Response> {
  const method = options.method ?? 'GET'
  return fetch(`${BASE}${path}`, {
    method,
    headers: {
      cookie: options.cookie ?? SMOKE_COOKIE,
      ...(method === 'GET'
        ? {}
        : { Origin: BASE, 'content-type': 'application/json' }),
      ...(options.notebook ? { 'x-notebook': options.notebook } : {}),
    },
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  })
}

async function books(cookie?: string): Promise<Notebooks | null> {
  const response = await call('/api/notebooks', { cookie })
  if (!response.ok) {
    check(false, 'notebook list', `HTTP ${response.status}`)
    return null
  }
  return (await response.json()) as Notebooks
}

/**
 * Two Q/A cards, in the notebook a fresh workspace already has. Absent
 * collections read as empty, so the file only carries what it needs.
 */
function fixture(): Record<string, unknown> {
  const now = Date.now()
  return {
    app: 'Studydeck',
    version: 7,
    notebooks: [
      {
        notebook: { id: 'smoke-notebook', name: 'My notebook', createdAt: now },
        notes: [
          {
            id: 'smoke-note',
            title: 'Smoke deck',
            body: 'Q: What is 2 + 2?\nA: 4.\n\nQ: What is 3 + 3?\nA: 6.',
            createdAt: now,
          },
        ],
      },
    ],
  }
}

function report(): void {
  if (failures > 0) {
    console.error(`\n${failures} check(s) failed against ${BASE}`)
    process.exit(1)
  }
  console.log(`\nAll checks passed against ${BASE}`)
}

async function main(): Promise<void> {
  const health = await call('/api/health')
  const alive = (await health.json().catch(() => null)) as {
    ok?: boolean
  } | null
  check(
    health.ok && alive?.ok === true,
    'health',
    `${BASE} answered ${health.status}`,
  )

  if (KNOWN_COOKIE && KNOWN_NOTEBOOK) {
    const known = await books(KNOWN_COOKIE)
    const due = known?.summaries?.[KNOWN_NOTEBOOK]?.cardsDue
    check(
      due === KNOWN_CARDS,
      'known notebook card count',
      `cardsDue ${due ?? 'missing'}, expected ${KNOWN_CARDS}`,
    )
  } else {
    console.log(
      'skip known notebook (set SMOKE_GUEST_COOKIE and SMOKE_NOTEBOOK)',
    )
  }

  const target = (await books())?.current?.id
  if (!target) return report()

  // Empty first, so the import always has one note to add and a crashed
  // earlier run cannot make the count wrong.
  const cleared = await call('/api/workspace', {
    method: 'DELETE',
    notebook: target,
  })
  check(cleared.ok, 'smoke workspace cleared', `HTTP ${cleared.status}`)

  const imported = await call('/api/import', {
    method: 'POST',
    notebook: target,
    body: fixture(),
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

  const counted = (await books())?.summaries?.[target]?.cardsDue
  check(
    counted === CARDS,
    'imported cards counted',
    `cardsDue ${counted ?? 'missing'}, expected ${CARDS}`,
  )

  const cleaned = await call('/api/workspace', {
    method: 'DELETE',
    notebook: target,
  })
  check(cleaned.ok, 'smoke workspace emptied', `HTTP ${cleaned.status}`)

  const left = (await books())?.summaries?.[target]?.cardsDue
  check(
    left === 0,
    'smoke workspace is clean',
    `cardsDue ${left ?? 'missing'}, expected 0`,
  )

  report()
}

await main()

export {}
