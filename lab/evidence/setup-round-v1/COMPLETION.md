# Setup round v1 — completion of the two open prompt items

Status: **complete, no engine change.** This document closes the two items the
[round report](REPORT.md) left open:

1. §2's missing check that sampled short-horizon estimates agree with the exact
   solver on eligible endgames.
2. §4's missing Hold valuation: best safe plain placement vs best legal
   Hold+placement, the value of saving each remaining Hold, and the resulting
   candidate decision.

Both are read-only diagnostics. The shipped engine, live app, hosted code, the
default engine, and the frozen 400-pair screen are unchanged. The confirmation
set (seed 2,111,022) was not opened.

## A. Sampled estimates vs the exact solver

Command:

```sh
npx tsx lab/research/cli.ts validate-sampler --decks 24 --rollouts 32 \
  --out lab/evidence/sampler-check
```

24 fresh hold-discovery decks (seed 2,111,030), 288 endgame decisions inside the
same `cards + 1 <= 12` gate `analyseDecision` uses, 1,366 compared actions,
22 decisions skipped because the exact solve did not complete or there were
fewer than two actions. Every action is evaluated from the same visible state by
both the memoised expectimax solver and the shared without-replacement sample.

| Metric | Value |
|---|---:|
| Mean absolute level error | 166.7 |
| Level RMSE | 269.2 |
| Level bias (sampled − exact) | −158.4 |
| 95% interval coverage | 58.0% |
| Sampled-best = exact-best | 79.7% |
| Mean top-two overlap | 1.78 / 2 |
| Engine-move regret MAE | 29.5 |
| Engine-move regret bias | +23.3 |
| Per-action regret bias | +13.2 |
| Per-action regret MAE | 102.0 |
| Per-action regret RMSE | 170.8 |
| Max absolute level error | 1,353 |

| Group | Actions | Mean error | Mean abs error |
|---|---:|---:|---:|
| Scoring placements | 251 | −113.8 | 119.8 |
| Non-scoring placements | 1,115 | −168.4 | 177.3 |
| Hold + placement | 637 | −187.4 | 195.1 |

**What this means.** The fixed safe-greedy continuation is not optimal, so the
*level* of a sampled estimate sits about 158 points below the exact value; it
must never be quoted as an expected score. The lab's claims are *differences*
between actions, and those are better behaved but not precise: per-action regret
error has a small mean bias (+13) with 102-point MAE, and the sampled-best
action matches the exact-best action in 80% of decisions. The dedicated
`estimator-audit` (5,248 action pairs) puts the paired action-difference MAE at
**164.8 points** with 88.3% pairwise sign agreement (Kendall tau 0.83), and
selection inflation at +29.1. A local gap of a few hundred points is therefore
inside the estimator's noise. The setup round's +830 replay is a case in point:
the re-estimation kept a real local advantage (394–557 points even under
independent orders), but the *global rule* built from it still lost −79.0
points/game in the 400-pair screen. Local regret claims need the interval and
the paired test, and even then they cannot certify a policy change.

Limits: this checks the sampler only in the last 12 cards, where the exact solver
is available. Earlier positions have no exact reference. The later audit
(`lab/evidence/continuation-check/` and `...-independent/`) measures their
**policy sensitivity** instead: across 32 sampled pre-endgame decisions the
greedy continuation showed a mean local gain of 216.7 points against 109.5 under
a 300-node search continuation when both used the same rank orders (−107.2, 95%
CI −204.4 … −10.0), but **+14.4 (95% CI −90.0 … 118.7)** when each action drew
independent orders (262.9 vs 277.2). The shared/independent designs estimate the
same population difference with different variance, and they disagree, so no
aggregate continuation inflation is established. Earlier-game calibration
remains unresolved; a local replay should be reported with its independent-order
re-estimate, not as ground truth.

## B. Hold valuation

Command:

```sh
npx tsx lab/research/cli.ts hold-diagnose --decks 24 --rollouts 24 \
  --reserve-rollouts 16 --every 2 --max-per-game 6 \
  --out lab/evidence/hold-diagnosis
```

24 fresh hold-discovery decks (seed 2,111,030), 1,248 decisions, 799 with both a
legal safe plain placement and a legal safe Hold+placement, 141 sampled across
the whole game (71 / 30 / 18 / 22 by remaining-cards bucket) on the same
without-replacement rank orders.

Per decision, `advantage = best Hold+placement − best plain placement`. The
option value is the paired `E[score | h Holds] − E[score | h−1 Holds]` from the
post-placement state, i.e. what keeping one Hold is worth.

**Audit correction (2026-11-07).** The first version of this section subtracted
the option value from the advantage before calling a Hold a miss. That was a
double count: `compactApply` spends the Hold before the continuation starts, so
the Hold arm is already played with `h − 1` Holds and the plain arm with `h`.
The advantage is therefore net of the Hold's cost. The corrected rule classifies
from the paired interval alone; the option value is reported as a diagnostic
only. The rerun reproduced every advantage bit-identically (141/141, max
difference 0.0) and confirmed the resource split from the run data:
**141/141 Hold arms continued with exactly one fewer Hold, 0 mismatches**.

| Cards left | Sampled | Mean advantage | Mean value of one saved Hold |
|---|---:|---:|---:|
| 37+ | 71 | −331.1 | 419.5 |
| 27–36 | 30 | −215.6 | 394.7 |
| 17–26 | 18 | −191.1 | 480.2 |
| ≤16 | 22 | +44.7 | 261.6 |
| **all** | **141** | **−230.0** | **397.3** |

| Decision | Count |
|---|---:|
| Hold clearly better (advantage lower bound > 0) | 4 |
| Plain clearly better (advantage upper bound < 0) | 30 |
| Close / inconclusive | 107 |
| Hold arm continued with exactly one fewer Hold | 141 / 141 |
| Resource-accounting mismatches | **0** |
| `hold-missed` (clearly better, engine saved) | **1** |
| `hold-premature` (clearly worse, engine spent) | **0** |

**What this means.** On discretionary Hold decisions the engine is broadly
pricing Holds correctly: the best Hold+placement is 230 points *worse* than the
best plain placement on average, and keeping a Hold is worth about 397 points,
so saving is usually right. The engine chose a Hold in 10 of 141 sampled states.
Three of the four clearly-better cases were already Hold decisions; **one was
not**: seed 2111030 index 9 turn 36, 16 cards left, advantage **+581**
(95% CI 168.5 … 994.0), conservative impact **+168.5** in that game,
**7.0 points/game** (95% −6.7 … 20.8) over 24 decks. Its diagnostic saved-Hold
value was 687.5, which is why the double-counted rule suppressed it: the
advantage had already paid that 688, so demanding it again was wrong.

**Candidate decision.** No Hold candidate was built. The corrected sample has
one local miss, not a recurring pattern: the per-game impact interval crosses
zero, and the rule it suggests (spend a Hold when the net advantage is clearly
positive) is close to the already-negative `hold-reset` / `hold-any` screens
(−51.5 and −356.4). The correct next step for Holds is a *value model* feature,
not another root override: charge the measured option value inside the leaf
estimate so the search can trade it against board value on every decision.

Limits: the option value is an intervention (`h − 1` is not a legal state) on the
fixed greedy continuation, so it measures opportunity cost under that policy, not
under optimal play, and it is not used for any classification. The sample is 141
of 799 eligible decisions; it is evenly spread across the game, but rare late
configurations are thin. Pre-audit output is preserved at
`lab/evidence/hold-diagnosis-preaudit/` for comparison.

## C. Effect on the round's conclusion

The round's decision is unchanged: **no candidate is promoted**, the baseline B
remains the reference, and the default engine and live app are untouched. What
changed is the strength of the explanation:

- the sampled replay evidence the round relied on is now calibrated: action
  *levels* are biased low and single-replay gaps are noisy, while paired regret
  estimates are usable with intervals;
- the Hold side of the prompt is now answered with evidence rather than left
  open, and it points the same way as the setup result — the engine's existing
  root policy is already close to the value of the alternatives, and small
  heuristic overrides lose more than they gain.

The next experiment remains the budget-matched adaptive root search described in
the round report (§9), not another setup or Hold override.

## D. Reproduction and identities

```sh
cd research-decision-lab

# exact-vs-sampled calibration
npx tsx lab/research/cli.ts validate-sampler --decks 24 --rollouts 32 \
  --out lab/evidence/sampler-check

# Hold spend-vs-save diagnostic
npx tsx lab/research/cli.ts hold-diagnose --decks 24 --rollouts 24 \
  --reserve-rollouts 16 --every 2 --max-per-game 6 \
  --out lab/evidence/hold-diagnosis

# one decision
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 9 --turn 36

# affected checks
npx tsc --noEmit -p lab/tsconfig.json
npx vitest run src/tests/holdValue.test.ts src/tests/setupPaths.test.ts
```

New deck roles (disjoint from all earlier roles, verified by `assertDisjoint`
across 4,400 generated decks): `hold-discovery` 2,111,030, `hold-tuning`
2,111,031, `hold-confirm` 2,111,032. The diagnostics refuse any role other than
`hold-discovery`, so the tuning and confirmation sets remain unopened.

Evidence paths:

- `lab/evidence/sampler-check/sampler-check.json`, `.md`
- `lab/evidence/hold-diagnosis/hold-diagnosis.json`, `.md`
- `lab/research/samplerCheck.ts`, `lab/research/holdValue.ts`
- `src/tests/holdValue.test.ts` (5 tests)

Checks run for this completion: lab typecheck PASS; 16 tests PASS
(`holdValue` 5, `setupPaths` 11); deck-role disjointness PASS (4,400 decks);
sampler check 288/288 decisions compared (22 skipped, reported); Hold diagnostic
141 sampled of 799 eligible, complete. No run is active.
