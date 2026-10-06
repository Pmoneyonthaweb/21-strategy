# HANDOFF – 21-maze-engine

**Repository:** `Pmoneyonthaweb/21-strategy`, directory `maze/` (a separate `21-maze-engine` repo could not be created
from the cloud session: GitHub integration 403). **Branch:** `claude/affectionate-lovelace-nph8by`.
**Machine:** everything so far ran in the Claude Code cloud container (Xeon 2.1 GHz × 4, 15.7 GiB, Linux, Node 22).
Nothing has run on the Windows desktop; no timing here is a desktop timing.

## Identities (docs/IDENTITIES.md)
* **A** Optimal-8 – `optimal` – the app's DEFAULT engine (unchanged, and not to be changed by research tasks).
* **B** maze-lin-v1c – `optimal@m=maze-lin-v1c` – the current best model; selectable in the app as "Maze knowledge
  engine" (`src/config/mazeEngine.ts`). B − A: +58.8 [+28.1, +91.0] on 5,000 decks, independently verified
  (docs/VERIFICATION.md).
* **C** maze-lin-v2a – `optimal@m=maze-lin-v2a` – frozen 2026-10-06 (commit 1f38ea7) for the v2 evaluation; benchmark
  engine only (not in the app menu).

## Status (2026-10-06 07:35 UTC)
* v1 results verified independently (UI-engine re-simulation + Python statistics); all earlier deck sets are consumed
  development evidence.
* v2 findings (docs/EXPERIMENTS.md V2-E1 … E10): more search is not the bottleneck; label PRECISION was; a luck control
  variate cut label variance 2.2× (full) / 7.6× (truncated) without bias; round-2 dataset gen-v4 (11,170 decisions, label
  SE 45); B's deep search is significantly wrong in only ≈ 3 % of close decisions (small remaining headroom).
  Representation alone (113 features): nothing. C on dev-800 +71 [+7, +137] → on 5,000 consumed decks **+10.8 [−16.7, +37.7]**.
* PREDECLARED v2 evaluation: `docs/REPORT.md` Part 5 (committed before any fresh game). Expected verdict C vs B:
  inconclusive (≈ 10 % power at +11).
* final3-1000 DONE (REPORT Part 6, preliminary): C − B +9.8 [−48, +69], C − A +22.9, B − A +13.2 – all inconclusive.
* **RUNNING (cloud): `sh maze/scripts/runV2Final.sh`** – now final4-5000 (A, B, C), 250-deck shards, 4 threads; log `maze/data/logs/v2final.out`; shards in `maze/results/final3/shards`, `maze/results/final4/shards`.

## Cloud lesson (2026-10-06)
The container was reclaimed three times while long jobs ran and no harness-tracked task was active (only scheduled
check-ins). Jobs survived whenever a background Bash task of the session was running. Keep a background wait/commit loop
(≤ 2 h, re-armed) alive for the whole of any long cloud job, and commit finished shards as they appear.

## Resume after an interruption (any machine)
```
git pull origin claude/affectionate-lovelace-nph8by
npm ci
sh maze/scripts/runV2Final.sh            # skips finished shards (committed ones too), re-runs an interrupted shard
```
Windows: see docs/WINDOWS.md §10. Shards may come from different machines / thread counts: both engines of a deck
always run in the same invocation, so every deck stays paired.

## After the runs finish (the next concrete task)
```
for S in final3:final3-1000 final4:final4-5000; do D=${S%%:*}; F=${S##*:}
  for P in "optimal@m=maze-lin-v1c C-vs-B" "optimal C-vs-A"; do set -- $P
    npx tsx maze/scripts/compare.ts --result maze/results/$D/merged.json --decks maze/decks/$F.json --old $1 --new optimal@m=maze-lin-v2a --out maze/results/$D/$2; done
  npx tsx maze/scripts/compare.ts --result maze/results/$D/merged.json --decks maze/decks/$F.json --old optimal --new optimal@m=maze-lin-v1c --out maze/results/$D/B-vs-A
  npx tsx maze/scripts/verifyReplays.ts --decks maze/decks/$F.json --replays maze/results/$D/replays --engines optimal,optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a --out maze/results/$D/verify-resim.csv
done
python3 maze/scripts/stats_independent.py maze/results/final4/verify-resim.csv optimal@m=maze-lin-v1c optimal@m=maze-lin-v2a maze/decks/final4-5000.json
```
Then: latency criterion (three alternating `latency.ts` runs of B and C on an idle CPU, median), app tests, and
REPORT Part 6 against Part 5's criteria. Do NOT change the app default. If C passes everything, PROPOSE (in the report)
making C the selectable maze engine; if not, B stays.

## Commands
```
npx vitest run --config maze/vitest.config.ts                  # maze tests (11)
(cd maze/rust/maze-core && cargo test --release)               # Rust core tests (6)
npx tsx maze/scripts/parityRust.ts --positions 150             # Rust vs app solver
npx tsx maze/scripts/gen.ts --config maze/config/gen-v4.json --workers 3     # (re)build / resume a dataset
npx tsx maze/scripts/checkLeakage.ts --data maze/data/gen-v2,maze/data/gen-v3,maze/data/gen-v4
npx tsx maze/scripts/train.ts --data maze/data/gen-v4 --name <model> --lambda 10 --beta 1 --alpha 0.1 --base maze-lin-v1c
npx tsx maze/scripts/exportModel.ts --name <model>
npx tsx maze/scripts/appPath.ts --model <model> --games 20     # app path: session, undo, reset, replay, fallback, latency
npx tsx maze/scripts/latency.ts --model <model> --decks maze/decks/dev-400.json --games 30
npx tsx maze/scripts/probeCV.ts --data maze/data/gen-v3 --n 24 --K 32 [--H 6]                 # label-noise probe
npx tsx maze/scripts/decisionStudy.ts --sets … --old … --new … --perStratum 30 --cv 1 --part i/n   # decision study
```
Stop any job by its PID (never `pkill -f`, which can match the shell running it). Datasets (`maze/data/gen-v*`,
manifest `maze/data/MANIFEST.json`), results and models are committed in git – nothing exists only in the container.
