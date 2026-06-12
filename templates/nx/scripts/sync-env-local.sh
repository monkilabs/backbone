#!/usr/bin/env bash
# Regenerate .env.local from .env.d/*.env
# .env.local is an aggregation — never edit it directly; edit the per-domain
# files in .env.d/ and re-run this script.
#
# Usage: bash scripts/sync-env-local.sh
#        (also exposed as: npm run env:sync)

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ ! -d .env.d ]; then
  echo "ERROR: .env.d/ does not exist. Cannot sync." >&2
  exit 1
fi

OUT=.env.local
TMP=".env.local.tmp.$$"

{
  echo "# AUTO-GENERATED from .env.d/*.env — do not edit directly."
  echo "# To change values: edit the appropriate file in .env.d/ and re-run:"
  echo "#   npm run env:sync   (or: bash scripts/sync-env-local.sh)"
  echo "# Generated: $(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  echo ""
  for f in .env.d/*.env; do
    [ -e "$f" ] || continue
    echo "# === $(basename "$f") ==="
    cat "$f"
    echo ""
  done
} > "$TMP"

mv "$TMP" "$OUT"
chmod 600 "$OUT"

var_count=$(grep -cE '^[A-Z][A-Z0-9_]*=' "$OUT" || true)
echo "Wrote $OUT with $var_count variables from $(ls .env.d/*.env 2>/dev/null | wc -l | tr -d ' ') files."
