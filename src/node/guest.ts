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
