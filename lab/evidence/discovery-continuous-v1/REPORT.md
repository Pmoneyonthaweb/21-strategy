# Discovery campaign discovery-continuous-24h

Status **stopped**, phase **screen**, 8/2400 generations, mode **continuous**.
Spent **296 games** and **69,956,967 search nodes** of explicit limits: 90000 games, 22,000,000,000 search nodes, 24.0 h wall clock, 1024 MB stored.


No candidate passed independent confirmation.

## Identity

- campaign `discovery-continuous-24h`, seed `2111071`, config hash `4434c63c4c9749a2`
- source identity v2 `bfb54ff470aef029`, rules `r130489e2`, discovery code `281379fc29ddc6ee`
- RNG: counter `7` (mutation seeds are derived from campaign seed + generation + counter), next candidate sequence `23`

## Resources and progress

- storage: 1.0 MB of a 1024 MB limit
- elapsed: 0.08 h of a 24.0 h limit
- best screen: `d13-g4-lane-swap` 18.8 (generation 4); last improvement generation 4; stagnant generations 3; duplicate genomes rejected 11
- families generated: setup:8, hold:5, five-card:1
- no progress warning

## Search space

Switches and their parameters: setup-completion(epsilon); setup-flex(epsilon); setup-streak(epsilon, scoredBoost, holdValue, clogPenalty); hold-reset(epsilon, anyLane); hold-defer(epsilon); streak-guard(epsilon, minStreak); five-chase(epsilon); close-boost(boost, closeGap); fixed-nodes(nodeBudget).

Bounds: epsilon ∈ [50, 1200] step 50; scoredBoost ∈ [0, 800] step 50; holdValue ∈ [0, 600] step 50; clogPenalty ∈ [0, 400] step 50; boost ∈ [2, 8] step 1; closeGap ∈ [50, 300] step 25; minStreak ∈ [1, 4] step 1; anyLane ∈ [0, 1] step 1; nodeBudget ∈ [8000, 50000] step 1000.
Every generated genome is clamped into these bounds and validated, so the space is finite. Mutations are derived from the measured winner only; there is no random global search.

## Diagnosis

`lab/evidence/discovery-continuous-v1/diagnosis/diagnosis.json` — 406 actionable decisions; top patterns: missed-21(5), missed-21(3), missed-21(2), missed-21(2), missed-21(1).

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

### Generation 4

Parent **d10-g3-lane-swap** screened -18.8 (95% -493.9…425.0). generation 3 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d13-g4-lane-swap | d10-g3-lane-swap | refine/hold-scope-swap | hold-defer | epsilon=50 | The parent d10-g3-lane-swap screened -18.8 (95% CI -493.9…425.0); swap the Hold scope to test whether the lane restriction was the mechanism. | 18.8 | 0.0…56.3 | pass |
| d15-g4-five-chase | d10-g3-lane-swap | refine/five-card-crossover | five-chase | epsilon=100 | Test a five-card-clear preference after the parent d10-g3-lane-swap screened -18.8 (95% CI -493.9…425.0), in case the setup family was the wrong target. | 0.0 | 0.0…0.0 | pass |

Winner: **d13-g4-lane-swap**. winner by screening mean: d13-g4-lane-swap (18.8); guardrails pass

### Generation 5

Parent **d13-g4-lane-swap** screened 18.8 (95% 0.0…56.3). generation 4 winner by screening mean; positive, so the band is widened and weights amplified.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d14-g5-tighten | d13-g4-lane-swap | refine/epsilon-widen | hold-defer | epsilon=150 | The parent d13-g4-lane-swap screened +18.8 (95% CI 0.0…56.3), so the band was wide enough to help and is widened from 50 to 150. | -187.5 | -568.8…37.5 | pass |
| d16-g5-interaction | d13-g4-lane-swap | refine/setup-streak-crossover | setup-streak | epsilon=50, scoredBoost=350, holdValue=350, clogPenalty=200 | Cross the parent d13-g4-lane-swap screened +18.8 (95% CI 0.0…56.3) into the setup × streak × Hold interaction. The parent gained, so the interaction gets a comparable band and stronger streak/Hold weights. | -775.0 | -2125.0…500.2 | FAIL |

Winner: **d14-g5-tighten**. winner by screening mean: d14-g5-tighten (-187.5); guardrails pass

### Generation 6

Parent **d14-g5-tighten** screened -187.5 (95% -568.8…37.5). generation 5 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d19-g6-interaction | d14-g5-tighten | refine/setup-streak-crossover | setup-streak | epsilon=150, scoredBoost=150, holdValue=150, clogPenalty=100 | Cross the parent d14-g5-tighten screened -187.5 (95% CI -568.8…37.5) into the setup × streak × Hold interaction. The parent lost, so the interaction is tested at a narrower band and weaker weights. | -156.3 | -1356.3…1081.3 | pass |
| d18-g6-nudge1 | d14-g5-tighten | refine/dedup-epsilon-nudge | setup-streak | epsilon=200, scoredBoost=150, holdValue=150, clogPenalty=100 | Cross the parent d14-g5-tighten screened -187.5 (95% CI -568.8…37.5) into the setup × streak × Hold interaction. The parent lost, so the interaction is tested at a narrower band and weaker weights. Nudged to avoid a duplicate genome. | -1087.5 | -2706.3…400.0 | FAIL |

Winner: **d19-g6-interaction**. winner by screening mean: d19-g6-interaction (-156.3); guardrails pass

### Generation 7

Parent **d19-g6-interaction** screened -156.3 (95% -1356.3…1081.3). generation 6 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d19-g7-tighten | d19-g6-interaction | refine/epsilon-narrow | setup-streak | epsilon=50, scoredBoost=150, holdValue=150, clogPenalty=100 | The parent d19-g6-interaction screened -156.3 (95% CI -1356.3…1081.3), so the band was too invasive and is narrowed from 150 to 50. | -775.0 | -2125.0…500.2 | FAIL |
| d20-g7-weight | d19-g6-interaction | refine/scoredBoost-damp | setup-streak | epsilon=150, scoredBoost=100, holdValue=150, clogPenalty=100 | Isolate the scoredBoost axis at 100 after the parent d19-g6-interaction screened -156.3 (95% CI -1356.3…1081.3). | -156.3 | -1356.3…1081.3 | pass |

Winner: **d20-g7-weight**. winner by screening mean: d20-g7-weight (-156.3); guardrails pass

### Generation 8

Parent **d20-g7-weight** screened -156.3 (95% -1356.3…1081.3). generation 7 winner by screening mean; non-positive, so the band is narrowed and the family crossed.

| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |
|---|---|---|---|---|---|---:|---|---|
| d21-g8-tighten | d20-g7-weight | refine/epsilon-narrow | setup-streak | epsilon=50, scoredBoost=100, holdValue=150, clogPenalty=100 | The parent d20-g7-weight screened -156.3 (95% CI -1356.3…1081.3), so the band was too invasive and is narrowed from 150 to 50. | -775.0 | -2125.0…500.2 | FAIL |
| d22-g8-weight | d20-g7-weight | refine/scoredBoost-damp | setup-streak | epsilon=150, scoredBoost=50, holdValue=150, clogPenalty=100 | Isolate the scoredBoost axis at 50 after the parent d20-g7-weight screened -156.3 (95% CI -1356.3…1081.3). | -156.3 | -1356.3…1081.3 | pass |

## Screened candidates (all phases)

| Candidate | Phase | Pairs | Mean Δ | 95% CI | P10 loss | <6,000 Δpp | Gain/1,000 games | Nodes/pair |
|---|---|---:|---:|---|---:|---:|---:|---:|
| d13-g4-lane-swap | validate | 20 | 0.0 | 0.0…0.0 | 0 | 0.00 | 0.0 | 451,921 |
| d13-g4-lane-swap | screen | 8 | 18.8 | 0.0…56.3 | 0 | 0.00 | 1171.9 | 466,101 |
| d15-g4-five-chase | screen | 8 | 0.0 | 0.0…0.0 | 0 | 0.00 | 0.0 | 468,160 |
| d10-g3-lane-swap | screen | 8 | -18.8 | -493.9…425.0 | 0 | 0.00 | -1171.9 | 463,874 |
| d01-g1-setup-completion | screen | 8 | -125.0 | -525.0…162.5 | 215 | 0.00 | -7812.5 | 473,022 |
| d19-g6-interaction | screen | 8 | -156.3 | -1356.3…1081.3 | 0 | 0.00 | -9765.6 | 504,568 |
| d20-g7-weight | screen | 8 | -156.3 | -1356.3…1081.3 | 0 | 0.00 | -9765.6 | 504,568 |
| d22-g8-weight | screen | 8 | -156.3 | -1356.3…1081.3 | 0 | 0.00 | -9765.6 | 504,568 |
| d14-g5-tighten | screen | 8 | -187.5 | -568.8…37.5 | 0 | 0.00 | -11718.8 | 477,965 |
| d05-g2-tighten | screen | 8 | -206.3 | -556.3…0.0 | 495 | 0.00 | -12890.6 | 473,305 |
| d11-g3-interaction | screen | 8 | -212.5 | -1456.3…975.0 | 215 | 0.00 | -13281.3 | 490,910 |
| d02-g1-hold-reset | screen | 8 | -593.8 | -881.3…-337.5 | 340 | 0.00 | -37109.4 | 449,122 |
| d16-g5-interaction | screen | 8 | -775.0 | -2125.0…500.2 | 2470 | 25.00 | -48437.5 | 470,762 |
| d19-g7-tighten | screen | 8 | -775.0 | -2125.0…500.2 | 2470 | 25.00 | -48437.5 | 470,762 |
| d21-g8-tighten | screen | 8 | -775.0 | -2125.0…500.2 | 2470 | 25.00 | -48437.5 | 470,762 |
| d06-g2-lane-swap | screen | 8 | -806.3 | -2181.3…125.0 | 1805 | 12.50 | -50390.6 | 461,374 |
| d18-g6-nudge1 | screen | 8 | -1087.5 | -2706.3…400.0 | 1620 | 12.50 | -67968.8 | 464,996 |

## Validation and confirmation

- Validation d13-g4-lane-swap: 0.0 (95% 0.0…0.0), alpha 0.0063, P10 loss 0, below-6,000 0.00 pp → rejected.

- Confirmation set untouched (0 pairs).

## Reading this

- Screening is small and selects a parent; it is not confirmation. The validation interval uses an alpha divided by the number of screened candidates, and the confirmation interval is stricter still.
- `Gain/1,000 games` is the paired mean gain per 1,000 games played (both arms); it makes campaigns of different sizes comparable.
- A negative result is a result: the campaign records the rejected candidates and their intervals instead of silently retrying them.

## Resume

`npx tsx lab/research/discovery/cli.ts status --out lab/evidence/discovery-continuous-v1`

`npx tsx lab/research/discovery/cli.ts resume --out lab/evidence/discovery-continuous-v1`
