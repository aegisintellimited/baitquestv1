# Stage 1: Build strict-CSP React frontends
FROM node:22-slim AS builder

WORKDIR /build
COPY package.json tsconfig.json vite.config.ts admin.html player.html ./
COPY src ./src
RUN npm install --no-audit --no-fund && npm run build

# Stage 2: Hardened Non-Root Runtime Container (Node 22 + Built-in SQLite WAL)
FROM node:22-slim

ENV NODE_ENV=production \
    PORT=8000 \
    BAITQUEST_ENV=production \
    BAITQUEST_DB_PATH=/app/runtime/data/baitquest.db \
    BAITQUEST_BACKUP_DIR=/app/runtime/data/backups \
    BAITQUEST_MISSIONS_DIR=/app/examples/missions

RUN groupadd -g 10001 appgroup && \
    useradd -u 10001 -g appgroup -s /bin/sh -d /app appuser

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=builder /build/dist ./dist
COPY server.js ./
COPY server ./server
COPY runtime/migrations ./runtime/migrations
COPY runtime/player ./runtime/player
COPY public ./public
COPY tools/backup-sqlite.mjs ./tools/backup-sqlite.mjs
COPY examples/missions ./examples/missions

RUN mkdir -p /app/runtime/data /app/runtime/data/backups && \
    chown -R appuser:appgroup /app

USER appuser:appgroup

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
