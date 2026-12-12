#!/bin/sh
set -eu

pnpm install --frozen-lockfile --store-dir /pnpm/store

exec pnpm dev --host 0.0.0.0 --port 9890 --strictPort
