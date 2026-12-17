#!/bin/sh
# Package only server runtime dependencies. Never include local .env, TLS keys or data.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
dir=$(mktemp -d)
cp package.json package-lock.json README.md "$dir/"
cp -R server docs "$dir/"
cp deploy/backup.mjs "$dir/"
npm ci --prefix "$dir" --omit=dev --ignore-scripts --no-audit --no-fund
tar -czf dist/chiefchat-server-0.1.0.tar.gz -C "$dir" package.json package-lock.json README.md docs server backup.mjs node_modules
echo 'dist/chiefchat-server-0.1.0.tar.gz'
