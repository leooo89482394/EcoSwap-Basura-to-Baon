#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
PYTHON_BIN="${PYTHON_BIN:-python3}"

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python 3 was not found. Install Python 3.10+ and run this script again."
  exit 1
fi
if [ ! -x .venv/bin/python ]; then
  "$PYTHON_BIN" -m venv .venv
fi
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python sync_shared.py

mkdir -p logs
PIDS=()
cleanup() {
  echo "Stopping EcoSwap services…"
  for pid in "${PIDS[@]:-}"; do kill "$pid" 2>/dev/null || true; done
}
trap cleanup INT TERM EXIT

.venv/bin/python backend/app.py >logs/backend.log 2>&1 & PIDS+=("$!")
.venv/bin/python -m http.server 5001 --bind 127.0.0.1 --directory frontend/student >logs/student.log 2>&1 & PIDS+=("$!")
.venv/bin/python -m http.server 5002 --bind 127.0.0.1 --directory frontend/stall-owner >logs/stall-owner.log 2>&1 & PIDS+=("$!")
.venv/bin/python -m http.server 5003 --bind 127.0.0.1 --directory frontend/point-manager >logs/point-manager.log 2>&1 & PIDS+=("$!")
.venv/bin/python -m http.server 5004 --bind 127.0.0.1 --directory frontend/point-leader >logs/point-leader.log 2>&1 & PIDS+=("$!")

sleep 2
printf '\nEcoSwap Canteen services started.\n'
printf 'API:           http://localhost:5000/api/health\n'
printf 'Student:       http://localhost:5001\n'
printf 'Stall Owner:   http://localhost:5002\n'
printf 'Point Manager: http://localhost:5003\n'
printf 'Point Leader:  http://localhost:5004\n'
printf '\nPress Ctrl+C to stop all services. Logs are in ./logs/.\n\n'
wait
