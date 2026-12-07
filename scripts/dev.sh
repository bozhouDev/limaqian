#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER_DIR="$ROOT_DIR/server"
WEB_DIR="$ROOT_DIR/web"
PORT="${QUICKSIGN_PORT:-8000}"
HOST="${QUICKSIGN_HOST:-127.0.0.1}"

if [[ ! -x "$SERVER_DIR/.venv/bin/uvicorn" ]]; then
  echo "[QuickSign] Backend venv not found at $SERVER_DIR/.venv"
  echo "Run: python3 -m venv $SERVER_DIR/.venv && $SERVER_DIR/.venv/bin/pip install -r $SERVER_DIR/requirements.txt"
  exit 1
fi

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT INT TERM

echo "[QuickSign] Starting FastAPI backend on http://${HOST}:${PORT} ..."
(
  cd "$SERVER_DIR"
  exec "$SERVER_DIR/.venv/bin/uvicorn" app.main:app --host "$HOST" --port "$PORT" --reload
) &
PIDS+=($!)

if [[ -f "$WEB_DIR/package.json" && "${QUICKSIGN_BACKEND_ONLY:-0}" != "1" ]]; then
  if [[ ! -d "$WEB_DIR/node_modules" ]]; then
    echo "[QuickSign] Installing web dependencies..."
    (cd "$WEB_DIR" && npm install)
  fi
  echo "[QuickSign] Starting Vite frontend dev server..."
  (
    cd "$WEB_DIR"
    exec npm run dev -- --host
  ) &
  PIDS+=($!)
fi

wait
