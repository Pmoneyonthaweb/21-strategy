#!/bin/sh
# windows-v3 – FINAL confirmation driver for the Mac (PLAN §7, RUNBOOK §4). Resumable: finished shards are skipped.
#   sh research/windows-v3/scripts/mac-final5.sh "<engines>"          (run from the research worktree)
# Runs confirmShards.ts on final5-20000 (250-deck shards, 4 threads) and, beside it, a commit loop that commits every
# finished shard (its result file + replays) as it appears – nothing is read or compared here. The loop stops when the
# benchmark exits; the final merged.json is committed by the operator after all 80 shards exist.
set -u
ENGINES="$1"
OUT=research/windows-v3/final5
LOG=research/windows-v3/logs/final5-mac.log
mkdir -p "$OUT" research/windows-v3/logs
echo "$(date -u +%FT%TZ) final5 driver start · engines $ENGINES · commit $(git rev-parse --short HEAD)" >> "$LOG"

npx tsx maze/scripts/confirmShards.ts --engines "$ENGINES" --decks maze/decks/final5-20000.json --games 20000 --shard 250 --threads 4 --out "$OUT" >> "$LOG" 2>&1 &
BENCH=$!
echo "$BENCH" > research/windows-v3/logs/final5-bench.pid

commit_shards() {
  # a shard's replays are written before its result file, so a result file present means the shard is complete
  git add "$OUT/shards" "$OUT/replays"
  if ! git diff --cached --quiet; then
    N=$(ls "$OUT/shards" 2>/dev/null | wc -l | tr -d ' ')
    git commit -q -m "windows-v3: final5 shards committed as they finish on the Mac ($N of 80 shard files; results unread)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" && echo "$(date -u +%FT%TZ) committed ($N shard files)" >> "$LOG"
  fi
}

while kill -0 "$BENCH" 2>/dev/null; do
  sleep 600
  commit_shards
done
wait "$BENCH"; RC=$?
commit_shards
echo "$(date -u +%FT%TZ) benchmark exited with $RC" >> "$LOG"
exit $RC
