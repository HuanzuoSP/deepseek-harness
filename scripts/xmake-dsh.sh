#!/usr/bin/env bash
set -euo pipefail

DSH_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
INTEGRATION_ROOT="${DSH_XMAKE_PROJECT_ROOT:-/d/codex/dsh-codex-agent}"
LAUNCHER="$INTEGRATION_ROOT/scripts/xmake-dsh.sh"

if [[ ! -f "$LAUNCHER" ]]; then
  echo "xmake integration launcher not found: $LAUNCHER" >&2
  echo "Set DSH_XMAKE_PROJECT_ROOT to the dsh-codex-agent integration repository." >&2
  exit 1
fi

export DSH_SOURCE_ROOT="${DSH_SOURCE_ROOT:-$DSH_ROOT}"

DSH_VERSION_ARGS=()
if [[ "${1:-}" == "--dsh" ]]; then
  if [[ "$#" -lt 2 ]]; then
    echo "Usage: bash scripts/xmake-dsh.sh [--dsh alpha|rc1] [xmake options]" >&2
    exit 2
  fi
  DSH_VERSION_ARGS=("$1" "$2")
  shift 2
fi

exec bash "$LAUNCHER" "${DSH_VERSION_ARGS[@]}" dsh-desktop "$@"
