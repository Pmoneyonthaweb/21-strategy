# HANDOFF – 21-maze-engine

**Repository:** `Pmoneyonthaweb/21-strategy`, directory `maze/` (a separate `21-maze-engine` repo could not be created
from the cloud session: GitHub integration 403). **Branch:** `claude/affectionate-lovelace-nph8by`.
**Machine so far:** the Claude Code cloud container (Xeon 2.1 GHz × 4, 15.7 GiB) – nothing has run on the desktop yet.

## Status (2026-10-05 18:30 UTC)
* Baseline frozen (`docs/BASELINE.md`), rules verified (`docs/RULES.md`), Rust exact core with parity |Δ| = 0.
* Datasets (git-ignored, cloud only, resumable): `gen-v2` (56 units) + `gen-v3` (400 units) = 8,711 samples, 1,365
  source games, 0 leakage.
* Candidates `maze-lin-v1a…d` (E10); dev ablation on 800 decks (E11) → **maze-lin-v1c frozen** and wired into the app as
  the experimental "Maze knowledge engine" (`src/config/mazeEngine.ts`). Optimal-8 is still the DEFAULT.
* **FINAL (1,000 reserved decks): +49.8, 95 % [−23.9, +118.7] → INCONCLUSIVE** (`docs/REPORT.md` Part 2). Latency,
  tail and correctness criteria pass; the improvement criterion does not.
* **CONFIRMATION (5,000 fresh decks): +58.8, 95 % [+28.1, +91.0] → all criteria pass** (`docs/REPORT.md` Part 4).
* No jobs running.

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
Owner decision: make the maze engine the app default. The change (not yet made): `src/config/presets.ts`
`DEFAULT_PRESET = 'triumph-maze'`; in `src/components/MenuSheet.tsx` let the Triumph game button select the default
Triumph preset and reword the toggle (no longer "experimental"); update `src/tests/blitzApp.test.ts` (parsePresetId
fallback). Users with a saved "triumph" preset keep it until they flip the toggle. Then `npm test`.
