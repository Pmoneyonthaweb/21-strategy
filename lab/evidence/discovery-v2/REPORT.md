# Discovery campaign discovery-v2

Status **complete**, phase **done**, 2/2 generations, mode **bounded**.
Spent **128 games** and **28,889,489 search nodes** of a 400-game / 200,000,000-node budget.

No candidate passed independent confirmation.

## Identity

- campaign `discovery-v2`, seed `2111062`, config hash `9381affe70df0060`
- source identity v2 `bfb54ff470aef029`, rules `r130489e2`, discovery code `4782609348a8fd84`
- RNG: counter `1` (mutation seeds are derived from campaign seed + generation + counter), next candidate sequence `9`

## Search space

Switches and their parameters: setup-completion(epsilon); setup-flex(epsilon); setup-streak(epsilon, scoredBoost, holdValue, clogPenalty); hold-reset(epsilon, anyLane); hold-defer(epsilon); streak-guard(epsilon, minStreak); five-chase(epsilon); close-boost(boost, closeGap); fixed-nodes(nodeBudget).

Bounds: epsilon ∈ [50, 1200] step 50; scoredBoost ∈ [0, 800] step 50; holdValue ∈ [0, 600] step 50; clogPenalty ∈ [0, 400] step 50; boost ∈ [2, 8] step 1; closeGap ∈ [50, 300] step 25; minStreak ∈ [1, 4] step 1; anyLane ∈ [0, 1] step 1; nodeBudget ∈ [8000, 50000] step 1000.
Every generated genome is clamped into these bounds and validated, so the space is finite. Mutations are derived from the measured winner only; there is no random global search.

## Diagnosis

`lab/evidence/discovery-v2/diagnosis/diagnosis.json` — 609 actionable decisions; top patterns: missed-21(8), missed-21(5), missed-21(4), missed-21(2), missed-21(2).

## Generations and selection

### Generation 1

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d01-g1-setup-completion | baseline-B | diagnosis-seeded/setup-completion | setup-completion | epsilon=150 | Taking a legal 21 inside a 150-point root band banks the clear and starts a fresh lane. diagnosis pattern missed-21/end/none/0/covered/0/scarce fired 8× on 5 decks (example seed 2111050/deck 2/turn 41), mean severity 475, rank score 3800. | -246.9 | -578.1…65.6 | pass |
| d02-g1-hold-reset | baseline-B | diagnosis-seeded/hold-reset | hold-reset | epsilon=300, anyLane=1 | A Hold that clears a short awkward lane can be worth more than the saved reset. diagnosis pattern hold-on-healthy/end/none/1/covered/0/scarce fired 3× on 3 decks (example seed 2111050/deck 0/turn 47), mean severity 200, rank score 600. | -1050.0 | -1637.5…-493.8 | FAIL |

Winner: **d01-g1-setup-completion**. winner by screening mean: d01-g1-setup-completion (-246.9); guardrails pass

### Generation 2

Parent **d01-g1-setup-completion** screened -246.9 (95% -578.1…65.6). generation 1 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d05-g2-tighten | d01-g1-setup-completion | refine/epsilon-narrow | setup-completion | epsilon=50 | The parent d01-g1-setup-completion screened -246.9 (95% CI -578.1…65.6), so the band was too invasive and is narrowed from 150 to 50. | -287.5 | -603.1…9.4 | pass |
| d06-g2-lane-swap | d01-g1-setup-completion | refine/hold-scope-swap | hold-reset | epsilon=150, anyLane=1 | The parent d01-g1-setup-completion screened -246.9 (95% CI -578.1…65.6); swap the Hold scope to test whether the lane restriction was the mechanism. | -506.3 | -1340.6…234.4 | FAIL |

Winner: **d05-g2-tighten**. winner by screening mean: d05-g2-tighten (-287.5); guardrails pass

## Screened candidates (all phases)

| Candidate | Phase | Pairs | Mean Δ | 95% CI | P10 loss | <6,000 Δpp | Gain/1,000 games | Nodes/pair |
|---|---|---:|---:|---|---:|---:|---:|---:|
| d01-g1-setup-completion | screen | 16 | -246.9 | -578.1…65.6 | 50 | 0.00 | -7714.8 | 462,952 |
| d05-g2-tighten | screen | 16 | -287.5 | -603.1…9.4 | 175 | 0.00 | -8984.4 | 461,332 |
| d06-g2-lane-swap | screen | 16 | -506.3 | -1340.6…234.4 | 200 | 6.25 | -15820.3 | 450,565 |
| d02-g1-hold-reset | screen | 16 | -1050.0 | -1637.5…-493.8 | 900 | 6.25 | -32812.5 | 430,744 |

## Validation and confirmation

- Validation not opened (no screening candidate with a positive mean and passing guardrails).

- Confirmation set untouched (0 pairs).

## Reading this

- Screening is small and selects a parent; it is not confirmation. The validation interval uses an alpha divided by the number of screened candidates, and the confirmation interval is stricter still.
- `Gain/1,000 games` is the paired mean gain per 1,000 games played (both arms); it makes campaigns of different sizes comparable.
- A negative result is a result: the campaign records the rejected candidates and their intervals instead of silently retrying them.

## Resume

`npx tsx lab/research/discovery/cli.ts status --out lab/evidence/discovery-v2`

`npx tsx lab/research/discovery/cli.ts resume --out lab/evidence/discovery-v2`
