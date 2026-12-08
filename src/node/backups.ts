import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { BackupEntry } from '../shared/types.ts'
import {
  BACKUP_INTERVAL_MS,
  BACKUP_KEEP,
  BackupFailed,
  backupAction,
  backupRefusal,
  describeBackup,
  isWrite,
  restoreName,
  worthKeeping,
  type BackupStore,
} from '../server/backups.ts'

// The rules are shared with the hosted store, so a copy means the same thing
// wherever it is kept.
export { BACKUP_KEEP, BackupFailed, backupRefusal, worthKeeping }

/**
 * Copies of everything, written beside the data file while the app is used.
 * They are the same JSON as the Download a backup button, so a copy can be put
 * back with Import a backup without any other tool — or from Settings, which
 * lists them.
 */

const HOUR = 60 * 60 * 1000

/** The folder automatic copies live in: next to the database, not inside it. */
export function backupFolder(databasePath: string): string {
  return join(dirname(databasePath), 'backups')
}

/** The automatic copies, oldest first, because the names sort by time. */
export function backupFiles(databasePath: string): string[] {
  const folder = backupFolder(databasePath)
  if (!existsSync(folder)) return []
  try {
    return readdirSync(folder)
      .filter((name) => name.startsWith('studydeck-') && name.endsWith('.json'))
      .sort()
  } catch {
    // Something other than a folder with that name: there are no copies to list.
    return []
  }
}

function newestBackupAt(databasePath: string): number {
  const newest = backupFiles(databasePath).at(-1)
  return newest
    ? statSync(join(backupFolder(databasePath), newest)).mtimeMs
    : 0
}

/** Writes one copy of a workspace that is known to hold something. */
function writeCopy(
  databasePath: string,
  body: string,
  keep: number,
  protect?: string,
  now = Date.now,
): string {
  const folder = backupFolder(databasePath)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // A fixed-width sequence keeps two copies from the same millisecond in the
  // order they were written, so the oldest is always the one dropped. The next
  // number is past every copy already stamped with it: a number a prune freed
  // is never handed out again, because it would sort before the copies it
  // outlived and the next prune would drop the newest copy instead of the
  // oldest.
  const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-')
  const prefix = `studydeck-${stamp}-`
  let next = 1
  for (const name of backupFiles(databasePath)) {
    if (!name.startsWith(prefix)) continue
    const held = Number(name.slice(prefix.length, -'.json'.length))
    if (Number.isInteger(held)) next = Math.max(next, held + 1)
  }
  const file = join(folder, `${prefix}${String(next).padStart(3, '0')}.json`)

  // A copy is only a copy once it is whole: write beside it, then rename.
  writeFileSync(`${file}.part`, body, { mode: 0o600 })
  renameSync(`${file}.part`, file)

  const files = backupFiles(databasePath).filter((name) => name !== protect)
  for (const old of files.slice(0, Math.max(0, files.length - keep)))
    rmSync(join(folder, old))
  return file
}

export type BackupReader = () => Promise<string | null>

/** Writes one copy and drops everything past `keep`. Null when it was empty. */
export async function writeBackup(
  databasePath: string,
  read: BackupReader,
  keep = BACKUP_KEEP,
  now = Date.now,
): Promise<string | null> {
  const body = await read()
  if (!body || !worthKeeping(body)) return null
  return writeCopy(databasePath, body, keep, undefined, now)
}

/** The automatic copies, newest first, with what each one holds. */
export function listBackups(databasePath: string): BackupEntry[] {
  return backupFiles(databasePath)
    .reverse()
    .map((name) => {
      const file = join(backupFolder(databasePath), name)
      const info = statSync(file)
      const { notebooks, summary } = describeBackup(readFileSync(file, 'utf8'))
      return {
        name,
        writtenAt: info.mtimeMs,
        bytes: info.size,
        notebooks,
        summary,
      }
    })
}

/**
 * The copies as the app sees them. The app layer never touches the disk: it
 * lists and reads through this, and a name it did not just list is refused.
 * One data file belongs to one owner, so the owner is the same on every
 * request here; the hosted store is the one that scopes copies by it.
 */
export function fileBackups(databasePath: string): BackupStore {
  return {
    list: async () => listBackups(databasePath),
    read: async (_owner, name) => {
      if (!backupFiles(databasePath).includes(name)) return null
      try {
        return readFileSync(join(backupFolder(databasePath), name), 'utf8')
      } catch {
        return null
      }
    },
  }
}

export type AutomaticBackups = {
  /** One copy at startup, at most once an hour. */
  startup(): Promise<void>
  /** Before a request that empties or replaces something: a copy, awaited. */
  before(method: string, path: string): Promise<void>
  /** After a write that worked: a copy, at most every half hour. */
  after(method: string, path: string, ok: boolean): void
  /** Resolves once every queued copy has been written. */
  flush(): Promise<void>
}

type CopyResult = 'written' | 'empty' | 'failed'

/**
 * The rolling policy: a copy when the server starts, a copy before a
 * destructive request, and one every half hour of editing. Writes are
 * serialised, so two requests can never half-overwrite each other.
 */
export function automaticBackups(
  databasePath: string,
  read: BackupReader,
  options: { keep?: number; now?: () => number } = {},
): AutomaticBackups {
  const keep = options.keep ?? BACKUP_KEEP
  const now = options.now ?? Date.now
  let last = 0
  let pending = 0
  let tail: Promise<unknown> = Promise.resolve()

  const copy = async (protect?: string): Promise<CopyResult> => {
    try {
      const body = await read()
      // A workspace the app could not hand over is not an empty one.
      if (body === null) return 'failed'
      if (!worthKeeping(body)) return 'empty'
      writeCopy(databasePath, body, keep, protect, now)
      last = now()
      return 'written'
    } catch (error) {
      console.error('Could not write an automatic backup.', error)
      return 'failed'
    }
  }

  const queued = (protect?: string): Promise<CopyResult> => {
    pending += 1
    const next = tail.then(() => copy(protect)).finally(() => {
      pending -= 1
    })
    tail = next
    return next
  }

  return {
    async startup() {
      if (now() - newestBackupAt(databasePath) < HOUR) return
      await queued()
    },
    async before(method, path) {
      if (!isWrite(method)) return
      const action = backupAction(method, path)
      if (!action) return
      // This request may wipe what is there, so wait for the copy to land.
      const result = await queued(restoreName(path))
      if (action !== 'empties' || result !== 'failed') return
      // Refuse the wipe rather than delete what could not be copied.
      throw new BackupFailed()
    },
    after(method, path, ok) {
      if (!ok || !isWrite(method) || pending > 0) return
      if (last && now() - last < BACKUP_INTERVAL_MS) return
      void queued()
    },
    flush: () => tail.then(() => undefined),
  }
}

/** A Hono app, as much of it as reading a copy needs. */
export type BackupApp = {
  fetch(request: Request): Response | Promise<Response>
}

/**
 * Automatic copies of a real data file, read from the app's own export route
 * so every copy is exactly the file Import a backup reads.
 */
export function backupsFor(
  databasePath: string,
  app: BackupApp,
): AutomaticBackups | null {
  if (databasePath === ':memory:') return null
  return automaticBackups(databasePath, async () => {
    try {
      const response = await app.fetch(
        new Request('http://localhost/api/export'),
      )
      return response.ok ? await response.text() : null
    } catch (error) {
      console.error('Could not read the workspace for a backup.', error)
      return null
    }
  })
}
