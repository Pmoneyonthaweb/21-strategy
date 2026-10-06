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

---
# v2 – verification, bottleneck, better offline knowledge (from 2026-10-06; identities A/B/C in docs/IDENTITIES.md)

## V2-E1 – independent verification of the v1c results · `docs/VERIFICATION.md`
UI-engine re-simulation of every replay (0 problems, 0 missing / duplicated games, 0 avoidable busts) and Python
statistics reproduce REPORT Parts 2 and 4 exactly; independent bootstrap of the 5,000-deck confirmation [+26.5, +90.0].
Timestamp question resolved from git: predeclaration committed 18:23:39, run started 18:23:47. All four earlier deck
sets are now consumed development evidence; fresh `final3-1000` (seed 8,200,001) and `final4-5000` (8,300,001) were
reserved before any v2 work.

## V2-E2 – what limits the leaf? Prior evidence + learning curve (cloud)
* Prior (sim-results/opponent): 4× the search nodes with the production model +20 ± 24 on 1,000 decks (not
  significant); phase 15: the search's close-decision values are well calibrated, headroom ≈ 8 points per close
  decision visible only to 256-rollout votes; per-rollout paired noise ≈ 1,100 points. B's +59 came from the LEAF.
  → Search truncation is not the main limit; leaf quality is.
* Learning curve (`train.ts --trainFrac`, λ 3 / 30): validation one-ply paired gain +1.9 / +2.2 / +2.2 (λ 3) and
  +1.8 / +0.8 / +0.6 (λ 30) at 25 / 50 / 100 % of the training games, all ± 5. The one-ply metric cannot see a data
  effect at this size – the instrument, not only the model, is noise-limited.

## V2-E3 – capacity vs label noise (`exportRows.ts` + `diagCapacity.py`, gen-v2 + gen-v3, 35,415 action rows)
Within-decision (centred) error on VALIDATION games, label noise subtracted (noise = sampling variance of the labels):

| stage (cards left) | production centred rmse / noise-corrected | v1c (B) centred rmse / noise-corrected |
|---|---|---|
| all | 169 / 83 | 159 / 59 |
| early (≥ 36) | 158 / 0 | 152 / 0 |
| mid (24 – 35) | 182 / 65 | 167 / 0 |
| late (12 – 23) | 152 / 110 | 137 / 88 |
| end (< 12, exact labels; the live engine solves these exactly) | 207 / 202 | 198 / 194 |

Label noise of a centred value: SD 147. In the early and middle game – 91 % of the decisions where A and B differ –
B's remaining error between actions is not distinguishable from the label noise. Residual fits of B's centred error on
TRAIN games, judged on VAL games: linear (103 features + 48 canonical lane inputs, per phase) removes ≈ 21 % of the
excess over the noise floor (25,188 → 24,442 vs floor 21,650); a 1-hidden-layer MLP (numpy, 32 / 64 units) removes
≈ 0 (not tuned far; not conclusive on its own). **Conclusion: the binding constraint is label PRECISION, not model
capacity** – a larger model fitted to these labels cannot see what it should learn. No architecture change is justified
by this evidence.

## V2-E4 – luck control variate for rollout labels (`labels.ts rolloutReturnsCV`, `probeCV.ts`)
Hypothesis: most rollout noise is the luck of the dealt cards; subtracting each card's luck under the model
(f(w,c) − Σ_c P(c) f(w,c), zero-mean by construction, so the label stays an unbiased value of π_c) removes much of it.
Measured on 24 VALIDATION decisions (≥ 13 cards left), K = 32 shared futures, π_c = 800-node search with B, f = B:
* full rollouts: variance of the paired difference ÷ **2.2** (median 2.15); correction z-score mean 0.02 (sd 0.85) –
  no bias; 6.2 s per decision (2 actions × 32 trajectories).
* truncated h = 6 + tail B: variance ÷ **7.6** on top of truncation; z 0.11 (sd 1.06); 1.3 s per decision.
Together ≈ 30 × less variance than the full rollouts behind v1's labels, at about a fifth of the cost. Unit test:
the luck has exactly zero mean over the remaining counts (maze.test.ts). Cost of the bias that remains: truncation
still bootstraps on the tail model after 6 cards (kind `trunc-cv`, stored with the raw returns for audit).
→ **gen-v4** (`config/gen-v4.json`): round-2 policy iteration – B is the source policy (states B reaches), π_c, tail and
control-variate model; trunc-cv labels h 6, K 16, close decisions (deep-search top-2 within 100), source games from
200,000; 600 units planned. Throughput pilot (3 units, plain trunc labels, 1 worker): 36 s per unit, ≈ 6 samples / unit.

## V2-E5 – gen-v4 quality check at 150 / 600 units, and how wrong is B really? (cloud)
* 2,770 decisions (18.5 per unit, ≈ 32 s per unit per worker): exact 1,023 action rows, trunc-cv 9,885. Median
  per-action label SE **45 points** (gen-v3 trunc 95, gen-v3 full rollouts 306) with K 16 instead of 24.
  Quality verified → generation continues to 600 units.
* Interim refits with B as the prior (val = 297 decisions of gen-v4's own validation games): one-ply paired gain
  +2.2 ± 3.3 (λ 10), +1.5 (λ 1), +1.0 (λ 0.1), +2.2 (λ 1, 113 features); IN-SAMPLE gain only +2.1 … +3.6 per decision.
  B's one-ply choice is significantly (2 SE) worse than the label-best move in 12.8 % of these close decisions
  (end stage 37 % – exact labels; the live engine solves those exactly), and a linear refit removes little of it.
* `searchVsLabel.py`: B's DEEP search (40,000 nodes, the stored `search` label) against the precise labels –
  differs from the label-best move in 36.6 % of close decisions but is significantly worse in only **3.1 %** (early 3.2,
  mid 2.9, late 3.1, end 2.3; ≈ 0.8 % expected from noise alone), mean label regret 15 points including selection
  noise (labels value an 800-node continuation, weaker than the search). **B's search is close to the best these labels
  can identify**: the true error left is of the order of 5 – 10 points per close decision – consistent with phase 15's
  +8 headroom. Any leaf improvement has a modest ceiling; a large gain is not expected from this direction, and the
  evaluation will be judged against B, not A.

## V2-E6 – decision study A vs B at the first divergence (`decisionStudy.ts --cv 1`, `analyzeDecisions.py`)
Consumed sets final-1000 + final2-5000: 5,464 first divergences (early > 36 cards left 73.4 %, mid 18.2 %, late 8.1 %,
end 0.4 %). 30 per stratum sampled at random (seed 61,001; the end stratum has only 20), every permitted action valued
on the SAME luck-corrected futures (π_c = 800-node search with streak-full-v2, memo reset per trajectory; K 64, raised
to 128 / 256 for the two engines' moves while within 2 paired SE; ≤ 10 cards exact).

| stratum | E[B move − A move] (95 %) | B sig. worse | A sig. worse |
|---|---|---|---|
| early | +26.2 ± 36.6 | 1 / 30 | 3 / 30 |
| mid | +57.3 ± 55.2 | 2 / 30 | 7 / 30 |
| late | +8.6 ± 51.0 | 9 / 30 | 8 / 30 |
| end | −7.1 ± 90.0 | 4 / 17 | 6 / 17 |

Population-weighted: **+30 ± 29 per first divergence → +28 ± 26 points per game from the first divergence alone**
(later disagreements not included) – the same direction as the in-play +59. B's move is the best permitted action in
55 / 107 positions, A's in 36 / 107 (4.1 actions per position). Reading: B's edge comes from the early and middle game;
late-game choices are a wash. As an instrument it is valid in sign but costs ≈ 1 core-hour per 35 positions for ±26 per
game – not cheaper than in-play paired decks for small effects; used for diagnosis, not selection.

## V2-E7 – representation alone in play: `maze-rep113-v2` vs B (dev, 1 thread, paired with B's E11 runs)
Same data, recipe and prior as v1c (gen-v2 + gen-v3, λ 30, β 1, α 0, prior streak-full-v2) but the app's 113-feature
set (10 extra interaction features: chain capacity / diversity, flex lanes, streak × scoring chance, …). Offline val
paired gain +1.0 ± 4.5 (v1c +0.6). In play vs B: dev-400 **−9.8 [−38.8, +18.1]**, dev2-400 **−4.3 [−29.5, +21.6]**;
360 of 400 decks tied in both. Conclusion: the extra features add nothing measurable with the v1 labels.

## V2-E8 – gen-v4 complete and the three predeclared C fits
gen-v4: 600 units, 141 min at 2 workers, **11,170 decisions** (3,164 source games across gen-v2..v4, 0 overlaps with
the 12,800 reserved decks), trunc-cv labels (median SE 45) + exact endings. Three fits fixed BEFORE looking at
results (prior = B, λ 10, β 1, α 0.1):

| fit | data | features | val paired gain (all / trunc-cv / early / mid / late) | choices differ from B |
|---|---|---|---|---|
| maze-lin-v2a (labels alone) | gen-v4 | 103 | −0.1 ± 2.2 / +1.3 ± 1.6 / +1.4 / +2.5 / −1.7 | 100 / 1,142 |
| maze-lin-v2b | gen-v2 + v3 + v4 | 103 | +0.3 ± 1.6 / +0.7 ± 1.4 / +1.2 / +2.3 / −1.0 | 160 / 2,021 |
| maze-rep-v2c (combination) | gen-v2 + v3 + v4 | 113 | +0.3 ± 1.7 / +1.1 ± 1.6 / +1.5 / +1.4 / −1.7 | 180 / 2,021 |

(The end-stage values are negative for all three, −3 … −7 ± 8 – positions the live engine solves exactly.) Offline the
fits barely differ from B, as E5 predicted; selection goes to in-play dev results: all three on dev-400 and dev2-400,
1 thread each, paired with B's runs.

## V2-E9 – the three C fits in play vs B (dev-400 + dev2-400, 1 thread, paired with B's runs)
| fit | dev-400 | dev2-400 | pooled 800 (95 %) | ties | < 6,000 (B 22) |
|---|---|---|---|---|---|
| maze-lin-v2a (labels alone) | −3.9 [−85, +78] | +146.3 [+51, +245] | **+71.2 [+7.3, +136.8]** | 355 | 14 |
| maze-lin-v2b (all data) | −30.5 [−111, +53] | +81.0 [−17, +184] | +25.2 [−38.6, +90.3] | 386 | 15 |
| maze-rep-v2c (all data, 113 f.) | −47.1 [−128, +35] | +49.5 [−51, +156] | +1.2 [−63.7, +68.3] | 368 | 17 |

Dev selection rule (same as v1: highest pooled 800-deck mean) → **maze-lin-v2a**. Caveats recorded before the next
step: best of three (winner's curse), and the two dev sets disagree (−4 vs +146). Decided BEFORE running it: a stronger
development check of v2a alone on the CONSUMED final2-5000 decks, same 250-deck shards and 4 threads as B's run, paired
deck by deck with B's existing records (`maze/results/dev-final2/`). If it is not positive there, v2a is not frozen.

## V2-E10 – development check of v2a on the CONSUMED final2-5000 decks (4 threads, B's shard partition)
`maze/results/dev-final2/v2a/` (shards + replays), compared with B's and A's records of the same decks
(`v2a-vs-v1c.*`, `v2a-vs-A.*`):
* v2a − B: **+10.8, 95 % [−16.7, +37.7]**; higher / tied / lower 1,459 / 2,145 / 1,396; < 6,000 113 → 110; P10 equal
  (7,150); Perfect 79.1 → 79.2 %.
* v2a − A: +69.6 [+33.8, +104.8].
The dev-800 estimate (+71) shrank to +11 on 5,000 decks – the expected winner's curse of picking the best of three on
800 noisy decks. Per-deck SD of v2a − B ≈ 975 → a fresh 5,000-deck test has ≈ 10 % power for a true +11 (80 % power
would need ≈ 60,000 decks). v2a is still the best-supported candidate (positive point estimate, no low-tail cost) and is
frozen as C; the fresh evaluation is run as requested and is EXPECTED to be inconclusive for C vs B.
Latency (idle CPU, live path, 30 dev games, alternating runs): B p95 49.2 / 49.2 ms, max 56.1 / 66.2; v2a p95 49.2 / 49.2,
max **109.9** / 49.8 (one outlier decision; same model class and per-node cost as B – environmental jitter is the likely
cause, recorded as measured). App-path check (`appPath.ts`, 20 games): 0 failures, 0 avoidable busts, 40 undo checks,
20 replay documents, p95 49.2 ms, max 49.7 ms.

## V2-E11 – fresh evaluation (REPORT Parts 5 – 7)
final3-1000 (preliminary): C − B +9.8 [−48.0, +68.6], C − A +22.9, B − A +13.2. final4-5000 (primary): **C − B +24.0
[−1.8, +50.2]** (criterion 2 fails narrowly), C − A +77.2 [+43.0, +113.2], B − A +53.2 [+22.0, +85.0]. Correctness,
latency (median p95 49.0 vs 49.1 ms) and low-tail criteria pass. Independent re-simulation: 0 problems, 0 avoidable
busts. B stays the current best; C is better than A and not shown different from B.
**What v2 taught:** the leaf model's remaining error is small (B's deep search significantly wrong in ≈ 3 % of close
decisions); label precision, not model capacity, was the binding constraint, and the luck control variate removes most
of the label noise cheaply; a refit on 11,170 precisely labelled decisions moved play by roughly +10 … +25 points per
game over B – real-looking but below what a 5,000-deck paired test resolves (per-deck SD of C − B ≈ 936 → SE 13).
Difference study C vs B on final4 (`maze/results/final4/diff-study-C-vs-B.md`, 13 decks by rule; combined replays rebuilt
with `cat maze/results/final4/replays/shard-*/<engine>.jsonl`): the largest per-deck swings (±6,000 – 7,600) start at first
differing moves whose expected values are within noise of each other (e.g. +105 ± 303, −76 ± 305, +188 ± 349) – luck
after divergence, as in v1.
