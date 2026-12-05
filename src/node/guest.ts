import type { SqlDatabase } from '../server/sql.ts'

/*
 * A visitor who does not sign in still gets a workspace of their own: the
 * worker hands them an id in a long-lived cookie and treats it as an owner
 * named `guest-<id>`. Their notebooks stay on this server, tied to that
 * browser, until they sign in.
 */

/** The cookie that carries an anonymous visitor's id. */
export const GUEST_COOKIE = 'studydeck_guest'

/** How long that id lasts: a year, refreshed on each visit that sets it. */
const GUEST_MAX_AGE = 31_536_000

/**
 * How many guest workspaces one deployment keeps. Past this, `/guest` sends the
 * visitor to sign in rather than adding another owner to the database.
 */
export const MAX_GUEST_WORKSPACES = 200

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The owner this request names, or null when it carries no usable cookie. */
export function guestOwner(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const equals = part.indexOf('=')
    if (equals < 0) continue
    if (part.slice(0, equals).trim() !== GUEST_COOKIE) continue
    const value = part.slice(equals + 1).trim()
    return ID.test(value) ? `guest-${value}` : null
  }
  return null
}

/** A fresh guest owner and the cookie that keeps it on this browser. */
export function newGuest(): { owner: string; cookie: string } {
  const id = crypto.randomUUID()
  return {
    owner: `guest-${id}`,
    cookie: `${GUEST_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${GUEST_MAX_AGE}`,
  }
}

/**
 * The cap in force: `MAX_GUEST_WORKSPACES` when it names a positive whole
 * number, otherwise the default. A deployment can lower it without a code change.
 */
export function guestLimit(value: unknown): number {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : MAX_GUEST_WORKSPACES
}

/** How many guest workspaces this database holds. */
export async function guestWorkspaces(db: SqlDatabase): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS count FROM notebooks WHERE owner_sub LIKE 'guest-%'",
    )
    .first<{ count: number }>()
  return row?.count ?? 0
}

/**
 * Who a request speaks for. A signed-in account always wins, so a browser that
 * used guest mode before signing in works on the account's notebooks and finds
 * the guest ones again when it signs out.
 */
export function pickViewer(
  account: { sub: string } | null,
  request: Request,
): { sub: string; guest?: boolean } | null {
  if (account) return { sub: account.sub }
  const guest = guestOwner(request)
  return guest ? { sub: guest, guest: true } : null
}
