#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${DATA_DIR:-/srv/mediahub/data}"
BACKUP_DIR="${BACKUP_DIR:-/srv/mediahub/backups}"
DATABASE_URL="${DATABASE_URL:?请设置 DATABASE_URL（postgres://user:pass@host:5432/db）}"
KEEP_DAYS="${KEEP_DAYS:-7}"

stamp="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

echo "[backup] database"
pg_dump "$DATABASE_URL" | gzip > "$BACKUP_DIR/db-$stamp.sql.gz"

echo "[backup] config (contains secrets, keep secure)"
tar -czf "$BACKUP_DIR/config-$stamp.tar.gz" -C "$DATA_DIR" config

echo "[backup] media"
rsync -a "$DATA_DIR/media/" "$BACKUP_DIR/media/"

find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.sql.gz' -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'config-*.tar.gz' -mtime "+$KEEP_DAYS" -delete

echo "[backup] done -> $BACKUP_DIR"
