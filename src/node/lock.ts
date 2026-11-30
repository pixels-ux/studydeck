import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Thrown when another server already has this data file open. */
export class AlreadyRunning extends Error {
  constructor(held: string) {
    super(
      `Studydeck is already running on this data file (pid ${held}). Close that one, or point DATABASE_PATH at another file.`,
    )
    this.name = 'AlreadyRunning'
  }
}

/** Whether a process id is still there, without sending it anything. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * A lock beside the data file. Two servers on one file would share its
 * write-ahead log and take turns rotating the same backups folder, each pruning
 * copies the other just wrote, so the second one stops instead of starting.
 * A lock left by a process that is gone is stale and is taken over.
 */
export function takeLock(databasePath: string): () => void {
  if (databasePath === ':memory:') return () => {}
  const folder = dirname(databasePath)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const file = join(folder, 'studydeck.lock')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 })
      return () => {
        try {
          rmSync(file)
        } catch {
          // Already gone: nothing to release.
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const held = readFileSync(file, 'utf8').trim()
      const pid = Number(held)
      if (Number.isInteger(pid) && pid > 0 && running(pid))
        throw new AlreadyRunning(held)
      // The process that wrote it is gone, so the lock is stale.
      try {
        rmSync(file)
      } catch {
        throw new AlreadyRunning(held)
      }
    }
  }
  throw new AlreadyRunning(readFileSync(file, 'utf8').trim())
}
