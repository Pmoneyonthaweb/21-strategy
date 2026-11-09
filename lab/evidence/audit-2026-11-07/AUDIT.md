# Methodology audit — 2026-11-07

Scope: the Hold valuation, the sampled replay estimator, experiment identity
coverage, and the compute-round predeclaration. Everything here is offline
research; the default engine, the live app, the frozen 400-pair setup screen and
the untouched setup-confirmation set are unchanged.

Branch: `research/decision-lab`.

---

## 1. Hold valuation contained a double count

### Finding

The first Hold diagnostic compared

```
advantage = best Hold+placement − best plain placement
```

and then required `advantage > option value` before calling a Hold a miss, where

```
option = E[score | h] − E[score | h−1]  at the plain post-move state
```

That is a double charge. The code path proves it:

1. `analysis.ts` builds each action's continuation state with
   `applyMove(s, r, m)`.
2. `play.ts:applyMove` calls `compactApply(work, r, hold, target, cr)`.
3. `compactGame.ts:compactApply` executes `s.holds--; s.holdsUsed++` whenever
   `hold >= 0`, **before** the placement and before any continuation.
4. `rolloutWithOrder` then plays the remaining cards from that post state.

So the Hold arm is a final score with `h − 1` Holds and the plain arm is a final
score with `h` Holds. Writing `V(board, h)` for the expected final score under
the fixed continuation:

```
advantage = V(hold-board, h−1) − V(plain-board, h)
          = [V(hold-board, h−1) − V(plain-board, h−1)] − option
```

The option cost is already subtracted once. Requiring `advantage > option`
subtracts it twice.

### Correction

- `classifyHold(advantage, lower, upper, engineHeld)` classifies from the paired
  interval alone: `hold-now` when the lower bound is above zero (and the point
  estimate above 50), `save` when the upper bound is below zero (and below −50).
- `hold-missed` = clearly better and the engine saved; `hold-premature` =
  clearly worse and the engine spent.
- The option value is retained as a **diagnostic** of what a saved Hold is worth.
  It gates nothing.
- Impact uses the conservative interval edge (`advantageLower` for a missed
  Hold, `−advantageUpper` for a premature one), not the point estimate.
- `ActionEstimate` now exposes `postHolds`, read from the applied state, and the
  report prints the split per decision: `h` for plain, `h − 1` for Hold.

### Rerun (same decks, same continuations)

Pre-audit output is preserved at `../hold-diagnosis-preaudit/`. The rerun used
the identical command (24 hold-discovery decks, seed 2,111,030, 24 + 16
continuations, every 2nd eligible decision, max 6 per game, sample seed
20261107).

| Check | Result |
|---|---|
| Sampled decisions, same keys | 141 / 141 |
| Maximum absolute advantage difference | **0.0** |
| Hold arms with exactly one fewer Hold | **141 / 141** |
| Resource-accounting mismatches | **0** |
| Classifications changed | 1 |

The one change is the case the double count suppressed:

- seed 2111030, index 9, turn 36, 16 cards left, score 4,450, streak 0, 1 Hold
- engine plays `9 → col 2` (no Hold)
- best Hold+placement `STAY col 4, 9 → col 4`
- advantage **+581.2**, 95% CI **168.5 … 994.0**
- diagnostic saved-Hold value 687.5 — *lower* than the advantage, so the old rule
  concluded “not justified”. That comparison was the bug.

| Metric | Pre-audit | Corrected |
|---|---:|---:|
| Hold clearly better | 4 | 4 |
| Plain clearly better | 30 | 30 |
| `hold-missed` | 0 | **1** |
| `hold-premature` | 0 | 0 |
| Impact/game (95% cluster interval) | 0 | **7.0 (−6.7 … 20.8)** |

**Conclusion.** The engine is still broadly pricing Holds correctly (mean
advantage −230; 3 of the 4 clearly-better cases were already Hold decisions), and
no Hold candidate is carried. But the previous “zero misses” claim was an
artefact, and the corrected sample contains one real local miss whose per-game
interval crosses zero. The right follow-up is a Hold-option feature in the value
model, not another root override.

Tests: `src/tests/holdValue.test.ts` now has 9 tests, including the real
`compactApply` resource split and the interval-only classifier.

---

## 2. Replay estimator: what it estimates, and what it does not

Everything below comes from `lab/evidence/sampler-check/sampler-check.md`
(24 decks, 288 endgame decisions, 1,366 actions, 32 shared continuations).

### Two different estimands

- **Sampled arm** = `E[final score | action a, then the fixed safe-greedy
  continuation]`. It is a policy value.
- **Exact arm** = the optimal expected value from the memoised expectimax solver.

The difference is policy error, and it is why the level bias is large and
negative. A sampled mean is not an expected-score quote.

| Metric | Value |
|---|---:|
| Level bias (sampled − exact) | −158.4 |
| Level MAE | 166.7 |
| Level RMSE | 269.2 |
| Per-action regret bias | +13.2 |
| Per-action regret MAE | 102.0 |
| Sampled-best = exact-best | 79.7% |
| Mean top-two overlap | 1.78 / 2 |
| **Paired best-vs-chosen interval covers the exact difference** | **92.9%** |
| Per-action level interval coverage | 58.0% |

`estimator-audit` re-derives the pairwise quantities that a replay claim
actually uses (5,248 action pairs, 4,901 with a nonzero exact difference):

| Quantity | Value |
|---|---:|
| Paired action-difference signed bias | +7.8 |
| **Paired action-difference MAE / RMSE** | **164.8 / 246.2** |
| Paired action-difference p90 absolute error | 416.6 |
| Pairwise sign agreement | 88.3% |
| Mean Kendall tau per decision | 0.832 |
| Decisions ranked exactly | 63.9% |
| Exact top gap / sampled top gap | 377.6 / 398.8 |
| Gap inflation | +21.3 |
| Decisions where the sampled best is not the exact best | 20.3% |
| Decisions with sampler regret > 100 / > 300 | 9.8% / 1.1% |

So the estimator orders actions reasonably well (88% of pairs, tau 0.83) but
the *magnitude* of a single claimed advantage is not precise: the median-sized
pair error is far larger than the predeclared 25-point practical margin. That is
why a replay is a diagnostic that proposes a rule, never a measurement of the
rule's effect.

### Selection, correctly separated

`max sampled − max exact` mixes policy bias with selection. The two components
must be read separately:

| Quantity | Value |
|---|---:|
| Total bias of the sampled best | −112.4 |
| **Pure selection inflation** (`max sampled − sampled(exact best)`) | **+29.1** |
| Regret of following the sampler's argmax (mean / p90 / max) | 21.9 / 92.3 / 370.2 |
| Exact regret of the engine's recorded move (mean / p90) | 3.7 / 0 |

Selection inflation is positive, as expected, but it is dominated by the
continuation's policy bias. The honest decision-level consequence is the 21.9
point mean regret of trusting the sampled argmax; the engine's own endgame regret
is 3.7 points and is zero in 97.7% of decisions. The endgame is not where the
engine is weak.

### What the intervals cover

- Per-action interval: the policy value with the fixed continuation. It does not
  cover the optimal value; 58% coverage is expected and is not a bug.
- Paired best-vs-chosen interval: **92.9%** coverage for the quantity every replay
  and screening claim actually uses. This is the number to read.
- Direction of error: the level bias is negative, so a sampled *level* is an
  underestimate. The selection inflation is positive, so a sampled *maximum* is
  optimistic relative to the sampled values. Both are reported; neither is
  allowed to stand in for the other.

### Earlier-game calibration remains unresolved

The exact solver stops at 12 cards. `validate-continuation` compares the greedy
continuation with a 300-node production search continuation on pre-endgame
positions. It now runs two order designs, because they answer different
questions:

- **shared** — one set of without-replacement rank orders per decision, used by
  both policies (common random numbers). This is the paired test of "is the
  search policy better *on these futures*", and it has the lower variance.
- **independent** — a fresh order set for every action. Action-level common
  random numbers are removed; the two policies still share the per-action set,
  so the policy difference remains paired. This isolates whether action-level
  sharing created the earlier result, at the cost of a larger interval.

Both arms use the identical 16 decks, 32 sampled decisions, 16 continuations
and 300-node search (seed 2,111,030):

| Metric | Shared orders | Independent orders |
|---|---:|---:|
| Mean greedy gain (`best − chosen`) | 216.7 | 262.9 |
| Mean search gain | 109.5 | 277.2 |
| Difference (search − greedy) | **−107.2** (−208.5 … −15.0) | **+14.4** (−87.7 … 118.4) |
| Mean absolute difference | 173.2 | 239.9 |
| Same argmax under both policies | **13/32 = 40.6%** (25.5…57.7%) | **8/32 = 25.0%** (13.3…42.1%) |
| Decisions with greedy gain > 100 | 40.6% | 59.4% |
| Decisions with search gain > 100 | 28.1% | 59.4% |

These are recomputed from the saved rows by `reconcile`, including bootstrap
intervals and Wilson intervals for the agreement counts
(`lab/evidence/reconciliation/RECONCILIATION.md`). The two agreements differ
because independent draws add sampling noise to each argmax: with only 3–5
actions per decision, two independently noisy rankings agree less often even
when the underlying policies are identical. The shared-order 40.6% is not
“the” agreement, and it must not be copied into the independent column.

**This is the most important audit correction.** The earlier 16-decision run
(155.7 → 66.6, difference −89.1, 95% CI −218.3 … 40.2) was already
inconclusive, and the shared-order 32-decision rerun made it look significant.
The independent-order arm does not reproduce the direction: +14.4 with an
interval spanning zero. The two estimates differ by 121.6 points with a
standard error of ~73, so they are not formally contradictory, but the honest
reading is that **there is no established aggregate inflation from the greedy
continuation**. What is established is that policy sensitivity is large and
varies by position: gains differ by 173 points on average between the two
policies under shared orders, and the policies disagree on the best action in
59% of sampled decisions under shared orders (75% under independent orders).

None of this calibrates an earlier-game point estimate. It also does not rescue
or condemn any particular replay: the specific root-ordering replay is
re-estimated separately below.

### Reassessment of the +830 root-ordering replay

`setup 2111020 / 22 / 16` (board `[3] [2 2 7] [9 8] []`, current `T`, 36 left,
score 1,200, 2 Holds, streak 1). The engine plays `T → col 4` and leaves the live
21; the completion is `T → col 2`.

| Arm | Shared orders | 95% across-seed | Independent orders | 95% across-seed |
|---|---:|---:|---:|---:|
| Greedy, 8 seeds × 64 continuations | 614.8 | 520.1 … 709.6 | **556.8** | 454.3 … 659.3 |
| Search (300 nodes), 4 seeds × 24 | 477.1 | 222.8 … 731.4 | **393.7** | 180.4 … 607.1 |

The independent-order arm keeps the local claim: the completion is better by
394–557 points with a positive lower bound under both continuations. Relative
to the shared-order estimates it retains **90.6%** (greedy) and **82.5%**
(search) of the advantage; search/greedy is 0.71 independent and 0.78 shared.

The search's own root values put the completion **38.1 points** below its chosen
move — inside the 300-point band S1 fires on — while the engine root gap for its
own choice is 0.0. So this is not a near-random tie: the search preferred the
other move, two independent continuation policies disagree, and about **78% of
the greedy estimate survives** the stronger policy (477 / 615 in mean terms).

Yet the predeclared 400-pair S1 screen lost **−79.0 points/game** (95% CI
−151.0 … −3.5). Both facts are true and the audit's conclusion is the important
one: **a local replay that survives independent continuations and a stronger
policy is still not evidence that a global rule will help.** The estimator can
rank one position; it cannot certify a policy change. The prior “+830” was a
different sample/rollout count and is superseded by these two independent
estimates.

---

## 3. Experiment identity did not cover the policy path

### Finding

`sourceIdentity()` hashed 27 curated files. The actual relative-import closure of
`policy.ts`, `candidates.ts`, `play.ts` and `experiment.ts` is **67 files**. The
misses included:

- `lab/research/setupFlex.ts` and `lab/research/setupPaths.ts` — the entire S2
  setup tie-break, a candidate that can change a move;
- `src/engine/strategyEngineV2Live.ts`, `rolloutTieBreak.ts`, `laneRules.ts`,
  `reranker.ts`, `chainReadiness.ts`, the generated strategies, and the rest of
  the engine graph.

A change to any of them could be resumed into an existing checkpoint with no
identity mismatch.

### Correction

- `IDENTITY_FILES_V1` is frozen and still verifies historical manifests.
- `identityFiles(2)` is the sorted union of v1 and the full policy closure:
  **72 files**.
- `ManifestLine.identityVersion` records the scheme; `loadShard` verifies a
  stored file against *its* version, so old checkpoints still load and new ones
  are checked against the closure.
- `compatibility()` accepts a `sourceHash` override for tests only.
- New runs report identity v2 and their actual file count.

### Verification

`src/tests/identity.test.ts` (7 tests) re-derives the closure from the source
text and fails if any policy module is uncovered; it also proves:

- v1 is a strict subset of v2 and still excludes `setupFlex.ts`;
- changing any single covered file changes the file hash;
- a checkpoint written with source hash `a` is **rejected** when the expected
  hash is `b` (`incompatible checkpoint`);
- a historical v1 manifest still loads.

---

## 4. Compute round: what was actually predeclared

### Audit finding that changes the experiment

The production search already implements “spend more when the top actions are
close”: `confidence = { easyGap: 300, closeGap: 100, closeBoost: 2 }`. Any new
adaptive candidate must be an **increment**, not a new idea. The candidate is
therefore `close-boost-4` (only the multiplier changes, 2× → 4×), with a
fixed-allocation control.

### Predeclaration

- Compute basis: **realized total search nodes per deck**, not wall clock and not
  the nominal cap.
- A uniform cap does **not** match realized work 1:1, because the depth schedule
  stops many decisions before the cap. The control cap was therefore calibrated
  on the 20-deck discovery pilot (`search-discovery`, seed 2,111,040) before any
  screening deck was touched:

| Uniform cap | Realized nodes/game |
|---:|---:|
| 8,000 (baseline) | 226,855 |
| 16,000 | 256,080 |
| 22,000 | 334,063 |
| 24,000 | 399,828 |
| **25,700 (frozen control)** | **≈ 447,000 expected** |
| 26,000 | 453,478 |
| 32,000 | 642,526 |
| 64,000 | 1,406,879 |

  `close-boost-4` realized 445,895 nodes/game in the pilot (baseline 219,863 →
  its own 416,858 in the 20-deck run; the 8-deck calibration sample measured
  445,895). The control cap 25,700 is the interpolated match.

- Primary comparison: `close-boost-4` vs `fixed-nodes-matched` at matched
  realized nodes. Secondary: `close-boost-4` vs `baseline-B`.
- 400 pairs on `search-tuning` (seed 2,111,041), 4 shards, predeclared
  acceptance 25-point minimum gain, P10 loss ≤ 150, below-6,000 increase ≤ 1.5 pp.
- Both arms report actual nodes/game, close boosts/game, full latency percentiles,
  busts, Perfect finishes and completion.
- `search-confirm` (seed 2,111,042) stays blind. No promotion; simulation only
  because the 49 ms live path cannot run a second budget tier.

Run evidence: `lab/evidence/runs-search-v1/`, plan
`lab/experiments/search-round-v1-screening.json`, pilot
`lab/evidence/search-pilot/pilot.json`.

### Results (screen complete, 400/400 both arms)

| Comparison | Mean difference | 95% CI | Nodes/game |
|---|---:|---:|---:|
| close-boost-4 − baseline-B | +22.4 | −29.9 … 73.4 | 436,114 vs 222,262 |
| fixed-nodes-matched − baseline-B | +4.4 | −69.9 … 76.9 | 442,236 vs 222,262 |
| **close-boost-4 − fixed control (primary)** | **+18.0** | **−40.8 … 81.0** | ratio **0.986** |

The measured node ratio is 0.986, so the equal-compute control succeeded: the
adaptive arm did not simply do more work. It also did not convert the extra
compute into a detectable gain. Head-to-head the adaptive arm won 44 decks, tied
322 and lost 34.

Guardrails: P10 loss 0.0 against the baseline (max 150), below-6,000 2.0% vs
1.8% (+0.25 pp, max 1.5), games with a bust 22.0% vs 21.3%, Perfect 78.0% vs
78.8%, completion 99.0% in both arms.

**Power caveat.** The paired SDs are **530 points** (adaptive vs baseline) and
**619 points** (adaptive vs fixed) — not the 1,269-point score-level SD, which
would overstate the requirement by roughly 3×. At 400 pairs the approximate
80%-power minimum detectable gains are **74, 103 and 87 points** for the three
comparisons. The predeclared 25-point margin would need about **3,526 pairs**
(vs baseline) or **4,802 pairs** (vs the fixed control). The screen cannot
resolve it. The correct decision is therefore **INCONCLUSIVE, not “adaptive
search does not work”**: the experiment as sized could only have rejected large
regressions or detected a large gain.

Latency: p50 5.3 ms, p95 144.5 ms, p99 3,130.7 ms for the adaptive arm versus
4.1 / 55.8 / 3,123.7 ms for the baseline. The p99 tail is pre-existing (the
baseline has it too) and unchanged; the adaptive arm widens p95 by ~89 ms. These
were measured with four shards running, so they are not a single-process latency
claim; the live-path budget check remains the separate single-process one.

The confirmation role `search-confirm` (seed 2,111,042) is untouched, and no
candidate is promoted.

---

## 5. What changed in the conclusions

| Claim before the audit | Status after the audit |
|---|---|
| “The engine never misses a Hold (0/141).” | Wrong: 1 miss (net +581, 95% CI 168 … 994), impact 7.0/game (−6.7 … 20.8). Still no candidate. |
| “Sampled levels are ~158 low; that is a bias.” | Correct but incomplete: the estimator is a *policy* value. Decision-level paired coverage is 92.9%; level coverage 58%. |
| “Sampling noise explains the failed setup rule.” | Not established. The 16- and 32-decision shared-order runs suggested the greedy continuation inflates local regret, but the independent-order arm reverses the sign (+14.4, 95% CI −87.7 … 118.4). The turn-16 replay itself survives (394–557 points under independent orders), so the failed screen is evidence that local evidence cannot certify a global rule, not evidence that the replay was an artifact. |
| “Adaptive root search is worth testing.” | Tested and not supported: close-boost-4 vs an equal-realized-node fixed control is +18.0 points/game (95% CI −40.8 … 81.0) at a measured 0.986 node ratio, so no better-allocation effect is detectable at this sample size; vs baseline +22.4 (−29.9 … 73.4). The screen could only resolve 74–103 points, and a 25-point claim needs 3,526–4,802 pairs. |
| “Run identity covers the code that can change a score.” | False before; now true by construction and test (72 files, closure-checked). |
| “Adaptive root search is a new idea to test.” | Partly already shipped (2× at a 100-point gap). The round tests a 4× increment against an equal-realized-node control. |

No candidate is promoted by this audit. The default engine, baseline B, the
frozen setup screen and the confirmation set are untouched.
