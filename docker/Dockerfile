# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /app
# npm is bundled with the node image, so no corepack layer is needed.
COPY package.json package-lock.json ./
# npm may also pull musl variants of native binaries; the Debian runtime
# (glibc) only ever loads the gnu ones, so the musl copies are dead weight.
RUN npm ci --no-audit --no-fund \
    && rm -rf node_modules/@next/swc-*-musl node_modules/@img/*musl* node_modules/@node-rs/*-musl node_modules/@rollup/*musl*

FROM node:24-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# .next/cache is only a build cache (webpack) — no ISR/fetch cache is used,
# and next start recreates the directory on demand.
RUN npm run build \
    && rm -rf .next/cache

FROM node:24-bookworm-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && rm -rf node_modules/@next/swc-*-musl node_modules/@img/*musl* node_modules/@node-rs/*-musl node_modules/@rollup/*musl*

FROM node:24-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Asia/Shanghai \
    DATA_DIR=/data \
    PORT=3000

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ffmpeg \
       supervisor \
       curl \
       ca-certificates \
       libimage-exiftool-perl \
       libraw-bin \
    && rm -rf /var/lib/apt/lists/*
# libheif-examples was dropped: HEIF/HEIC decoding is handled by sharp
# (its prebuilt binaries bundle libheif); no code calls the heif-* CLI tools.

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/worker ./worker
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/docker ./docker
COPY --from=builder /app/config.example.json ./config.example.json

RUN mkdir -p /data/config /data/media /data/tmp /data/logs \
    && chown -R node:node /app /data \
    && chmod +x /app/docker/entrypoint.sh

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["/app/docker/entrypoint.sh"]
