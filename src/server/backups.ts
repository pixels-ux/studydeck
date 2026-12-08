import type { BackupEntry } from '../shared/types.ts'

/**
 * What an automatic copy is, wherever it is kept.
 *
 * The local server writes copies into a folder beside its data file; the hosted
 * worker has no folder, so it keeps them in its own database. Both obey the same
 * rules, which live here: how many copies stay, which requests earn one, and
 * what makes a workspace worth copying at all. Nothing in this module touches a
 * filesystem, so the worker can import it.
 */

/** How many automatic copies are kept; the oldest goes first. */
export const BACKUP_KEEP = 7

/** While the workspace is edited, a copy is written at most this often. */
export const BACKUP_INTERVAL_MS = 30 * 60 * 1000

/**
 * Requests that empty a notebook. The copy has to land before the request
 * runs: a wipe is never allowed without something to put back.
 */
const EMPTIES: { method: string; pattern: RegExp }[] = [
  { method: 'DELETE', pattern: /^\/api\/workspace$/ },
  { method: 'DELETE', pattern: /^\/api\/notebooks\/[^/]+$/ },
  { method: 'POST', pattern: /^\/api\/backups\/[^/]+\/restore$/ },
]

/** Requests that replace something: they earn a copy, but can go ahead. */
const REPLACES: { method: string; pattern: RegExp }[] = [
  { method: 'POST', pattern: /^\/api\/setup$/ },
  { method: 'POST', pattern: /^\/api\/import$/ },
  // These two delete the blocks they replace, and the minutes timed on them.
  { method: 'POST', pattern: /^\/api\/entries\/plan$/ },
  { method: 'POST', pattern: /^\/api\/entries\/day$/ },
]

/** A restore is the one request that must not prune the copy it is putting back. */
const RESTORE = /^\/api\/backups\/([^/]+)\/restore$/

/** True for anything that can change the workspace. */
export const isWrite = (method: string) => method !== 'GET' && method !== 'HEAD'

export type BackupAction = 'empties' | 'replaces' | null

/** What a request would do to the workspace, if anything. */
export function backupAction(method: string, path: string): BackupAction {
  if (EMPTIES.some((entry) => entry.method === method && entry.pattern.test(path)))
    return 'empties'
  if (
    REPLACES.some((entry) => entry.method === method && entry.pattern.test(path))
  )
    return 'replaces'
  return null
}

/**
 * The name a restore URL spelled, or undefined when the escape sequence in it is
 * not one a URL could produce: such a name is no copy, and the route answers 404
 * for it rather than the copy before it failing.
 */
export function restoreName(path: string): string | undefined {
  const name = RESTORE.exec(path)?.[1]
  if (name === undefined) return undefined
  try {
    return decodeURIComponent(name)
  } catch {
    return undefined
  }
}

/**
 * A fresh install has nothing worth keeping, so it never fills the store with
 * empty copies. Anything a backup can hold counts, including a class setup.
 */
export function worthKeeping(body: string): boolean {
  try {
    const file = JSON.parse(body) as {
      profile?: unknown
      notebooks?: Record<string, unknown>[]
    }
    if (file.profile) return true
    return (file.notebooks ?? []).some((part) =>
      [
        'subjects',
        'entries',
        'tasks',
        'notes',
        'actions',
        'days',
        'syllabus',
        'sources',
        'library',
        'reviews',
        'reviewLog',
        'sessions',
      ].some((key) => Array.isArray(part[key]) && part[key]!.length > 0),
    )
  } catch {
    return false
  }
}

/**
 * What the Settings list says about a copy: the notebooks in it, so two copies
 * from the same afternoon can be told apart, and how much is inside them.
 */
export function describeBackup(body: string): {
  notebooks: string[]
  summary: string
} {
  try {
    const file = JSON.parse(body) as { notebooks?: Record<string, unknown>[] }
    const books = file.notebooks ?? []
    const count = (key: string) =>
      books.reduce(
        (total, book) =>
          total + (Array.isArray(book[key]) ? book[key]!.length : 0),
        0,
      )
    const notes = count('notes')
    const tasks = count('tasks')
    const parts = [`${books.length} notebook${books.length === 1 ? '' : 's'}`]
    if (notes) parts.push(`${notes} note${notes === 1 ? '' : 's'}`)
    if (tasks) parts.push(`${tasks} task${tasks === 1 ? '' : 's'}`)
    const notebooks = books.map((book) => {
      const meta = book.notebook as { name?: unknown } | undefined
      const name = typeof meta?.name === 'string' ? meta.name.trim() : ''
      // An older copy has no notebook of its own: it went into the open one.
      return name || 'An unnamed notebook'
    })
    return { notebooks, summary: parts.join(' · ') }
  } catch {
    return { notebooks: [], summary: 'A copy that could not be read' }
  }
}

/**
 * The copies as the app sees them. A copy belongs to a base owner — the
 * signed-in account, or the guest workspace — and never to one notebook, because
 * a copy holds every notebook that owner has.
 */
export type BackupStore = {
  /** Every copy this owner has, newest first. */
  list(owner: string): Promise<BackupEntry[]>
  /** One copy by the name `list` gave it; null when it is gone. */
  read(owner: string, name: string): Promise<string | null>
  /** Removes every copy an owner has, for a guest workspace being dropped. */
  clear?(owner: string): Promise<void>
  /** Moves the copies of a claimed guest workspace onto the account. */
  move?(from: string, to: string): Promise<void>
}

/**
 * The rolling policy: a copy before a destructive request, and one now and then
 * while the workspace is edited. The local server drives it from its own folder
 * code; the hosted worker drives this one over the database, with the workspace
 * body read from the app's own export.
 */
export type BackupPolicy = {
  before(
    method: string,
    path: string,
    owner: string,
    read: () => Promise<string | null>,
  ): Promise<void>
  after(
    method: string,
    path: string,
    ok: boolean,
    owner: string,
    read: () => Promise<string | null>,
  ): Promise<void>
}

export const LOCAL_BACKUP_FAILED =
  'Studydeck could not write a copy of this notebook, so it left it as it is. Check that the backups folder beside the data file can be written, then try again.'

export const HOSTED_BACKUP_FAILED =
  'Studydeck could not keep a copy of this notebook, so it left it as it is. Try again in a moment.'

/**
 * A request that would empty a notebook had no copy of what it is about to
 * lose, so it is refused and nothing is deleted. The app turns this into a 503
 * with the same words.
 */
export class BackupFailed extends Error {
  constructor(message = LOCAL_BACKUP_FAILED) {
    super(message)
    this.name = 'BackupFailed'
  }
}

/** Null unless the error is the refusal above, so it is a 503 and not a crash. */
export function backupRefusal(error: unknown): Response | null {
  return error instanceof BackupFailed
    ? Response.json({ error: error.message }, { status: 503 })
    : null
}
