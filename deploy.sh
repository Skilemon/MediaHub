#!/usr/bin/env bash
set -euo pipefail

IMAGE="${1:?用法: ./deploy.sh <ccr.ccs.tencentyun.com/namespace/repo:tag>}"
NAME="${NAME:-mediahub}"
DATA_DIR="${DATA_DIR:-/srv/mediahub/data}"
PORT="${PORT:-3000}"
MEMORY="${MEMORY:-12g}"
CPUS="${CPUS:-7}"

mkdir -p "$DATA_DIR"/config "$DATA_DIR"/media "$DATA_DIR"/tmp "$DATA_DIR"/logs
if [ "$(id -u)" = "0" ]; then
  chown -R 1000:1000 "$DATA_DIR"
fi

STATE_FILE="$DATA_DIR/.current-tag"
PREV=""
if [ -f "$STATE_FILE" ]; then PREV="$(cat "$STATE_FILE")"; fi

run_container() {
  local image="$1"
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --restart unless-stopped \
    -p "127.0.0.1:${PORT}:3000" \
    -v "${DATA_DIR}:/data" \
    --add-host=host.docker.internal:host-gateway \
    -e USE_X_ACCEL="${USE_X_ACCEL:-1}" \
    --memory="$MEMORY" --cpus="$CPUS" \
    "$image"
}

echo "[deploy] pulling $IMAGE"
docker pull "$IMAGE"

run_container "$IMAGE"

echo "[deploy] waiting for health check…"
for _ in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    echo "$IMAGE" > "$STATE_FILE"
    echo "[deploy] success: $IMAGE"
    exit 0
  fi
  sleep 2
done

echo "[deploy] health check failed"
if [ -n "$PREV" ]; then
  echo "[deploy] rolling back to $PREV"
  run_container "$PREV"
fi
exit 1
