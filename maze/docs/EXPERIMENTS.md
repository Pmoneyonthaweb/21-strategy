# EXPERIMENTS – chronological log (numbers as measured; machine named in each entry)

Machine "cloud": Claude Code web container – Intel Xeon @ 2.10 GHz × 4 cores, 15.7 GiB RAM, Linux 6.18, Node 22.22.2,
rustc 1.94.1. **Not the user's desktop.** No result here was produced on the desktop.

## E0 – cost probe (cloud, 2026-10-05) · `maze/scripts/probeCosts.ts`
| item | measured |
|---|---|
| Optimal-8 (`OPTIMAL_SIM_SEARCH`), single thread | 4.96 s/game (6 games) |
| continuation policy, search 2,000 nodes, exact ≤ 10 (40k states) | 0.35 s/game (12 games) |
| continuation policy, search 800 nodes, exact ≤ 9 (20k states) | 0.17 s/game (12 games) |
| exact chance-node value (TS EndgameSolver, cold), 10 cards left | median 1.5 s, max 15.8 s (6 positions) |
| … 11 cards | median 2.2 s; 1 of 6 not solved in 20 s |
| … 12 cards | median 9.5 s; some not solved in 20 s |
| … 13 – 15 cards | none of 18 solved in 20 s |

Consequence: exact "maze" values are practical offline at ≤ 10–11 cards only – the region where Optimal-8 is already
exact live. Exact labels therefore cannot carry new knowledge into the middle game; counterfactual rollout labels must.

## E1 – Rust core vs the app's exact solver (cloud) · `maze/scripts/parityRust.ts --positions 150 --maxCards 8`
150 reachable positions (≤ 8 cards, from engine games), 993 action values + 150 chance values: **worst |Δ| = 0**.
Rust brute-force reference (`cargo test --release`): 240 random tiny positions (safe-only and unrestricted), all equal.
Speed: Rust (plain canonical memo) 3.1 s vs TypeScript (future-equivalence column classes) 1.4 s for the same set →
exact labels use the TypeScript solver; Rust is the independent verifier and the contract reference.

## E2 – profiling dataset (cloud) · `maze/config/gen-profile.json`
3 units × 3 games, 3 workers: 68 samples in 110 s wall (≈ 2,200 samples/hour). Per sample ≈ 3.2 s of one core, almost
all in rollouts (12 CRN futures × each allowed action); deep-search labels ≈ 0.05 s; exact labels (≤ 9 cards) cheap.

## E3 – BUG found by the test suite: rollout labels were not reproducible (fixed)
`maze/tests/maze.test.ts` ("HIDDEN CARDS …") re-ran the same rollout with the same seed and got different returns.
Cause: the continuation policy used the process-wide shared exact-endgame solver whose memo persists between calls
with a work budget, so a solve that failed on one trajectory could succeed on a later one, and the result depended on
the order in which actions were evaluated (a small bias in CRN action comparisons; no card information leaked – the memo
holds values of visible states only). Fix: π_c gets a PRIVATE solver and its memo is cleared before every trajectory
(`makeContPolicy`, `clearMemo`). The first full dataset `gen-v1` (9 units, started before the fix) was stopped and is not
used; `gen-v2` is the same configuration with the fix.

## E4 – baseline on the dev decks (cloud, 1 thread) · `maze/results/dev/optimal-dev400-t1.json`
Optimal-8 on `decks/dev-400.json`: **mean 8,745 ± 130**, median 9,000, Perfect 75.3 %, 0.33 busts/game (all forced),
1,499 s. Every dev candidate is run single-threaded and paired with this file (`compare.ts --resultOld/--resultNew`).

## E5 – first fits on 45 units of gen-v2 (≈ 1,000 train / 109 val decisions)
Validation metrics (val = source games with game % 10 = 7, never seen by the fit):
* The production model is biased LOW against π_c values by ≈ 605 points; every fit removes the bias (RMSE 747 → ≈ 420).
* "Regret against the noisy label argmax" turned out to be dominated by label noise (deep search agrees with the
  rollout-best move only 58 %, though it is significantly worse by the rollout label in 1.3 % of decisions). Replaced by
  an UNBIASED paired metric: the label value of the move each model chooses at one ply, new − base.
* Paired one-ply gain on validation (95 %): λ1 β1 α0.2 −18 ± 28 · λ1 β1 α0 −9 ± 25 · λ10 β1 α0 −9 ± 23 ·
  λ100 β1 α0 −10 ± 23 · λ1 β3 α0.2 −8 ± 24; in-sample +6 … +16. **No evidence of improvement at this data size**
  (and over-fitting). The most conservative fit (λ10 β1 α0) is exported as the PILOT `maze-pilot-v0` to see how a refit
  behaves inside the search on the dev decks.

## E6 – label noise: common random numbers barely help full rollouts (cloud)
`gen-v2` (56 units = 1,300 samples, stopped there – resumable): median standard error of one action's value 279 points,
median PAIRED standard error of the top-2 difference **302** (no reduction: after different first moves the continuation
games diverge and their luck decorrelates); median top-2 gap 212; top-2 separated at 2 SE in only **13 %** of decisions.
Resolving a 50-point difference would need ~1,700 rollouts per action. This is the per-decision noise level any
Monte-Carlo-return learner in this game faces.

## E7 – truncated rollouts (`maze/scripts/probeTruncated.ts`, 40 decisions with ≥ 14 cards left, K = 12)
π_c plays 6 cards, then the production model's estimate of the reached position is added: paired SE of the top-2 difference
median **157** vs **327** for full rollouts on the same decisions and futures (≈ 4× less variance) at about a quarter of
the cost. Bias: wherever the production model is wrong 6 cards later (an n-step bootstrapped target, label kind `trunc`,
kept apart from full rollouts). → iteration 2 dataset `gen-v3`: truncated labels (K = 24, h = 6) on CLOSE decisions only
(deep-search values of the top two moves within 100 points), own source games (offset 100,000).

## E8 – PILOT in play: `optimal@m=maze-pilot-v0` on dev-400 (1 thread, paired with E4) · `maze/results/dev/maze-pilot-v0.md`
Mean 8,680 vs 8,745: **−65, 95 % bootstrap [−205, +80]** – inconclusive, leaning worse; median −25; higher on 175, tied 25,
lower on 200 decks. Perfect 78.3 % vs 75.3 %, games below 6,000: 5 vs 14, games ≥ 9,000: 47.5 % vs 51.0 % – the refit plays
more conservatively (the phase-5 failure ran the other way: lives looked cheap). Not adopted.
Measurement limit learned here: the per-deck paired difference has SD ≈ 1,450, so 400 dev decks give a standard error of
≈ 72 points – only effects beyond ≈ ±140 are visible. A second development set `decks/dev2-400.json` (seed 7,100,001) was
reserved so finalists can be judged on 800 decks; the existing dev and final files are byte-identical (checked).

## E9 – ablation "solved-position lookups" (cloud) · `maze/scripts/lookupHitRate.ts --data gen-v2,gen-v3 --games 100`
Database = every decision in the datasets that carries an EXACT label (≤ 9 cards left): 268 distinct keys from 268
samples (no key repeated even within the training games). Played 100 dev decks with π_c and looked up every decision with
≤ 12 cards left: **0 hits of 1,188** at every depth. The positions near the end of a deck are too many (column contents ×
remaining counts × Holds × busts × streak) for a sampled table to be hit, and Optimal-8 already solves ≤ 12 cards
exactly live. → No lookup table in the candidate engine; offline exact knowledge enters only through the leaf model.

## E10 – dev2 baseline and the v1 fits on the full data (cloud)
* Optimal-8 on `decks/dev2-400.json` (1 thread): **mean 8,728**, median 8,900, Perfect 76.0 %, 1,664 s ·
  `maze/results/dev/optimal-dev2-400-t1.json`.
* Data: `gen-v2` (56 units) + `gen-v3` (400 units, 92 min at 3 workers): 8,711 samples from 1,365 source games;
  leakage check 0 overlaps with the 1,800 reserved decks. Train 7,832 (rollout 1,130 · exact 678 · trunc 5,950),
  val 879.
* Validation PAIRED one-ply gain (teacher value of the new model's choice − of the production model's choice, 95 %):

| fit | λ | β | α | val gain | choices differ | trunc | holdMove | end stage | val RMSE / bias |
|---|---|---|---|---|---|---|---|---|---|
| maze-lin-v1a | 3 | 1 | 0.1 | **+2.6 ± 5.0** | 178 / 879 | +3.4 ± 4.8 | +6.7 ± 10.0 | −2.3 ± 18.9 | 321 / −53 |
| maze-lin-v1b | 10 | 1 | 0 | +0.7 ± 4.6 | 151 | +2.2 ± 4.7 | +3.9 ± 9.6 | −9.1 ± 15.0 | 417 / −255 |
| maze-lin-v1c | 30 | 1 | 0 | +0.6 ± 4.5 | 120 | +2.3 ± 4.5 | +3.5 ± 9.4 | −7.0 ± 12.3 | 412 / −248 |
| maze-lin-v1d | 10 | 1 | 0.1 | +0.9 ± 4.6 | 151 | +2.4 ± 4.7 | +4.6 ± 9.6 | −9.4 ± 15.0 | 325 / −56 |
| production streak-full-v2 | – | – | – | 0 | – | – | – | – | 383 / −190 |

  Selection rule (fixed before fitting): highest validation paired gain → **maze-lin-v1a**. None is significant at
  one ply. The end-stage numbers barely matter in play: ≤ 12 cards the live engine solves exactly and does not use the
  leaf model. v1c (most conservative) is carried along as an ablation. Both are run on dev-400 and dev2-400 (1 thread
  each, paired with the E4 / E10 baseline files).

## E11 – dev ablation: v1a vs v1c in play (cloud, 1 thread each, paired with the E4 / E10 baselines)
| candidate | dev-400 | dev2-400 | pooled 800 | P10 old → new | < 6,000 old → new |
|---|---|---|---|---|---|
| maze-lin-v1a (λ 3, α 0.1) | +16.6 [−111, +142] | +82.6 [−25, +189] | +49.6 [−36, +131] | 7,000 → 7,150 | 21 → 22 |
| maze-lin-v1c (λ 30, α 0) | +95.3 [−16, +206] | +53.0 [−46, +150] | **+74.1 [−0.7, +149]** | 7,000 → 7,100 | 21 → 22 |

Both: 0 avoidable busts, 0 failed games, Perfect 77.5 – 80.8 % vs 75.3 / 76.0 %, per-decision time +7 – 10 ms (shared
CPU, 4 runs at once). Head to head v1c − v1a +24.5 [−47, +97] – not separable. Dev selection rule (pooled 800-deck mean)
→ **maze-lin-v1c frozen as the final candidate** (`src/strategies/generated/maze-lin-v1c.ts` sha256 9c3cfc93…a50a,
model.json b2c29f43…31c1, 9.2 kB). Note: v1c was the one-ply LOSER among the four fits (E10) – the one-ply validation
metric did not predict in-play differences of this size; the most conservative fit played at least as well.
Selecting the better of two on dev inflates its dev estimate (winner's curse); the final decks give the unbiased one.
Pre-final checks on the frozen code: app tests 636 passed + 1 expected fail (47 files), maze tests 10/10, Rust 6/6,
Rust parity 150 positions / 993 actions |Δ| = 0, typecheck clean.

## E12 – FINAL (reserved 1,000 decks, once) · `docs/REPORT.md` Part 2
`optimal` vs `optimal@m=maze-lin-v1c`, one invocation, 3 threads: **+49.8, 95 % [−23.9, +118.7]** → inconclusive by
the predeclared rule (criteria 1, 3, 4 pass; 2 fails). Latency on the idle CPU (live path, 28 ms budget): p95 +0.3 –
0.4 ms, max 50 ms, load unchanged. First divergence between the engines: median card 7; per-deck SD of the paired
difference 1,170 → ≈ 4,300 decks for 80 % power at +50. Default engine unchanged.

## E13 – CONFIRMATION (5,000 fresh decks, predeclared in REPORT Part 3) · `maze/results/final2/`
Frozen v1c vs optimal: **+58.8, 95 % [+28.1, +91.0]**; P10 7,150 vs 7,050; games < 6,000 113 vs 126; Perfect 79.1 vs
77.4 %; 0 avoidable busts, 0 failed. All four criteria pass → v1c qualifies as the default (owner's decision to switch).
One container restart mid-run; resumed from committed shards.
