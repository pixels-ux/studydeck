import type { BackupEntry } from '../shared/types.ts'
import {
  BACKUP_INTERVAL_MS,
  BACKUP_KEEP,
  backupAction,
  BackupFailed,
  describeBackup,
  HOSTED_BACKUP_FAILED,
  isWrite,
  restoreName,
  worthKeeping,
  type BackupPolicy,
  type BackupStore,
} from './backups.ts'
import type { SqlDatabase } from './sql.ts'

/**
 * Automatic copies for the hosted worker, kept in the same database as the
 * workspace. There is no folder to write beside a Worker, and a student's notes
 * should not depend on a download they may never have made: the newest seven
 * copies of every account and guest workspace live here instead, and Settings
 * lists and restores them exactly as the local server does.
 *
 * A workspace can be several megabytes, and D1 caps a row at 2 MB, so a copy is
 * split into parts. The index row is written last: a copy is only listed once it
 * is whole, so a write that fails halfway leaves no half copy for a restore to
 * find.
 */

/** Characters per row: at 4 bytes each this is 1.6 MB, under D1's 2 MB row cap. */
export const BACKUP_CHUNK = 400_000

/** Rows written per batch, so one copy stays a handful of D1 statements. */
const BATCH_ROWS = 10

/** Parts left behind by a write that never finished are cleaned after this. */
const ORPHAN_MS = 60 * 60 * 1000

const bytesOf = (body: string) => new TextEncoder().encode(body).length

type MetaRow = {
  name: string
  written_at: number
  bytes: number
  part_count: number
  notebooks: string
  summary: string
}

export type HostedBackups = {
  store: BackupStore
  policy: BackupPolicy
}

/** The copies and the rolling policy, both over one database. */
export function dbBackups(
  db: SqlDatabase,
  options: { keep?: number; now?: () => number } = {},
): HostedBackups {
  const keep = options.keep ?? BACKUP_KEEP
  const now = options.now ?? Date.now

  /** Every copy this owner has, newest first. */
  async function names(owner: string): Promise<string[]> {
    const rows = await db
      .prepare(
        'SELECT name FROM backup_copies WHERE owner_sub = ? ORDER BY written_at DESC, name DESC',
      )
      .bind(owner)
      .all<{ name: string }>()
    return rows.results.map((row) => row.name)
  }

  async function newestAt(owner: string): Promise<number> {
    const row = await db
      .prepare(
        'SELECT MAX(written_at) AS at FROM backup_copies WHERE owner_sub = ?',
      )
      .bind(owner)
      .first<{ at: number | null }>()
    return row?.at ?? 0
  }

  /** Drops everything past the newest `keep`, never the copy being restored. */
  async function prune(owner: string, protect?: string): Promise<void> {
    const held = (await names(owner)).filter((name) => name !== protect)
    const drop = held.slice(keep)
    if (drop.length === 0) return
    const statements = []
    for (const name of drop) {
      statements.push(
        db
          .prepare('DELETE FROM backup_parts WHERE owner_sub = ? AND name = ?')
          .bind(owner, name),
        db
          .prepare('DELETE FROM backup_copies WHERE owner_sub = ? AND name = ?')
          .bind(owner, name),
      )
    }
    await db.batch(statements)
  }

  /**
   * Writes one copy and prunes the rest. The name carries the millisecond and a
   * sequence, so two copies from the same millisecond keep the order they were
   * written in, and a number a prune freed is never handed out again.
   */
  async function write(
    owner: string,
    body: string,
    protect?: string,
  ): Promise<void> {
    const at = now()
    const stamp = new Date(at).toISOString().replace(/[:.]/g, '-')
    const prefix = `studydeck-${stamp}-`
    const held = await db
      .prepare(
        'SELECT name FROM backup_copies WHERE owner_sub = ? AND name LIKE ?',
      )
      .bind(owner, `${prefix}%`)
      .all<{ name: string }>()
    let next = 1
    for (const row of held.results) {
      const sequence = Number(row.name.slice(prefix.length, -'.json'.length))
      if (Number.isInteger(sequence)) next = Math.max(next, sequence + 1)
    }
    const name = `${prefix}${String(next).padStart(3, '0')}.json`

    const parts: string[] = []
    for (let start = 0; start < body.length; start += BACKUP_CHUNK)
      parts.push(body.slice(start, start + BACKUP_CHUNK))
    if (parts.length === 0) parts.push('')

    const { notebooks, summary } = describeBackup(body)

    // Parts first, the index row last: a copy becomes visible only when whole.
    for (let start = 0; start < parts.length; start += BATCH_ROWS)
      await db.batch(
        parts
          .slice(start, start + BATCH_ROWS)
          .map((part, offset) =>
            db
              .prepare(
                'INSERT OR REPLACE INTO backup_parts (owner_sub, name, part, body, written_at) VALUES (?, ?, ?, ?, ?)',
              )
              .bind(owner, name, start + offset, part, at),
          ),
      )
    await db
      .prepare(
        'INSERT OR REPLACE INTO backup_copies (owner_sub, name, written_at, bytes, part_count, notebooks, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        owner,
        name,
        at,
        bytesOf(body),
        parts.length,
        JSON.stringify(notebooks),
        summary,
      )
      .run()

    await prune(owner, protect)

    // A write that died before its index row leaves parts nothing points at.
    // Only old ones go, so a copy being written right now is never touched.
    await db
      .prepare(
        'DELETE FROM backup_parts WHERE owner_sub = ? AND written_at < ? AND name NOT IN (SELECT name FROM backup_copies WHERE owner_sub = ?)',
      )
      .bind(owner, at - ORPHAN_MS, owner)
      .run()
  }

  const store: BackupStore = {
    async list(owner) {
      const rows = await db
        .prepare(
          'SELECT name, written_at, bytes, part_count, notebooks, summary FROM backup_copies WHERE owner_sub = ? ORDER BY written_at DESC, name DESC',
        )
        .bind(owner)
        .all<MetaRow>()
      return rows.results.map((row) => {
        let notebooks: string[] = []
        try {
          const parsed = JSON.parse(row.notebooks) as unknown
          if (Array.isArray(parsed))
            notebooks = parsed.filter(
              (name): name is string => typeof name === 'string',
            )
        } catch {
          // A summary that cannot be read still leaves a copy that can.
        }
        return {
          name: row.name,
          writtenAt: row.written_at,
          bytes: row.bytes,
          notebooks,
          summary: row.summary,
        }
      })
    },

    async read(owner, name) {
      if (!name) return null
      const meta = await db
        .prepare(
          'SELECT part_count FROM backup_copies WHERE owner_sub = ? AND name = ?',
        )
        .bind(owner, name)
        .first<{ part_count: number }>()
      if (!meta) return null
      const rows = await db
        .prepare(
          'SELECT body FROM backup_parts WHERE owner_sub = ? AND name = ? ORDER BY part ASC',
        )
        .bind(owner, name)
        .all<{ body: string }>()
      // A copy short of a part is not a copy: it is refused, not half-read.
      if (rows.results.length !== meta.part_count) return null
      return rows.results.map((row) => row.body).join('')
    },

    async clear(owner) {
      await db.batch([
        db
          .prepare('DELETE FROM backup_parts WHERE owner_sub = ?')
          .bind(owner),
        db
          .prepare('DELETE FROM backup_copies WHERE owner_sub = ?')
          .bind(owner),
      ])
    },

    async move(from, to) {
      if (from === to) return
      // A name is a timestamp and a sequence, so a clash means both owners
      // wrote in the same millisecond. The account's own copy is kept, and the
      // guest's copy of that name goes with the rest of the guest workspace.
      if ((await names(from)).length === 0) return
      const clashes = await db
        .prepare(
          'SELECT name FROM backup_copies WHERE owner_sub = ? AND name IN (SELECT name FROM backup_copies WHERE owner_sub = ?)',
        )
        .bind(to, from)
        .all<{ name: string }>()
      const statements = clashes.results.flatMap((row) => [
        db
          .prepare('DELETE FROM backup_parts WHERE owner_sub = ? AND name = ?')
          .bind(to, row.name),
        db
          .prepare('DELETE FROM backup_copies WHERE owner_sub = ? AND name = ?')
          .bind(to, row.name),
      ])
      if (statements.length) await db.batch(statements)
      await db.batch([
        db
          .prepare('UPDATE backup_parts SET owner_sub = ? WHERE owner_sub = ?')
          .bind(to, from),
        db
          .prepare('UPDATE backup_copies SET owner_sub = ? WHERE owner_sub = ?')
          .bind(to, from),
      ])
      // The account may already have had seven; keep the newest.
      await prune(to)
    },
  }

  type State = { last: number; pending: number; tail: Promise<unknown> }
  const states = new Map<string, State>()
  const stateOf = (owner: string): State => {
    let state = states.get(owner)
    if (!state) {
      state = { last: 0, pending: 0, tail: Promise.resolve() }
      states.set(owner, state)
    }
    return state
  }

  type CopyResult = 'written' | 'empty' | 'failed'

  /** One copy, serialised with the rest for this owner. */
  async function copy(
    owner: string,
    protect: string | undefined,
    read: () => Promise<string | null>,
  ): Promise<CopyResult> {
    try {
      const body = await read()
      // A workspace the app could not hand over is not an empty one.
      if (body === null) return 'failed'
      if (!worthKeeping(body)) return 'empty'
      await write(owner, body, protect)
      stateOf(owner).last = now()
      return 'written'
    } catch (error) {
      console.error('Could not write an automatic backup.', error)
      return 'failed'
    }
  }

  function queued(
    owner: string,
    protect: string | undefined,
    read: () => Promise<string | null>,
  ): Promise<CopyResult> {
    const state = stateOf(owner)
    state.pending += 1
    const next = state.tail
      .then(() => copy(owner, protect, read))
      .finally(() => {
        state.pending -= 1
      })
    state.tail = next
    return next
  }

  const policy: BackupPolicy = {
    async before(method, path, owner, read) {
      if (!isWrite(method)) return
      const action = backupAction(method, path)
      if (!action) return
      // This request may wipe what is there, so wait for the copy to land.
      const result = await queued(owner, restoreName(path), read)
      if (action === 'empties' && result === 'failed')
        throw new BackupFailed(HOSTED_BACKUP_FAILED)
    },

    async after(method, path, ok, owner, read) {
      if (!ok || !isWrite(method)) return
      const state = stateOf(owner)
      // A copy already in flight includes this write closely enough.
      if (state.pending > 0) return
      // A fresh isolate has no clock of its own: the newest copy in the
      // database is what keeps a restart from churning the store.
      if (state.last === 0) {
        let newest = 0
        try {
          newest = await newestAt(owner)
        } catch (error) {
          console.error('Could not read the newest backup.', error)
          return
        }
        if (newest > 0 && now() - newest < BACKUP_INTERVAL_MS) {
          state.last = newest
          return
        }
      }
      if (state.last && now() - state.last < BACKUP_INTERVAL_MS) return
      await queued(owner, undefined, read)
    },
  }

  return { store, policy }
}
