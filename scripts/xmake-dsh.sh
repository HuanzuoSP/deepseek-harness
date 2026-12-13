#!/usr/bin/env bash
set -euo pipefail

DSH_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
INTEGRATION_ROOT="${DSH_XMAKE_PROJECT_ROOT:-/d/codex/paletteGenerator/dsh-codex-agent}"
LAUNCHER="$INTEGRATION_ROOT/scripts/xmake-dsh.sh"

if [[ ! -f "$LAUNCHER" ]]; then
  echo "xmake integration launcher not found: $LAUNCHER" >&2
  echo "Set DSH_XMAKE_PROJECT_ROOT to the dsh-codex-agent integration repository." >&2
  exit 1
fi

export DSH_SOURCE_ROOT="${DSH_SOURCE_ROOT:-$DSH_ROOT}"
exec bash "$LAUNCHER" dsh-desktop "$@"
