#!/bin/sh
# Server measurements (BENCHMARK_METHOD.md §10), one command at a time on an otherwise idle machine. Resumable: a
# finished output file is skipped. Run from the repository root:  sh product-audit/server/runAll.sh
set -u
R=product-audit/server/results
mkdir -p $R
log() { echo "$(date '+%H:%M:%S') $*"; }
run() { out=$1; shift; if [ -s "$out" ]; then log "skip $out"; return; fi; log "start $out"; s=$(date +%s); "$@" > "$out.log" 2>&1; log "done $out exit $? after $(( $(date +%s) - s )) s"; }
{ echo "machine: $(sysctl -n machdep.cpu.brand_string) $(sysctl -n hw.ncpu) cores ($(sysctl -n hw.perflevel0.physicalcpu) performance + $(sysctl -n hw.perflevel1.physicalcpu) efficiency), $(( $(sysctl -n hw.memsize) / 1073741824 )) GB"; sw_vers | tr '\n' ' '; echo; node -v; pmset -g batt | head -1; uptime; } > $R/machine.txt

run $R/profile-bust-latest.json       npx tsx product-audit/server/profile.ts --mode bust --engine optimal                  --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/profile-bust-latest.json
run $R/profile-bust-experimental.json npx tsx product-audit/server/profile.ts --mode bust --engine 'optimal@m=maze-lin-v1c' --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/profile-bust-experimental.json
run $R/profile-bust-lastgen.json      npx tsx product-audit/server/profile.ts --mode bust --engine optimal6                 --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/profile-bust-lastgen.json
run $R/profile-undo-latest.json       npx tsx product-audit/server/profile.ts --mode undo --engine blitz                    --games 25 --decks product-audit/decks/undo-smoke-25.json --out $R/profile-undo-latest.json
run $R/footprint.json                 npx tsx product-audit/server/footprint.ts --games 1 --out $R/footprint.json

for w in 2 7; do for c in interactive burst; do
  name=lt-$c-w$w
  if [ -s $R/$name.json ]; then log "skip $name"; continue; fi
  log "start $name"; s=$(date +%s)
  npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence $c --workers $w --games-per-user 1 \
      --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 \
      --timeout-ms 10000 --ref-concurrency 2 --name $name > $R/$name.log 2>&1
  log "done $name exit $? after $(( $(date +%s) - s )) s"
done; done
log "SERVER DONE"
