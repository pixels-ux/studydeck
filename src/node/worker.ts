import { createApp } from '../server/app.ts'
import { type Env } from '../server/env'
import { guestOwner, newGuest } from './guest.ts'
import { createFreebuffAuth, isSameOriginRequest } from '@freebuff/auth'

interface WorkerEnv extends Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  DB: any // D1Database
  FREEBUFF_CLIENT_ID: string
  FREEBUFF_ISSUER?: string
  APP_ORIGIN: string
}

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE']

// One instance per isolate
let auth: ReturnType<typeof createFreebuffAuth> | undefined
let app: ReturnType<typeof createApp> | undefined

function setup(env: WorkerEnv) {
  auth ??= createFreebuffAuth({
    clientId: env.FREEBUFF_CLIENT_ID,
    issuer: env.FREEBUFF_ISSUER,
    baseUrl: env.APP_ORIGIN,
  })
  const signedIn = auth

  /**
   * Who this request speaks for: the signed-in account, or the guest workspace
   * the browser was given when it chose to continue without one. A real
   * session always wins, so signing in picks up from the account.
   */
  const viewer = async (request: Request) => {
    const user = await signedIn.getUser(request)
    if (user) return { sub: user.sub }
    const guest = guestOwner(request)
    return guest ? { sub: guest, guest: true } : null
  }

  app ??= createApp(env.DB as any, {
    AI_PROVIDER: env.AI_PROVIDER,
    AI_BASE_URL: env.AI_BASE_URL,
    AI_MODEL: env.AI_MODEL,
    OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GOOGLE_API_KEY: env.GOOGLE_API_KEY,
    GROQ_API_KEY: env.GROQ_API_KEY,
    MISTRAL_API_KEY: env.MISTRAL_API_KEY,
    DEEPSEEK_API_KEY: env.DEEPSEEK_API_KEY,
    TOGETHER_API_KEY: env.TOGETHER_API_KEY,
    OPENAI_API_KEY: env.OPENAI_API_KEY,
    OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    OLLAMA_BASE_URL: env.OLLAMA_BASE_URL,
    OLLAMA_MODEL: env.OLLAMA_MODEL,
  } as any, {
    getUser: viewer,
    // Writes are accepted only on the addresses this deployment answers on: the
    // site's own origin, plus the loopback names a local `wrangler dev` uses.
    hostAllowlist: new Set([
      'localhost',
      '127.0.0.1',
      '::1',
      new URL(env.APP_ORIGIN).hostname,
    ]),
  })

  return signedIn.wrap(async (request: Request, env: WorkerEnv) => {
    const url = new URL(request.url)

    // Continuing without an account: hand this browser a guest workspace.
    if (url.pathname === '/guest') {
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response('Use GET.', { status: 405 })
      if (await viewer(request))
        return new Response(null, { status: 303, headers: { Location: '/' } })
      const { cookie } = newGuest()
      return new Response(null, {
        status: 303,
        headers: { Location: '/', 'Set-Cookie': cookie },
      })
    }

    // Health check (no account needed)
    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    // API routes: an account or a guest workspace is required
    if (url.pathname.startsWith('/api/')) {
      if (!(await viewer(request))) {
        return new Response(JSON.stringify({ error: 'Sign in required' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      // State-changing requests: same-origin only
      if (WRITE_METHODS.includes(request.method)) {
        if (!isSameOriginRequest(request, env.APP_ORIGIN)) {
          return new Response(JSON.stringify({ error: 'Cross-origin request refused.' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          })
        }
      }
    }

    // Serve static assets or API
    const response = await app!.fetch(request)
    // If the app returned 404 for a non-API path, try static assets
    if (response.status === 404 && !url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }
    return response
  })
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx: any): Promise<Response> {
    return setup(env)(request, env)
  },
}
