# The frozen baseline: Optimal-8 (Triumph)

Recorded 2026-10-05 before any maze model existed. Every comparison in this project is against exactly this engine.

| item | value |
|---|---|
| Repository | `Pmoneyonthaweb/21-strategy` |
| Baseline commit | `98228fa` on branch `claude/affectionate-lovelace-nph8by` (the Triumph engine there is bit-for-bit identical to `main` = `991da58` "Ship optimal-8": verified by the paired benchmark `optimal,optimal7,optimal6` on 40 decks during the Blitz work – identical records) |
| Engine id / label | `optimal-8` · benchmark engine name `optimal` (`scripts/engines.ts`) |
| Rules | `GAME_RULES`, rules version `r130489e2` (see docs/RULES.md) |
| Value model | `streak-full-v2` v1 · piecewise linear, 103 features × 6 phases · file `src/strategies/generated/streak-full-v2.ts` sha256 `59ddfa02d401aea46806f486c577179a0ed883e4267a7a8dca144b9be4ffca1d` · weights sha256 `6cad7fd1021ad54d67942e4a42fdde11ba134dca6ab1c529bd241d1c4ecb9c88` · trained 2026-09-20 on V1-heuristic rollouts (5,000 TRAIN games, 62,058 states, 40 rollouts/state) |
| Search code | `src/engine/strategyEngineV2.ts` sha256 `bebc582d…a32` · `endgameSolver.ts` `51fb573e…c17` · `features.ts` `fce27017…200` |
| Action restriction | `PRODUCTION_SAFETY = SAFE_EVERYWHERE`: no avoidable bust at the root, inside the search tree and in the exact endgame solver; near-ties (25 points) broken toward keeping a Hold, then toward the board with more safe landings |
| Endgame | exact solver for the last 12 cards (`OPTIMAL_ENDGAME_CARDS`), objective E[final] + 1,500 × P(final ≥ 9,000) (`PRODUCTION_ENDGAME_TARGET`) |

## What Optimal-8 actually implements (inspected, not assumed)

* **Look-ahead search** (`SearchV2`): iterative-deepening expectimax over every rank weighted by its remaining count,
  depth caps by cards left (≤ 10: to the end · ≤ 16: 5 plies · ≤ 24: 4 · else 3), 2 scoring extensions, a 2¹⁷-entry
  transposition table with relative (future-points) values, root pruning to the best 4 moves within 300 points,
  root confidence (easy stop > 300 lead; close decisions ≤ 100 get 2× budget), dominated Holds pruned.
* **Learned estimate** at the leaves: `streak-full-v2` (above).
* **Exact small endings**: `EndgameSolver` (probability-weighted expectimax with exact future-equivalence column
  classes and a memo), safe-only, for the last 12 cards, budgeted; when a solve does not finish, the search decides.
* **Background pre-search** (app only): the next decision is searched in a worker while the player places the card.

## Settings used for benchmarks (`OPTIMAL_SIM_SEARCH`, deterministic node budgets)

```
depthSchedule [[10,99],[16,5],[24,4],[52,3]] · endgameExactMaxCards 10 · innerHolds FORCED_ONLY · tt 2^17 ·
rootPruneKeep 4 · rootPruneMargin 300 · nodeBudget 8000 · scoringExtensions 2 · innerHoldsMaxPly 1 ·
tacticalBudgetFactor 1.75 · relativeValues · pruneDominatedStays · confidence {easyGap 300, closeGap 100, closeBoost 2} ·
endgame {maxCards 12, maxExpanded 40000, ponderExpanded 2000000} · safetyFilter · innerSafeMoves · safetyTieBreak ·
tieEpsilon 25 · endgameTarget {score 9000, bonus 1500}
```

The app's live path uses `OPTIMAL_LIVE_SEARCH`: the same, but a 28 ms time budget (49 ms in tactical positions)
instead of a node budget, and the background worker search.

## Commands

```
npm ci
npx vitest run                                   # app test suite
npx tsx scripts/pairedBenchmark.ts --engines optimal --decks maze/decks/dev-400.json --games 400 --threads 3 --out <file>
```

## Cost on this machine (cloud container, Intel Xeon 2.10 GHz × 4, 15.7 GiB, Linux, Node 22.22.2)

Measured by `maze/scripts/probeCosts.ts` (6 games): **5.0 s per game** single-threaded in the simulator (most of it
the budgeted endgame solves). App-facing latency is measured by `maze/scripts/latency.ts` (results in docs/EXPERIMENTS.md).

## Earlier evidence that frames this project (README of the app, phase 5)

Refitting this model on the engine's own game returns (`optimal-lin-v1`, linear, 416,872 positions) cut hold-out RMSE
20–45 % and **lost 89.9 points/game** (95 % CI −149.6 … −30.3) on 2,000 paired decks; a small MLP lost 107. The
diagnosis there: observational returns cannot separate the value of a life or a Hold from the bad positions in which
they get spent, so the refit made lives and Holds look cheap. A 4× larger background search added only +8 (noise).
Exact late-game targets (27,000 states) changed nothing (−15). This project's labels are designed around that finding.
