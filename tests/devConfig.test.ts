import { expect, test } from 'bun:test'
import type { ConfigEnv, UserConfig } from 'vite'
import serverConfig from '../vite.server.config.ts'

const resolve = (command: ConfigEnv['command']): UserConfig =>
  (serverConfig as unknown as (env: ConfigEnv) => UserConfig)({
    command,
    mode: 'development',
  })

test('the server-build config refuses to serve the app', () => {
  // Serving with it mounts no API, so every /api call would 404 silently.
  expect(() => resolve('serve')).toThrow(/mounts no API/)
})

test('the server-build config still builds the server bundle', () => {
  expect(resolve('build').build?.ssr).toBe('src/node/server.ts')
})
