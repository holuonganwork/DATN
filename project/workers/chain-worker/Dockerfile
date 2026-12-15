# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/credential-core ./packages/credential-core
COPY packages/blockchain/package.json ./packages/blockchain/package.json
COPY packages/pdf/package.json ./packages/pdf/package.json
COPY packages/verifier-sdk/package.json ./packages/verifier-sdk/package.json
COPY apps/verifier-cli/package.json ./apps/verifier-cli/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY workers/chain-worker/package.json ./workers/chain-worker/package.json

RUN npm ci

COPY packages/blockchain ./packages/blockchain
COPY apps/api/prisma ./apps/api/prisma
COPY workers/chain-worker ./workers/chain-worker

RUN npm run build --workspace @certchain/blockchain \
  && npx --workspace certificate-api prisma generate --schema=/app/apps/api/prisma/schema.prisma \
  && npm run build --workspace @certchain/chain-worker \
  && test -f /app/workers/chain-worker/dist/src/main.js

RUN cp -a /app/node_modules/.prisma /tmp/prisma-dot \
  && cp -a /app/node_modules/@prisma /tmp/prisma-at \
  && npm prune --omit=dev \
  && rm -rf /app/node_modules/.prisma /app/node_modules/@prisma \
  && mv /tmp/prisma-dot /app/node_modules/.prisma \
  && mv /tmp/prisma-at /app/node_modules/@prisma \
  && npm cache clean --force

FROM node:22-bookworm-slim AS runner

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY --chown=node:node --from=builder /app/package.json ./package.json
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/packages/credential-core/package.json ./packages/credential-core/package.json
COPY --chown=node:node --from=builder /app/packages/credential-core/dist ./packages/credential-core/dist
COPY --chown=node:node --from=builder /app/packages/blockchain/package.json ./packages/blockchain/package.json
COPY --chown=node:node --from=builder /app/packages/blockchain/dist ./packages/blockchain/dist
COPY --chown=node:node --from=builder /app/packages/blockchain/node_modules ./packages/blockchain/node_modules
COPY --chown=node:node --from=builder /app/workers/chain-worker/package.json ./workers/chain-worker/package.json
COPY --chown=node:node --from=builder /app/workers/chain-worker/dist ./workers/chain-worker/dist

USER node
EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.WORKER_HEALTH_PORT || 3001) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "workers/chain-worker/dist/src/main.js"]
