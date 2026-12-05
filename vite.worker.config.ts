import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    ssr: 'src/node/worker.ts',
    outDir: 'dist/worker',
    emptyOutDir: true,
  },
})