#!/bin/sh
set -e

CONFIG="${CONFIG_PATH:-${DATA_DIR:-/data}/config/config.json}"

if [ -f "$CONFIG" ]; then
  echo "[entrypoint] running migrations…"
  /app/node_modules/.bin/tsx /app/scripts/migrate.ts
else
  echo "[entrypoint] no config found, starting in setup mode"
fi

exec /usr/bin/supervisord -c /app/docker/supervisord.conf
