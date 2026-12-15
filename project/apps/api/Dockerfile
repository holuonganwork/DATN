# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy workspace manifests and @certchain/credential-core source (its prepare script runs tsc)
COPY package.json package-lock.json ./
COPY packages/credential-core ./packages/credential-core
COPY packages/blockchain/package.json ./packages/blockchain/package.json
COPY packages/pdf/package.json ./packages/pdf/package.json
COPY packages/verifier-sdk/package.json ./packages/verifier-sdk/package.json
COPY apps/verifier-cli/package.json ./apps/verifier-cli/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY workers/chain-worker/package.json ./workers/chain-worker/package.json

RUN npm ci

# Copy remaining sources required to build API and its internal packages
COPY packages/blockchain ./packages/blockchain
COPY packages/pdf ./packages/pdf
COPY apps/api ./apps/api

RUN npm run build --workspace @certchain/pdf \
  && npm run db:generate --workspace certificate-api \
  && npm run build --workspace certificate-api \
  && test -f /app/apps/api/dist/src/main.js \
  && test -f /app/apps/api/dist/prisma/seed.js

# Preserve generated Prisma client & CLI before pruning devDependencies
RUN cp -a /app/node_modules/.prisma /tmp/prisma-dot \
  && cp -a /app/node_modules/@prisma /tmp/prisma-at \
  && cp -a /app/node_modules/prisma /tmp/prisma-cli \
  && npm prune --omit=dev \
  && rm -rf /app/node_modules/.prisma /app/node_modules/@prisma \
  && mv /tmp/prisma-dot /app/node_modules/.prisma \
  && mv /tmp/prisma-at /app/node_modules/@prisma \
  && mv /tmp/prisma-cli /app/node_modules/prisma \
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
COPY --chown=node:node --from=builder /app/packages/pdf/package.json ./packages/pdf/package.json
COPY --chown=node:node --from=builder /app/packages/pdf/dist ./packages/pdf/dist
COPY --chown=node:node --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --chown=node:node --from=builder /app/apps/api/dist ./apps/api/dist
COPY --chown=node:node --from=builder /app/apps/api/prisma ./apps/api/prisma

RUN mkdir -p /app/apps/api/storage-data && chown -R node:node /app/apps/api/storage-data

COPY apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
  && chmod +x /usr/local/bin/docker-entrypoint.sh

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
