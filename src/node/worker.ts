import { createApp } from '../server/app.ts'
import { dbBackups } from '../server/dbBackups.ts'
import { ensureSchema } from '../server/db.ts'
import { type Env } from '../server/env'
import type { SqlDatabase } from '../server/sql'
import {
  guestLimit,
  guestOwner,
  guestWorkspaces,
  newGuest,
  pickViewer,
  purgeGuestWorkspaces,
} from './guest.ts'
import { createFreebuffAuth, isSameOriginRequest } from '@freebuff/auth'

interface WorkerEnv extends Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  DB: any // D1Database
  FREEBUFF_CLIENT_ID: string
  FREEBUFF_ISSUER?: string
  APP_ORIGIN: string
  /** Optional cap on guest workspaces; `guestLimit` explains how it is read. */
  MAX_GUEST_WORKSPACES?: string
}

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE']

interface Worker {
  db: unknown
  auth: ReturnType<typeof createFreebuffAuth>
  app: ReturnType<typeof createApp>
}

/** The app and its auth, wired to one database. */
function build(env: WorkerEnv): Worker {
  const db = env.DB as SqlDatabase
  // A Worker has no folder beside a data file, so its automatic copies live in
  // the same database as the workspace: newest seven, per account or guest.
  const backups = dbBackups(db)
  const auth = createFreebuffAuth({
    clientId: env.FREEBUFF_CLIENT_ID,
    issuer: env.FREEBUFF_ISSUER,
    baseUrl: env.APP_ORIGIN,
  })
  const app = createApp(db, {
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
    backups: backups.store,
    automaticBackups: backups.policy,
    getUser: async (request: Request) =>
      pickViewer(await auth.getUser(request), request),
    // Read even when signed in: the guest cookie survives sign-in, and that is
    // the workspace this browser can still choose to keep.
    guestOwner,
    // Writes are accepted only on the addresses this deployment answers on: the
    // site's own origin, plus the loopback names a local `wrangler dev` uses.
    hostAllowlist: new Set([
      'localhost',
      '127.0.0.1',
      '::1',
      new URL(env.APP_ORIGIN).hostname,
    ]),
  })
  return { db: env.DB, auth, app }
}

/**
 * Kept for the next request in this isolate, per database. Nothing about the
 * owner of a request lives here — that comes from the request itself — so two
 * visitors sharing the instance never share a notebook.
 */
let built: Worker | undefined

function setup(env: WorkerEnv) {
  const current = built && built.db === env.DB ? built : build(env)
  built = current
  const { auth: signedIn, app } = current

  /** Who this request speaks for: the account, or this browser's guest. */
  const viewer = async (request: Request) =>
    pickViewer(await signedIn.getUser(request), request)

  return signedIn.wrap(async (request: Request, env: WorkerEnv) => {
    const url = new URL(request.url)

    // Continuing without an account: hand this browser a guest workspace, as
    // long as the database still has room for one.
    if (url.pathname === '/guest') {
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response('Use GET.', { status: 405 })
      if (await viewer(request))
        return new Response(null, { status: 303, headers: { Location: '/' } })
      const db = env.DB as SqlDatabase
      await ensureSchema(db)
      // Empty workspaces left by visitors who came and went would otherwise
      // count toward the cap forever, because neither owner ever returns to
      // purge their own.
      await purgeGuestWorkspaces(db)
      if ((await guestWorkspaces(db)) >= guestLimit(env.MAX_GUEST_WORKSPACES))
        return new Response(null, {
          status: 303,
          headers: { Location: '/?guest=full' },
        })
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
    const response = await app.fetch(request)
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
