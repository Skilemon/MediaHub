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
    && rm -rf node_modules/@next/swc-*-musl node_modules/@img/*musl* node_modules/@node-rs/*-musl node_modules/@rollup/*musl* \
    # Purely front-end packages are bundled into .next/static at build time;
    # neither the server (next start) nor the tsx worker loads them at runtime.
    # NOTE: clsx / tailwind-merge / class-variance-authority are kept — lib/utils.ts
    # imports them and the worker can reach that module transitively.
    && rm -rf node_modules/lucide-react node_modules/@radix-ui node_modules/react-day-picker node_modules/date-fns \
    # Strip source maps and TypeScript declarations — never used at runtime.
    && find node_modules -name '*.map' -type f -delete \
    && find node_modules \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -type f -delete

# Debian's ffmpeg pulls in a large dependency chain (libllvm, mesa, z3, flite…)
# that transcoding never loads. Install it in a throwaway stage, then export only
# the ffmpeg/ffprobe binaries plus their *actually linked* shared libraries.
# Core glibc/gcc libraries are deliberately excluded so the runtime uses the
# base image's own copies (avoiding ABI drift / global dynamic-linker conflicts).
FROM node:24-bookworm-slim AS sysstage
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /ffmpeg-min/bin /ffmpeg-min/lib \
    && cp /usr/bin/ffmpeg /usr/bin/ffprobe /ffmpeg-min/bin/ \
    && ldd /usr/bin/ffmpeg /usr/bin/ffprobe 2>/dev/null | grep -oE '/[^ ]+\.so[^ ]*' | sort -u > /tmp/solist.txt \
    && for so in $(cat /tmp/solist.txt); do [ -f "$so" ] && cp -L "$so" /ffmpeg-min/lib/ 2>/dev/null || true; done \
    && for round in 1 2 3; do \
         for so in /ffmpeg-min/lib/*.so*; do [ -f "$so" ] || continue; \
           for dep in $(ldd "$so" 2>/dev/null | grep -oE '/[^ ]+\.so[^ ]*'); do \
             b=$(basename "$dep"); \
             case "$b" in libc.so.6|libm.so.6|libpthread.so.0|libdl.so.2|librt.so.1|ld-linux*|libgcc_s.so.1|libstdc++.so.6|libresolv.so.2) continue;; esac; \
             [ -f "$dep" ] && [ ! -e "/ffmpeg-min/lib/$b" ] && cp -L "$dep" /ffmpeg-min/lib/ 2>/dev/null || true; \
           done; \
         done; \
       done

FROM node:24-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Asia/Shanghai \
    DATA_DIR=/data \
    PORT=3000

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       supervisor \
       curl \
       ca-certificates \
       libimage-exiftool-perl \
       libraw-bin \
    && rm -rf /var/lib/apt/lists/*
# libheif-examples was dropped: HEIF/HEIC decoding is handled by sharp
# (its prebuilt binaries bundle libheif); no code calls the heif-* CLI tools.
# ffmpeg is NOT apt-installed here — see the minimal export from sysstage below.

COPY --from=sysstage /ffmpeg-min/bin/ffmpeg /usr/local/ffmpeg-bin/ffmpeg
COPY --from=sysstage /ffmpeg-min/bin/ffprobe /usr/local/ffmpeg-bin/ffprobe
COPY --from=sysstage /ffmpeg-min/lib /usr/local/ffmpeg-lib
# Isolate the ffmpeg library path behind thin wrappers so node / sharp / exiftool
# are never affected by a global LD_LIBRARY_PATH. The app calls spawn("ffmpeg"/"ffprobe")
# by name, so these wrappers on PATH are picked up transparently.
RUN printf '%s\n' '#!/bin/sh' 'LD_LIBRARY_PATH=/usr/local/ffmpeg-lib exec /usr/local/ffmpeg-bin/ffmpeg "$@"' > /usr/local/bin/ffmpeg \
    && printf '%s\n' '#!/bin/sh' 'LD_LIBRARY_PATH=/usr/local/ffmpeg-lib exec /usr/local/ffmpeg-bin/ffprobe "$@"' > /usr/local/bin/ffprobe \
    && chmod +x /usr/local/bin/ffmpeg /usr/local/bin/ffprobe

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
