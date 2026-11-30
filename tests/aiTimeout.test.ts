import { expect, test } from 'bun:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { AiError } from '../src/server/providers'
import { completeChat } from '../src/server/ai'

test('an answer that never comes is given up on', async () => {
  // A provider that accepts the connection and then says nothing is the case
  // that used to hold the request open until the server timed out.
  const silent = createServer(() => {})
  await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done))
  const { port } = silent.address() as AddressInfo
  const provider = {
    id: 'custom' as const,
    label: 'Custom',
    baseUrl: `http://127.0.0.1:${port}`,
    model: 'any',
    headers: {},
  }
  const started = Date.now()
  let failure: unknown = null
  try {
    await completeChat(provider, [{ role: 'user', content: 'hi' }], 16, 120)
  } catch (error) {
    failure = error
  }
  expect(failure).toBeInstanceOf(AiError)
  expect((failure as Error).message).toContain('took too long to answer')
  expect(Date.now() - started).toBeLessThan(5_000)
  silent.closeAllConnections?.()
  await new Promise<void>((done) => silent.close(() => done()))
})
