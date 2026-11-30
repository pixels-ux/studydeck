import { defineConfig } from 'vite'

/**
 * The server bundle only — `bun run build` runs it second, after the client.
 *
 * It registers no plugins, so it mounts no API: serving the app with it answers
 * every `/api/*` call with Vite's single-page fallback, a bare 404 carrying none
 * of the app's headers. Only `vite.config.ts` mounts `studydeckApi()`, so the
 * app is started with `bun run dev` and this config is refused in serve mode
 * rather than quietly leaving a workspace with no backend.
 */
export default defineConfig(({ command }) => {
  if (command === 'serve') {
    throw new Error(
      'vite.server.config.ts builds the server bundle and mounts no API, so every /api request would 404. Start the app with `bun run dev`, which uses vite.config.ts.',
    )
  }
  return {
    build: {
      ssr: 'src/node/server.ts',
      outDir: 'dist/server',
      target: 'node22',
      emptyOutDir: true,
    },
  }
})
