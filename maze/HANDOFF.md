# HANDOFF – 21-maze-engine

**Repository:** `Pmoneyonthaweb/21-strategy`, directory `maze/` (a separate `21-maze-engine` repo could not be created
from the cloud session: GitHub integration 403). **Branch:** `claude/affectionate-lovelace-nph8by`.
**Machine so far:** the Claude Code cloud container (Xeon 2.1 GHz × 4, 15.7 GiB) – nothing has run on the desktop yet.

## Status (2026-10-05, milestone M1 committed)
* Baseline frozen and documented (`docs/BASELINE.md`), rules verified from source (`docs/RULES.md`).
* Dev (400) and final (1,000) deck sets reserved and hashed (`decks/`), seeds in `config/seeds.json`.
* Rust exact maze core + independent brute-force tests + exact parity with the app's solver (E1).
* Resumable dataset generator with exact / CRN-rollout / search labels; profiling done (E2); a reproducibility bug in
  rollout labels found and fixed (E3).
* RUNNING: dataset `gen-v2` (300 units ≈ 900 source games, ≈ 3.5 h at 3 workers) – log `maze/data/logs/gen-v2.out`,
  progress `maze/data/gen-v2/progress.log`, shards `maze/data/gen-v2/unit-*.jsonl.gz` (git-ignored, cloud only).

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
Train the first candidate on `gen-v2` once ≥ 100 units are done, select λ/β on the validation split, export it and run
the dev ablation (`optimal` vs `optimal@m=<model>` on `decks/dev-400.json`).
