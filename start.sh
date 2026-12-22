#!/usr/bin/env bash
# PacketShala launcher for Linux / macOS (Windows users: double-click START.bat)
set -e
cd "$(dirname "$0")"
PORT="${PACKETSHALA_PORT:-8000}"
PY="$(command -v python3 || command -v python)"
[ -z "$PY" ] && { echo "Python 3.10+ is required"; exit 1; }
[ -f frontend/dist/index.html ] || { echo "frontend/dist missing: cd frontend && npm install && npm run build"; exit 1; }
if [ ! -x backend/.venv/bin/python ]; then "$PY" -m venv backend/.venv; fi
if [ ! -f backend/.venv/installed.txt ]; then backend/.venv/bin/python -m pip install -q -r backend/requirements.txt && echo ok > backend/.venv/installed.txt; fi
echo "PacketShala: http://127.0.0.1:$PORT  (Ctrl+C to stop)"
( sleep 2; (xdg-open "http://127.0.0.1:$PORT" || open "http://127.0.0.1:$PORT") >/dev/null 2>&1 ) &
exec backend/.venv/bin/python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port "$PORT" --log-level warning
