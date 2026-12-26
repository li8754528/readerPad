#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -f "$ROOT_DIR/config.json" ]; then
  echo "[INFO] config.json not found, copying from config.example.json ..."
  cp "$ROOT_DIR/config.example.json" "$ROOT_DIR/config.json"
fi

echo "[INFO] Initializing SQLite database..."
python3 "$ROOT_DIR/scripts/db.py" init >/dev/null 2>&1 || python "$ROOT_DIR/scripts/db.py" init >/dev/null 2>&1 || true

echo "[INFO] Starting ReaderPad server..."
exec node "$ROOT_DIR/server.mjs"
