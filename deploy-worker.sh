#!/bin/bash
# Builds everything a Sites deploy uploads: the client assets in dist/client and
# one self-contained worker in dist/deploy/worker.js. Wrangler resolves the bare
# imports the Vite SSR build leaves behind, so the uploaded module has none —
# Sites refuses a worker that still imports `hono`, `mammoth` or the like.
set -euo pipefail
cd "$(dirname "$0")"
bun run build
./node_modules/.bin/vite build --config vite.worker.config.ts
./node_modules/.bin/wrangler deploy \
  --config wrangler.worker.jsonc \
  --dry-run \
  --outdir dist/deploy
echo "Ready: dist/deploy/worker.js + dist/client (manifest: sites-deploy.json)"
