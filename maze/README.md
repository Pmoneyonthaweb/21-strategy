# 21-maze-engine – offline numerical knowledge for the 21 engine

The "maze" is the branching graph of a game's possible futures: from a revealed card, every allowed placement and
Hold-then-placement; from each result, every rank that can come next weighted by its remaining count; and so on. This
project computes values in that maze offline – exactly where it is small, by search or by rollouts where it is not –
stores them as honest labelled datasets, trains the engine's leaf evaluator on them, and measures on paired decks
whether the existing engine ("Optimal-8", `docs/BASELINE.md`) plays better with that knowledge.

**Start here:** `AGENTS.md` (rules for any agent), `HANDOFF.md` (current state), `docs/RULES.md`, `docs/BASELINE.md`,
`docs/EXPERIMENTS.md`, `docs/WINDOWS.md` (desktop jobs), `docs/REPORT.md` (final comparison, when it exists).

## How it works
1. **Rules and state contract.** Rules come from the app (`config/rules-<version>.json`, exported from `GAME_RULES`);
   positions travel as `maze-state/1` (`src/contract.ts`, `rust/maze-core/src/state.rs`). At a decision node the
   revealed card is already removed from the remaining counts.
2. **Exact maze (small endings).** The app's `EndgameSolver` (safe-only, plain expected score) and an independent Rust
   implementation (`rust/maze-core`) that agrees with it exactly; values are stored only when the whole sub-maze was solved.
3. **Counterfactual labels (the middle game).** For a sampled decision, EVERY allowed action is evaluated on the SAME
   sampled futures (common random numbers) drawn from the visible counts, continued by a documented policy π_c (the
   engine's own search at a small budget). That is the value of π_c, not an optimal value – labelled as such.
4. **Training.** The app's own model class (piecewise-linear, 103 features × 6 phases) is fitted to the future values of
   post-decision positions, with a within-decision difference term and a prior toward the production weights.
5. **Import.** The model is exported to the app (`scripts/exportModel.ts`) and selected explicitly: benchmark engine
   `optimal@m=<model>`; in the app as the experimental engine version. The production engine stays the default.
6. **Evaluation.** Development decks for every choice; the reserved 1,000 final decks once, for one frozen candidate,
   with predeclared acceptance criteria (`docs/REPORT.md`).

## Quick commands
```
npm ci
npx vitest run --config maze/vitest.config.ts
npx tsx maze/scripts/gen.ts --config maze/config/gen-v2.json --workers 3
npx tsx maze/scripts/train.ts --data maze/data/gen-v2 --name maze-lin-v1
npx tsx maze/scripts/exportModel.ts --name maze-lin-v1
npx tsx maze/scripts/latency.ts --model maze-lin-v1
```

## Result so far (details: `docs/REPORT.md`, `docs/EXPERIMENTS.md`)
* Frozen candidate `maze-lin-v1c` (prior-regularised refit of the production model on 8,711 maze-labelled decisions).
* Final 1,000 reserved decks, paired: **+49.8 points, 95 % [−23.9, +118.7] → inconclusive**; 0 avoidable busts, same
  live latency (p95 +0.3 ms), Perfect 80.9 % vs 78.5 %. Optimal-8 stays the default; the maze engine is opt-in.
* Exact lookup tables: 0 hits on unseen decks (E9) – not used.
* Next: the predeclared 5,000-deck confirmation (`docs/REPORT.md` Part 3), resumable on any machine.

## v2 (2026-10-06)
* v1 independently verified: B − A +58.8 on final2 (UI-engine re-simulation, Python statistics) and +53.2 [+22, +85] on
  the fresh final4 decks.
* New candidate C (`maze-lin-v2a`, round-2 refit on luck-corrected labels): C − B +24.0 [−1.8, +50.2] on 5,000 fresh
  decks – not confirmed; C − A +77.2 [+43, +113]. B stays the best reported model. Details: `docs/REPORT.md` Parts 5 – 7,
  `docs/EXPERIMENTS.md` V2-E1 … E11, `docs/VERIFICATION.md`, `docs/IDENTITIES.md`.
