#!/bin/bash
# Service identity, campaign status and the latest heartbeat.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.pmoneyonthaweb.decision-lab-discovery"
OUT="${1:-$ROOT/lab/runtime/discovery-continuous-24h}"
NODE="$(command -v node || true)"
TSX="$ROOT/node_modules/tsx/dist/cli.mjs"

echo "== launchd service =="
if launchctl print "gui/$UID/$LABEL" 2>/dev/null | grep -E '^[[:space:]]*(state|pid|path|runs|last exit code) '; then
  :
else
  echo "service $LABEL is not loaded"
fi

echo
echo "== runner =="
cat "$OUT/runner.json" 2>/dev/null || echo "no runner.json"
echo
echo "== heartbeat =="
cat "$OUT/heartbeat.json" 2>/dev/null || echo "no heartbeat.json"

echo
echo "== campaign status =="
"$NODE" "$TSX" "$ROOT/lab/research/discovery/cli.ts" status --out "$OUT" 2>&1 || true

echo
echo "== recent stderr =="
tail -n 20 "$OUT/logs/launchd.err.log" 2>/dev/null || true
