import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

/**
 * Every page and asset carries these. The app is one origin with no third-party
 * script, so the policy can stay tight: the theme script that runs before the
 * first paint is a file of its own, not an inline one.
 */
const HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; connect-src 'self'; object-src 'none'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
}

/**
 * The file a URL path names inside the build, or null when it points outside
 * it. `startsWith(root)` alone would accept a sibling folder called
 * `client-old`, so the comparison uses the separator.
 */
export function staticPath(root: string, pathname: string): string | null {
  const base = root.endsWith(sep) ? root : root + sep
  const path = resolve(root, `.${pathname}`)
  if (!path.startsWith(base)) return null
  return existsSync(path) && statSync(path).isFile() ? path : null
}

function fileResponse(path: string, pathname: string): Response {
  const type = TYPES[extname(path).toLowerCase()] || 'application/octet-stream'
  // Vite fingerprints everything under /assets, so those never change.
  const cache = pathname.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  const stream = Readable.toWeb(
    createReadStream(path),
  ) as unknown as ReadableStream
  return new Response(stream, {
    headers: {
      ...HEADERS,
      'content-type': type,
      'cache-control': cache,
      'content-length': String(statSync(path).size),
    },
  })
}

/** The built client from `staticDir`, with a single-page fallback. */
export async function serveAsset(
  request: Request,
  staticDir: string,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response('Method not allowed', { status: 405 })
  const index = join(staticDir, 'index.html')
  if (!existsSync(index))
    return new Response(
      'The client is not built yet. Run `bun run build` first.',
      { status: 500 },
    )
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(request.url).pathname)
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  if (pathname.endsWith('/')) pathname += 'index.html'
  // Client-side routes fall back to the single-page app shell, and so does a
  // path that tried to climb out of the build: it is not a file here.
  return fileResponse(staticPath(staticDir, pathname) ?? index, pathname)
}
