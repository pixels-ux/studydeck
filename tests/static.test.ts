import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serveAsset, staticPath } from '../src/node/static'

let folder: string | null = null

afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true })
  folder = null
})

/** A build folder, and a sibling whose name starts with the same word. */
function build(): string {
  folder = mkdtempSync(join(tmpdir(), 'studydeck-static-'))
  const client = join(folder, 'client')
  mkdirSync(join(client, 'assets'), { recursive: true })
  writeFileSync(join(client, 'index.html'), '<div id="root"></div>')
  writeFileSync(join(client, 'assets', 'app.js'), 'console.log(1)')
  mkdirSync(join(folder, 'client-backup'))
  writeFileSync(join(folder, 'client-backup', 'secret.txt'), 'SIBLING SECRET')
  return client
}

test('a built asset is served with its type and the security headers', async () => {
  const client = build()
  const response = await serveAsset(
    new Request('http://localhost/assets/app.js'),
    client,
  )
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe(
    'text/javascript; charset=utf-8',
  )
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  expect(response.headers.get('content-security-policy')).toContain(
    "script-src 'self'",
  )
  expect(await response.text()).toBe('console.log(1)')
})

test('a client-side route falls back to the shell', async () => {
  const client = build()
  const response = await serveAsset(
    new Request('http://localhost/timetable/whatever'),
    client,
  )
  expect(response.status).toBe(200)
  expect(await response.text()).toBe('<div id="root"></div>')
})

test('an encoded climb out of the build is not served', async () => {
  const client = build()
  // The URL parser removes a literal `..`, so the escape has to be encoded to
  // reach the file system at all: this is the one that used to work.
  for (const path of [
    '/%2e%2e%2fclient-backup%2fsecret.txt',
    '/assets/%2e%2e%2f%2e%2e%2fclient-backup%2fsecret.txt',
  ]) {
    const response = await serveAsset(new Request(`http://localhost${path}`), client)
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('SIBLING SECRET')
  }
  expect(staticPath(client, '/../client-backup/secret.txt')).toBeNull()
})

test('only a GET of a built file is served', async () => {
  const client = build()
  const posted = await serveAsset(
    new Request('http://localhost/index.html', { method: 'POST' }),
    client,
  )
  expect(posted.status).toBe(405)
  const missing = await serveAsset(
    new Request('http://localhost/assets/nope.js'),
    client,
  )
  expect(missing.status).toBe(200)
  expect(missing.headers.get('content-type')).toContain('text/html')
})
