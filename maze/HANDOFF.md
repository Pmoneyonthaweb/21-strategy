# HANDOFF – 21-maze-engine

**Repository:** `Pmoneyonthaweb/21-strategy`, directory `maze/` (a separate `21-maze-engine` repo could not be created
from the cloud session: GitHub integration 403). **Branch:** `claude/affectionate-lovelace-nph8by`.
**Machine so far:** the Claude Code cloud container (Xeon 2.1 GHz × 4, 15.7 GiB) – nothing has run on the desktop yet.

## Status (2026-10-05 15:40 UTC)
* Baseline frozen and documented (`docs/BASELINE.md`), rules verified from source (`docs/RULES.md`).
* Reserved deck sets: dev (400), dev2 (400), final (1,000) – hashed (`decks/`), seeds in `config/seeds.json`.
  The final set has NOT been played by any candidate.
* Rust exact maze core + brute-force tests + exact parity with the app's solver (E1).
* Datasets (git-ignored, cloud only, resumable): `gen-v2` (56 units, full CRN rollouts, stopped on purpose – E6) and
  `gen-v3` (400 units, truncated h = 6 labels on close decisions – E7).
* Pilot model `maze-pilot-v0` exported and selectable in the app (Menu → "Maze knowledge engine (experimental)");
  dev-400 result inconclusive (E8). Lookup tables ruled out (E9).
* RUNNING (cloud): `gen.ts --config maze/config/gen-v3.json --workers 3` (log `maze/data/logs/gen-v3.out`) and the dev2
  baseline `pairedBenchmark --engines optimal --decks maze/decks/dev2-400.json --threads 1`
  (→ `maze/results/dev/optimal-dev2-400-t1.json`, log `maze/data/logs/dev2-optimal.out`).

## Commands
```
npx vitest run --config maze/vitest.config.ts                  # maze tests
(cd maze/rust/maze-core && cargo test --release)               # Rust core tests
npx tsx maze/scripts/parityRust.ts --positions 150             # Rust vs app solver
npx tsx maze/scripts/gen.ts --config maze/config/gen-v2.json --workers 3     # start OR RESUME the dataset
npx tsx maze/scripts/checkLeakage.ts --data maze/data/gen-v2
npx tsx maze/scripts/train.ts --data maze/data/gen-v2 --name <model> --lambda 1 --beta 1 --alpha 0.2
```
Stop a running generator safely: kill its process (pid in the START line of `progress.log`); finished units are kept,
a half-written unit is discarded (atomic rename), and re-running the same command resumes.

## Next task
When gen-v3 is complete: train λ ∈ {3, 10, 30}, β = 1, α ∈ {0, 0.1} on `gen-v2,gen-v3`, pick by the validation PAIRED
gain, export it, switch `src/config/mazeEngine.ts` to it, run dev-400 and dev2-400 single-threaded and compare with the
baseline files; then freeze and run the final 1,000 (commands in `docs/REPORT.md` Part 1).
