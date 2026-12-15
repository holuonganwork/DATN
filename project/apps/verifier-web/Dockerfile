# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder

WORKDIR /app

# Root workspace packages supply @certchain/* sources and runtime deps (viem, noble, merkle-tree)
# Copy credential-core source before npm ci so its prepare script succeeds.
COPY package.json package-lock.json ./
COPY packages/credential-core ./packages/credential-core
COPY packages/blockchain/package.json ./packages/blockchain/package.json
COPY packages/pdf/package.json ./packages/pdf/package.json
COPY packages/verifier-sdk/package.json ./packages/verifier-sdk/package.json
COPY apps/verifier-cli/package.json ./apps/verifier-cli/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY workers/chain-worker/package.json ./workers/chain-worker/package.json

RUN npm ci

COPY apps/verifier-web/package.json apps/verifier-web/package-lock.json ./apps/verifier-web/
RUN npm --prefix /app/apps/verifier-web ci

COPY packages/blockchain ./packages/blockchain
COPY packages/verifier-sdk ./packages/verifier-sdk
COPY apps/verifier-web ./apps/verifier-web

RUN npm --prefix /app/apps/verifier-web run build

FROM nginx:1.27-alpine AS runner

COPY apps/verifier-web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/verifier-web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1/nginx-health >/dev/null || exit 1
