# Discovery campaign discovery-soak-v3

Status **complete**, phase **done**, 3/3 generations, mode **continuous**.
Spent **96 games** and **22,492,850 search nodes** of a 300-game / 150,000,000-node budget.

No candidate passed independent confirmation.

## Identity

- campaign `discovery-soak-v3`, seed `2111064`, config hash `47efd6f4a2cd6689`
- source identity v2 `bfb54ff470aef029`, rules `r130489e2`, discovery code `4782609348a8fd84`
- RNG: counter `2` (mutation seeds are derived from campaign seed + generation + counter), next candidate sequence `12`

## Search space

Switches and their parameters: setup-completion(epsilon); setup-flex(epsilon); setup-streak(epsilon, scoredBoost, holdValue, clogPenalty); hold-reset(epsilon, anyLane); hold-defer(epsilon); streak-guard(epsilon, minStreak); five-chase(epsilon); close-boost(boost, closeGap); fixed-nodes(nodeBudget).

Bounds: epsilon ∈ [50, 1200] step 50; scoredBoost ∈ [0, 800] step 50; holdValue ∈ [0, 600] step 50; clogPenalty ∈ [0, 400] step 50; boost ∈ [2, 8] step 1; closeGap ∈ [50, 300] step 25; minStreak ∈ [1, 4] step 1; anyLane ∈ [0, 1] step 1; nodeBudget ∈ [8000, 50000] step 1000.
Every generated genome is clamped into these bounds and validated, so the space is finite. Mutations are derived from the measured winner only; there is no random global search.

## Diagnosis

`lab/evidence/discovery-soak-v3/diagnosis/diagnosis.json` — 406 actionable decisions; top patterns: missed-21(5), missed-21(3), missed-21(2), missed-21(2), missed-21(1).

## Generations and selection

### Generation 1

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d01-g1-setup-completion | baseline-B | diagnosis-seeded/setup-completion | setup-completion | epsilon=150 | Taking a legal 21 inside a 150-point root band banks the clear and starts a fresh lane. diagnosis pattern missed-21/end/none/0/covered/0/scarce fired 5× on 4 decks (example seed 2111050/deck 2/turn 41), mean severity 520, rank score 2600. | -125.0 | -525.0…162.5 | pass |
| d02-g1-hold-reset | baseline-B | diagnosis-seeded/hold-reset | hold-reset | epsilon=300, anyLane=1 | A Hold that clears a short awkward lane can be worth more than the saved reset. diagnosis pattern hold-on-healthy/late/none/2/covered/0/normal fired 2× on 2 decks (example seed 2111050/deck 3/turn 34), mean severity 200, rank score 400. | -593.8 | -881.3…-337.5 | FAIL |

Winner: **d01-g1-setup-completion**. winner by screening mean: d01-g1-setup-completion (-125.0); guardrails pass

### Generation 2

Parent **d01-g1-setup-completion** screened -125.0 (95% -525.0…162.5). generation 1 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d05-g2-tighten | d01-g1-setup-completion | refine/epsilon-narrow | setup-completion | epsilon=50 | The parent d01-g1-setup-completion screened -125.0 (95% CI -525.0…162.5), so the band was too invasive and is narrowed from 150 to 50. | -206.3 | -556.3…0.0 | FAIL |
| d06-g2-lane-swap | d01-g1-setup-completion | refine/hold-scope-swap | hold-reset | epsilon=150, anyLane=1 | The parent d01-g1-setup-completion screened -125.0 (95% CI -525.0…162.5); swap the Hold scope to test whether the lane restriction was the mechanism. | -806.3 | -2181.3…125.0 | FAIL |

Winner: **d05-g2-tighten**. winner by screening mean: d05-g2-tighten (-206.3); guardrails FAIL

### Generation 3

Parent **d05-g2-tighten** screened -206.3 (95% -556.3…0.0). generation 2 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d10-g3-lane-swap | d05-g2-tighten | refine/hold-scope-swap | hold-reset | epsilon=50, anyLane=1 | The parent d05-g2-tighten screened -206.3 (95% CI -556.3…0.0); swap the Hold scope to test whether the lane restriction was the mechanism. | -18.8 | -493.9…425.0 | pass |
| d11-g3-interaction | d05-g2-tighten | refine/setup-streak-crossover | setup-streak | epsilon=100, scoredBoost=150, holdValue=150, clogPenalty=100 | Cross the parent d05-g2-tighten screened -206.3 (95% CI -556.3…0.0) into the setup × streak × Hold interaction. The parent lost, so the interaction is tested at a narrower band and weaker weights. | -212.5 | -1456.3…975.0 | pass |

Winner: **d10-g3-lane-swap**. winner by screening mean: d10-g3-lane-swap (-18.8); guardrails pass

## Screened candidates (all phases)

| Candidate | Phase | Pairs | Mean Δ | 95% CI | P10 loss | <6,000 Δpp | Gain/1,000 games | Nodes/pair |
|---|---|---:|---:|---|---:|---:|---:|---:|
| d10-g3-lane-swap | screen | 8 | -18.8 | -493.9…425.0 | 0 | 0.00 | -1171.9 | 463,874 |
| d01-g1-setup-completion | screen | 8 | -125.0 | -525.0…162.5 | 215 | 0.00 | -7812.5 | 473,022 |
| d05-g2-tighten | screen | 8 | -206.3 | -556.3…0.0 | 495 | 0.00 | -12890.6 | 473,305 |
| d11-g3-interaction | screen | 8 | -212.5 | -1456.3…975.0 | 215 | 0.00 | -13281.3 | 490,910 |
| d02-g1-hold-reset | screen | 8 | -593.8 | -881.3…-337.5 | 340 | 0.00 | -37109.4 | 449,122 |
| d06-g2-lane-swap | screen | 8 | -806.3 | -2181.3…125.0 | 1805 | 12.50 | -50390.6 | 461,374 |

## Validation and confirmation

- Validation not opened (no screening candidate with a positive mean and passing guardrails).

- Confirmation set untouched (0 pairs).

## Reading this

- Screening is small and selects a parent; it is not confirmation. The validation interval uses an alpha divided by the number of screened candidates, and the confirmation interval is stricter still.
- `Gain/1,000 games` is the paired mean gain per 1,000 games played (both arms); it makes campaigns of different sizes comparable.
- A negative result is a result: the campaign records the rejected candidates and their intervals instead of silently retrying them.

## Resume

`npx tsx lab/research/discovery/cli.ts status --out lab/evidence/discovery-soak-v3`

`npx tsx lab/research/discovery/cli.ts resume --out lab/evidence/discovery-soak-v3`
