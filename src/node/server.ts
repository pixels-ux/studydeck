import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../server/app.ts'
import { resolveProvider } from '../server/providers.ts'
import {
  BACKUP_KEEP,
  backupFolder,
  backupRefusal,
  backupsFor,
  fileBackups,
} from './backups.ts'
import { readAiEnv } from './env.ts'
import { sendResponse, toRequest } from './http.ts'
import { takeLock } from './lock.ts'
import { openDatabase } from './sqlite.ts'
import { serveAsset } from './static.ts'

/** The port the environment asked for, or a refusal to start on a bad one. */
function portNumber(): number {
  const asked = (process.env.PORT ?? '').trim()
  if (!asked) return 3000
  const port = Number(asked)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    console.error(`PORT must be a number from 1 to 65535, not "${asked}".`)
    process.exit(1)
  }
  return port
}

const port = portNumber()
// Loopback by default: the data file holds every note and the saved AI key, and
// the API has no login. Reaching it from another machine is a choice, not the
// starting point.
const host = process.env.HOST || '127.0.0.1'
// The data file and the build sit beside the project, not next to whatever
// directory the command was run from: a fresh `data/` there would read as an
// empty workspace.
const projectRoot = fileURLToPath(new URL('../../', import.meta.url))
const asked = process.env.DATABASE_PATH
const databasePath =
  asked === undefined
    ? join(projectRoot, 'data', 'studydeck.db')
    : asked === ':memory:'
      ? ':memory:'
      : resolve(asked)
const staticDir = resolve(
  process.env.STATIC_DIR || join(projectRoot, 'dist', 'client'),
)

// One server per data file: a second would share its write-ahead log and rotate
// the same backups folder against the first.
const releaseLock = (() => {
  try {
    return takeLock(databasePath)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
})()
process.on('exit', () => releaseLock())

// The app never touches the disk: it lists and reads copies through this.
const store = databasePath === ':memory:' ? null : fileBackups(databasePath)
const app = createApp(openDatabase(databasePath), readAiEnv(), {
  backups: store ?? undefined,
  // A write is only from localhost: the Host header is one of the addresses
  // this server listens on, or the request carries Sec-Fetch-Site: same-origin
  // (the browser sets that only from this origin). This blocks a DNS-rebound
  // page, whose requests carry a Host that is not on the allowlist.
  hostAllowlist: new Set<string>([
    'localhost',
    '127.0.0.1',
    '::1',
    host,
  ]),
})

/**
 * Automatic copies read from the app's own export route, so they are exactly
 * the file Import a backup reads.
 */
const backups = backupsFor(databasePath, app)
void backups?.startup()

const server = createServer(async (req, res) => {
  // Nothing outside the API can change the data, so only it is backed up.
  const apiPath = req.url?.startsWith('/api/')
    ? (req.url.split('?')[0] ?? req.url)
    : ''
  const method = req.method ?? 'GET'
  try {
    // A request that can empty something waits for its copy first.
    if (backups && apiPath) await backups.before(method, apiPath)
    const request = toRequest(req)
    const response = apiPath
      ? await app.fetch(request)
      : await serveAsset(request, staticDir)
    if (backups && apiPath) backups.after(method, apiPath, response.ok)
    await sendResponse(response, res)
  } catch (error) {
    // A request that would empty a notebook has no copy of it, so it stops here.
    const refusal = backupRefusal(error)
    if (refusal) {
      await sendResponse(refusal, res)
      return
    }
    console.error('Request failed', error)
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('Something went wrong.')
  }
})

server.listen(port, host, () => {
  console.log(
    `Studydeck on http://${host === '0.0.0.0' || host === '::' ? 'localhost' : host}:${port}`,
  )
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1')
    console.log(
      `Listening on ${host}: anyone who can reach this machine can open your notes, so keep it to a network you trust.`,
    )
  console.log(`Your data file: ${resolve(databasePath)}`)
  if (backups)
    console.log(
      `Automatic backups: ${backupFolder(databasePath)} (newest ${BACKUP_KEEP})`,
    )
  const provider = resolveProvider(readAiEnv())
  if (provider)
    console.log(`AI desk: ${provider.label} (${provider.model})`)
  else
    console.log(
      'AI desk: not connected. Add a key under Settings → API keys.',
    )
})

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
