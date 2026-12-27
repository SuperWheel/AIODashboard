#!/usr/bin/env bash
# Offline. Usage: scripts/build-assistant-runtime.sh [output-dir] [--check-trace file]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec python3 -I -B "$here/assistant-runtime/build.py" "$@"
