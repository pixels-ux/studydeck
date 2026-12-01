import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AlreadyRunning, takeLock } from '../src/node/lock'
import { studydeckApi } from '../src/node/vitePlugin'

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

test('the dev plugin takes the lock, and gives it back when its server closes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'studydeck-dev-lock-'))
  const file = join(folder, 'data', 'studydeck.db')
  const httpServer = new EventEmitter()
  const configure = studydeckApi(file).configureServer as (server: unknown) => void
  configure({ httpServer, middlewares: { use() {} } })
  // While `bun run dev` holds the file, starting the built server is refused.
  expect(() => takeLock(file)).toThrow(AlreadyRunning)
  httpServer.emit('close')
  takeLock(file)()
  await new Promise((done) => setTimeout(done, 100))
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
