#!/bin/sh
# v2 fresh evaluation (REPORT Part 5): final3-1000 (preliminary) then final4-5000 (primary), all three engines.
# Resumable: re-running skips finished 250-deck shards.
set -e
E="optimal,optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a"
npx tsx maze/scripts/confirmShards.ts --engines "$E" --decks maze/decks/final3-1000.json --games 1000 --shard 250 --threads 4 --out maze/results/final3
npx tsx maze/scripts/confirmShards.ts --engines "$E" --decks maze/decks/final4-5000.json --games 5000 --shard 250 --threads 4 --out maze/results/final4
