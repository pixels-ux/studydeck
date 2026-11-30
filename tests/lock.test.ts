import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AlreadyRunning, takeLock } from '../src/node/lock'

test('a second server on one data file is refused, and the lock is released', () => {
  const folder = mkdtempSync(join(tmpdir(), 'studydeck-lock-'))
  const file = join(folder, 'data', 'studydeck.db')
  const release = takeLock(file)
  expect(() => takeLock(file)).toThrow(AlreadyRunning)
  release()
  // Releasing lets the next start in, which is what a clean shutdown needs.
  const again = takeLock(file)
  again()
  rmSync(folder, { recursive: true, force: true })
})

test('a lock left by a process that is gone is taken over', () => {
  const folder = mkdtempSync(join(tmpdir(), 'studydeck-lock-'))
  const file = join(folder, 'studydeck.db')
  writeFileSync(join(folder, 'studydeck.lock'), '999999999')
  const release = takeLock(file)
  release()
  rmSync(folder, { recursive: true, force: true })
})
