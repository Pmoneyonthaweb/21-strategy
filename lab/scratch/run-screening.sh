#!/bin/bash
set -u
cd "$(dirname "$0")/../.."
for c in hold-any-300 hold-reset-300 pure-mean-endgame deep-search-32k; do
  echo "=== SCREENING $c $(date -u +%FT%TZ) ==="
  npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-v1-screening.json --candidate "$c" --out lab/evidence/runs-v1 > "lab/evidence/runs-v1/screen-$c.log" 2>&1
  echo "=== DONE $c exit=$? $(date -u +%FT%TZ) ==="
done
echo "ALL SCREENING FINISHED"
