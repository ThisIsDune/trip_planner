#!/usr/bin/env sh
# Cloudflare Pages build: copy only browser assets into dist/ (IMPLEMENTATION.md §8.1).
set -eu
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist
cp index.html style.css sw.js dist/
for file in *.js; do [ "$file" = server.mjs ] || cp "$file" dist/; done
cp -R screens vendor spikes dist/
echo "Built $(find dist -type f | wc -l | tr -d ' ') files into dist/"
