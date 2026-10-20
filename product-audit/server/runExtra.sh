#!/bin/sh
# Extra load-test arms (brief §10 mixed workload across all three engines; §11 "Experimental with Latest fallback").
set -u
R=product-audit/server/results
log() { echo "$(date '+%H:%M:%S') $*"; }
for spec in "lt-mix3-interactive-w2|interactive|2|bust/optimal6:0.25,bust/optimal:0.25,bust/optimal@m=maze-lin-v1c:0.25,undo/blitz:0.25|" \
            "lt-mix3-burst-w2|burst|2|bust/optimal6:0.25,bust/optimal:0.25,bust/optimal@m=maze-lin-v1c:0.25,undo/blitz:0.25|" \
            "lt-expfallback-burst-w2|burst|2|bust/experimental-with-fallback:1|--fallback-ms 2000"; do
  name=$(echo "$spec" | cut -d'|' -f1); cad=$(echo "$spec" | cut -d'|' -f2); w=$(echo "$spec" | cut -d'|' -f3); mix=$(echo "$spec" | cut -d'|' -f4); extra=$(echo "$spec" | cut -d'|' -f5)
  if [ -s $R/$name.json ]; then log "skip $name"; continue; fi
  log "start $name"; s=$(date +%s)
  npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence $cad --workers $w --games-per-user 1 --mix "$mix" --timeout-ms 10000 --ref-concurrency 2 $extra --name $name > $R/$name.log 2>&1
  log "done $name exit $? after $(( $(date +%s) - s )) s"
done
log "EXTRA DONE"
