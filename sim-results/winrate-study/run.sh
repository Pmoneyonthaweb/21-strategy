#!/bin/sh
# Win-rate study runner (see PLAN.md). One pairedBenchmark run per engine, so an interruption loses at most one engine;
# a finished file is never re-run (re-running this script resumes).
cd "$(dirname "$0")/../.."
run() { # $1 engine  $2 start  $3 games  $4 out
  if [ -s "$4" ]; then echo "skip $1 ($4 exists)"; return; fi
  s=$(date +%s)
  npx tsx scripts/pairedBenchmark.ts --engines "$1" --set validation --start "$2" --games "$3" --threads 7 --out "$4.tmp" > "$4.log" 2>&1 && mv "$4.tmp" "$4"
  echo "$(date '+%H:%M:%S') $1 [$2+$3]: exit $? after $(( $(date +%s) - s )) s"
}
A=sim-results/winrate-study/stageA
run optimal 610000 2000 $A/optimal.json
for e in random greedy fast-new classic-new; do run $e 610000 2000 $A/$e.json; done
run p4 610000 2000 $A/p4.json
for n in 3 5 10 1 2 20; do run "slip$n:p4" 610000 2000 $A/slip$n-p4.json; done
run optimal7 610000 2000 $A/optimal7.json
run optimal6 610000 2000 $A/optimal6.json
run p4safe 610000 2000 $A/p4safe.json
run p3 610000 2000 $A/p3.json
B=sim-results/winrate-study/stageB
for k in 0 1 2 3; do st=$((612000 + k * 2000)); run optimal $st 2000 $B/optimal-$st.json; done
echo "ALL DONE $(date '+%H:%M:%S')"
