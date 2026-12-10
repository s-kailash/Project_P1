# syntax=docker/dockerfile:1
# Multi-stage build for the API and worker (same image, different command).

# ── Build ────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --include-workspace-root=false
COPY prisma ./prisma
COPY backend ./backend
RUN npx prisma generate --schema prisma/schema.prisma \
 && npm run build --workspace backend

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl tini
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --include-workspace-root=false --omit=dev \
 && npm cache clean --force
COPY prisma ./prisma
RUN npx prisma generate --schema prisma/schema.prisma
COPY --from=build /app/backend/dist ./backend/dist

# Never run as root inside the container.
USER node
EXPOSE 4000
# tini as PID 1 forwards SIGTERM so graceful shutdown works.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "backend/dist/server.js"]
