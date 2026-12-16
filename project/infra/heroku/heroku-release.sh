#!/bin/sh
set -eu

if [ -n "${DATABASE_URL:-}" ] && [ -n "${DYNO:-}" ]; then
  DATABASE_URL="$(node -e '
    const raw = process.env.DATABASE_URL || "";
    try {
      const u = new URL(raw);
      const local = new Set(["localhost", "127.0.0.1", "::1"]);
      if ((u.protocol === "postgres:" || u.protocol === "postgresql:") && !local.has(u.hostname.toLowerCase())) {
        if (!u.searchParams.has("sslmode")) u.searchParams.set("sslmode", "require");
        if (!u.searchParams.has("sslaccept")) u.searchParams.set("sslaccept", "accept_invalid_certs");
        process.stdout.write(u.toString());
      } else {
        process.stdout.write(raw);
      }
    } catch {
      process.stdout.write(raw);
    }
  ')"
  export DATABASE_URL
fi

echo "[certchain-release] Running Prisma database migrations..."
exec node /app/node_modules/prisma/build/index.js migrate deploy --schema=/app/apps/api/prisma/schema.prisma
