#!/bin/sh
set -eu

echo "[certchain-api] Running Prisma database migrations..."
node /app/node_modules/prisma/build/index.js migrate deploy --schema=/app/apps/api/prisma/schema.prisma

# Note: Do not auto-seed demo accounts on container boot (run seed.js explicitly if needed).
echo "[certchain-api] Starting NestJS API server..."
exec node /app/apps/api/dist/src/main.js
