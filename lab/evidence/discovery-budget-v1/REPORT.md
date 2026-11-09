# Discovery campaign discovery-budget-v1

Status **budget-exhausted**, phase **screen**, 1/2 generations, mode **bounded**.
Spent **16 games** and **3,804,617 search nodes** of a 20-game / 100,000,000-node budget.

No candidate passed independent confirmation.

## Identity

- campaign `discovery-budget-v1`, seed `2111065`, config hash `385dfedfb112d9aa`
- source identity v2 `bfb54ff470aef029`, rules `r130489e2`, discovery code `4782609348a8fd84`
- RNG: counter `0` (mutation seeds are derived from campaign seed + generation + counter), next candidate sequence `5`

## Search space

Switches and their parameters: setup-completion(epsilon); setup-flex(epsilon); setup-streak(epsilon, scoredBoost, holdValue, clogPenalty); hold-reset(epsilon, anyLane); hold-defer(epsilon); streak-guard(epsilon, minStreak); five-chase(epsilon); close-boost(boost, closeGap); fixed-nodes(nodeBudget).

Bounds: epsilon ∈ [50, 1200] step 50; scoredBoost ∈ [0, 800] step 50; holdValue ∈ [0, 600] step 50; clogPenalty ∈ [0, 400] step 50; boost ∈ [2, 8] step 1; closeGap ∈ [50, 300] step 25; minStreak ∈ [1, 4] step 1; anyLane ∈ [0, 1] step 1; nodeBudget ∈ [8000, 50000] step 1000.
Every generated genome is clamped into these bounds and validated, so the space is finite. Mutations are derived from the measured winner only; there is no random global search.

## Diagnosis

`lab/evidence/discovery-budget-v1/diagnosis/diagnosis.json` — 204 actionable decisions; top patterns: missed-21(3), missed-21(2), missed-21(2), missed-21(1), missed-21(1).

## Generations and selection

### Generation 1

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d01-g1-setup-completion | baseline-B | diagnosis-seeded/setup-completion | setup-completion | epsilon=300 | Taking a legal 21 inside a 300-point root band banks the clear and starts a fresh lane. diagnosis pattern missed-21/mid/none/2/covered/0/normal fired 3× on 2 decks (example seed 2111050/deck 0/turn 25), mean severity 400, rank score 1200. | -250.0 | -650.0…87.5 | pass |
| d02-g1-hold-reset | baseline-B | diagnosis-seeded/hold-reset | hold-reset | epsilon=300, anyLane=1 | A Hold that clears a short awkward lane can be worth more than the saved reset. diagnosis pattern hold-on-healthy/end/none/1/covered/0/scarce fired 1× on 1 decks (example seed 2111050/deck 0/turn 47), mean severity 200, rank score 200. | pending | — | — |

## Screened candidates (all phases)

| Candidate | Phase | Pairs | Mean Δ | 95% CI | P10 loss | <6,000 Δpp | Gain/1,000 games | Nodes/pair |
|---|---|---:|---:|---|---:|---:|---:|---:|
| d01-g1-setup-completion | screen | 8 | -250.0 | -650.0…87.5 | 215 | 0.00 | -15625.0 | 475,577 |

## Validation and confirmation

- Validation not opened (no screening candidate with a positive mean and passing guardrails).

- Confirmation set untouched (0 pairs).

## Reading this

- Screening is small and selects a parent; it is not confirmation. The validation interval uses an alpha divided by the number of screened candidates, and the confirmation interval is stricter still.
- `Gain/1,000 games` is the paired mean gain per 1,000 games played (both arms); it makes campaigns of different sizes comparable.
- A negative result is a result: the campaign records the rejected candidates and their intervals instead of silently retrying them.

## Resume

`npx tsx lab/research/discovery/cli.ts status --out lab/evidence/discovery-budget-v1`

`npx tsx lab/research/discovery/cli.ts resume --out lab/evidence/discovery-budget-v1`
