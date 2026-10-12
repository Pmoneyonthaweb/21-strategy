# windows-v3 – RUNBOOK (exact commands; run from the research worktree `C:\Users\rania\Desktop\game-research-v3`)

All long jobs are resumable: re-running the same command skips finished units / shards.

## 1. Dataset gen-v5 (round-3 labels, C as policy / tail / control variate, K 32)
```
npx tsx maze/scripts/gen.ts --config maze/config/gen-v5.json --workers 4 --units 0:700     # log: research/windows-v3/gen-v5-run.log
npx tsx maze/scripts/checkLeakage.ts --data maze/data/gen-v5                               # must report 0 overlaps
```

## 2. The three predeclared fits (PLAN §5) and their export into the app registry
```
npx tsx maze/scripts/train.ts --data maze/data/gen-v5 --name maze-lin-v3a --lambda 10 --beta 1 --alpha 0.1 --base maze-lin-v2a
npx tsx maze/scripts/train.ts --data maze/data/gen-v4,maze/data/gen-v5 --name maze-lin-v3b --lambda 10 --beta 1 --alpha 0.1 --base maze-lin-v2a
npx tsx maze/scripts/train.ts --data maze/data/gen-v5 --name maze-lin-v3c --lambda 30 --beta 1 --alpha 0 --base maze-lin-v2a
for m in maze-lin-v3a maze-lin-v3b maze-lin-v3c; do npx tsx maze/scripts/exportModel.ts --name $m; done
npx tsc --noEmit -p tsconfig.json
```

## 3. Development comparison on dev3-2000 (selection evidence only; PLAN §6)
```
npx tsx maze/scripts/confirmShards.ts --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a,optimal@m=maze-lin-v3a,optimal@m=maze-lin-v3b,optimal@m=maze-lin-v3c" --decks maze/decks/dev3-2000.json --games 2000 --shard 250 --threads 4 --out research/windows-v3/dev3
for v in v3a v3b v3c; do
  npx tsx research/windows-v3/scripts/guardrails.ts --result research/windows-v3/dev3/merged.json --decks maze/decks/dev3-2000.json --old optimal@m=maze-lin-v2a --new optimal@m=maze-lin-$v --out research/windows-v3/dev3/$v-vs-C
  npx tsx research/windows-v3/scripts/guardrails.ts --result research/windows-v3/dev3/merged.json --decks maze/decks/dev3-2000.json --old optimal@m=maze-lin-v1c --new optimal@m=maze-lin-$v --out research/windows-v3/dev3/$v-vs-B
done
npx tsx research/windows-v3/scripts/guardrails.ts --result research/windows-v3/dev3/merged.json --decks maze/decks/dev3-2000.json --old optimal@m=maze-lin-v1c --new optimal@m=maze-lin-v2a --out research/windows-v3/dev3/C-vs-B
```
Apply the selection rule of PLAN §6 → freeze (commit model file + hashes + identity line in REPORT.md) BEFORE step 4.

## 4. Final confirmation on final5-20000 (PLAN §7; results unread until all 80 shards exist)
```
# finalist D:
npx tsx maze/scripts/confirmShards.ts --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a,optimal@m=<D>" --decks maze/decks/final5-20000.json --games 20000 --shard 250 --threads 4 --out research/windows-v3/final5
# finalist C:
npx tsx maze/scripts/confirmShards.ts --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a" --decks maze/decks/final5-20000.json --games 20000 --shard 250 --threads 4 --out research/windows-v3/final5
```
Then, in the predeclared order (D vs B first; D vs C only after D vs B passes everything):
```
npx tsx research/windows-v3/scripts/guardrails.ts --result research/windows-v3/final5/merged.json --decks maze/decks/final5-20000.json --old optimal@m=maze-lin-v1c --new optimal@m=<finalist> --out research/windows-v3/final5/finalist-vs-B
npx tsx maze/scripts/compare.ts --result research/windows-v3/final5/merged.json --decks maze/decks/final5-20000.json --old optimal@m=maze-lin-v1c --new optimal@m=<finalist> --out research/windows-v3/final5/compare-finalist-vs-B
npx tsx maze/scripts/verifyReplays.ts --decks maze/decks/final5-20000.json --replays research/windows-v3/final5/replays --engines <all engines of the run> --out research/windows-v3/final5/verify-resim.csv
python maze/scripts/stats_independent.py research/windows-v3/final5/verify-resim.csv optimal@m=maze-lin-v1c optimal@m=<finalist> maze/decks/final5-20000.json
```

## 5. Practical use (PLAN §9; idle machine, finalist and B, alternating rounds)
```
for r in 1 2 3; do for m in <finalist-model> maze-lin-v1c; do node --import tsx maze/scripts/appPath.ts --model $m --decks maze/decks/dev-400.json --games 20 --out research/windows-v3/latency/appPath-$m-round$r.json; done; done
npx vitest run src/tests/blitzUndoReliability.test.ts && npm test && npm run build
```
