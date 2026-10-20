#!/bin/sh
# Final evaluation (BENCHMARK_METHOD.md §3). Resumable: a finished output file is never re-run.
set -u
P=/Users/alexirafael/21-strategy/product-audit
WT=/Users/alexirafael/21-strategy-lastgen-6c036de
cd /Users/alexirafael/21-strategy
hashes() { for f in src/engine/strategyEngineV2.ts src/engine/endgameSolver.ts src/engine/features.ts src/engine/valueModel.ts src/engine/simulator.ts src/engine/blitzPlanning.ts src/config/gameRules.ts src/config/blitzRules.ts src/config/blitzEngine.ts src/config/optimalEngine.ts src/strategies/generated/streak-full-v2.ts src/strategies/generated/maze-lin-v1c.ts scripts/engines.ts scripts/pairedBenchmark.ts; do shasum -a 256 "$f"; done; }
hashes > $P/results/final/engine-files-before.sha256
run() { name=$1; shift; out=$1; shift; if [ -s "$out" ]; then echo "skip $name"; return; fi; s=$(date +%s); "$@" > "$out.log" 2>&1; echo "$(date '+%H:%M:%S') $name exit $? after $(( $(date +%s) - s )) s"; }
run lastgen-optimal6@6c036de $P/results/final/bust-lastgen-6c036de.json sh -c "cd $WT && npx tsx scripts/pairedBenchmark.ts --engines optimal --decks $P/decks/bust-final-1000.json --games 1000 --threads 7 --out $P/results/final/bust-lastgen-6c036de.json"
run head-latest-experimental-optimal6 $P/results/final/bust-head.json npx tsx scripts/pairedBenchmark.ts --engines "optimal,optimal@m=maze-lin-v1c,optimal6" --decks $P/decks/bust-final-1000.json --games 1000 --threads 7 --replays $P/replays/final/bust --out $P/results/final/bust-head.json
run undo-latest $P/results/final/undo.json npx tsx product-audit/scripts/blitzRun.ts --decks $P/decks/undo-final-1000.json --arms none,base --threads 7 --replays $P/replays/final/undo --out $P/results/final/undo.json
hashes > $P/results/final/engine-files-after.sha256
cmp -s $P/results/final/engine-files-before.sha256 $P/results/final/engine-files-after.sha256 && echo "engine files unchanged during the run" || echo "WARNING: engine files changed during the run"
echo "FINAL DONE $(date '+%H:%M:%S')"
