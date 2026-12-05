import { describe, expect, test } from 'bun:test'
import { api, ApiError } from '../src/client/api.ts'

/** Answers every request with one prepared response, then restores fetch. */
function stubFetch(response: Response): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async () => response) as unknown as typeof fetch
  return () => {
    globalThis.fetch = original
  }
}

describe('api', () => {
  test('carries the status of a refused request', async () => {
    const restore = stubFetch(
      Response.json({ error: 'Sign in required' }, { status: 401 }),
    )
    try {
      const failed = api('/api/data')
      await expect(failed).rejects.toThrow('Sign in required')
      const error = await failed.catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).status).toBe(401)
    } finally {
      restore()
    }
  })

  test('reads a successful payload', async () => {
    const restore = stubFetch(Response.json({ ok: true }))
    try {
      await expect(api('/api/health')).resolves.toEqual({ ok: true })
    } finally {
      restore()
    }
  })
})
