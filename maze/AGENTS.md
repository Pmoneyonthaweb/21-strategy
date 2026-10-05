# AGENTS.md – shared instructions for every agent (Claude Code, ChatGPT/Codex, …)

This directory is the **21-maze-engine** research project: offline numerical knowledge (exact, searched and
rollout action values) for the four-column 21 engine "Optimal" in the app repository around it
(`Pmoneyonthaweb/21-strategy`). It lives in `maze/` because the GitHub integration could not create a separate
repository (403); it is self-contained so it can be split out later (`git subtree split --prefix maze -b maze-only`).

## Read first
1. `HANDOFF.md` – current state, running jobs, exact next command. Always update it before you stop.
2. `docs/RULES.md` – the rules as implemented (never score from memory).
3. `docs/BASELINE.md` – the frozen Optimal-8 baseline. Never compare against anything else as "the old engine".
4. `docs/EXPERIMENTS.md` – what has been tried, with numbers.

## Non-negotiable rules
* **No hidden-card leakage.** A decision policy receives only the visible state, the revealed card and the remaining
  COUNTS. Rollout futures are drawn from counts with `seeds.rolloutSeed`; the source game's deck order is never used
  for a label. Hindsight (full-information) values are not labels.
* **Label honesty.** Keep `exact`, `rollout` (value of the documented continuation policy π_c) and `search` (estimate)
  apart in storage and training. An unfinished solve is never stored as exact.
* **Reserved decks.** `decks/final-1000.json` is for the final comparison only – never train, tune or look at results
  on it before a candidate is frozen; after the final run it is spent (a revised candidate needs fresh decks).
  `decks/dev-400.json` is for development.
* **Same restrictions.** Every compared engine uses `PRODUCTION_SAFETY` (no avoidable bust) and the same rules.
* **Do not change the app's engine code** (`src/engine/*`) for the maze project; add new code under `maze/`. A new engine
  is a new model / configuration selected explicitly; the default app engine stays Optimal-8 unless a predeclared final
  test says otherwise.
* **Resumable jobs.** Long jobs go through `scripts/gen.ts` (units + atomic shards + `.done.json`); never mix
  configurations in one dataset directory (the generator refuses).
* Keep generated data out of Git (`maze/data/`, `maze/rust/maze-core/target/`). Small artifacts (trained model JSON,
  reports, results) are committed with their hashes in `artifacts/MANIFEST.json`.
* Commit and push to the working branch after milestones; never force-push.

## Layout
```
maze/
  config/      seeds.json · rules-<version>.json (exported from the app) · gen-*.json (dataset configs)
  decks/       dev-400.json · final-1000.json (reserved, hashed)
  docs/        RULES.md · BASELINE.md · EXPERIMENTS.md · REPORT.md (final)
  rust/        maze-core: exact expectimax "maze" solver + CLI maze-solve (independent reference)
  src/         contract.ts (state contract + Rust client) · labels.ts · dataset.ts
  scripts/     gen.ts · train.ts · exportModel.ts · compare.ts · latency.ts · checkLeakage.ts · parityRust.ts · …
  tests/       maze.test.ts (npx vitest run --config maze/vitest.config.ts)
  artifacts/   models/<name>/{model.json,report.json} · MANIFEST.json
  results/     dev/ · final/ (benchmark JSON, per-deck CSV, comparison tables)
  data/        (git-ignored) datasets: <name>/unit-*.jsonl.gz + .done.json + config.json + progress.log
```
