import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { studydeckApi } from './src/node/vitePlugin.ts'

export default defineConfig({
  plugins: [react(), studydeckApi()],
  // Loopback by default: the API has no login. HOST is deliberate.
  server: { port: 3000, host: process.env.HOST || '127.0.0.1' },
  build: { outDir: 'dist/client', emptyOutDir: true },
})
