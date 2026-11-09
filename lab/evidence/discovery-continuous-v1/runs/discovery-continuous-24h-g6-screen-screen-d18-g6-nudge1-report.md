# Paired experiment — d18-g6-nudge1 vs baseline-B

Plan **discovery-continuous-24h-g6-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:35:01.144Z.

- Candidate: d18-g6-nudge1 · setup-streak (epsilon=200, scoredBoost=150, holdValue=150, clogPenalty=100) (`015b03371ef3`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-1087.5** points/game (95% CI -2662.5 … 375.0, SE 839.0)
- Approximate 80%-power minimum detectable gain at this sample size: **2349.2** points/game
- Deck pairs: 2 wins / 0 ties / 6 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 7781.3 |
| SD | 1117.4 | 2289.4 |
| Median | 8900.0 | 8275.0 |
| P10 | 7660.0 | 6040.0 |
| P05 | 7555.0 | 4220.0 |
| Below 6,000 | 0.0% | 12.5% |
| 9,000+ | 50.0% | 37.5% |
| Games with a bust | 37.5% | 25.0% |
| Busts/game | 0.50 | 0.50 |
| Holds/game | 1.88 | 1.88 |
| 21s/game | 12.50 | 12.13 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 2.63 |
| Five-card rows/game | 0.88 | 0.50 |
| Five-card 21s/game | 0.75 | 0.75 |
| Perfect decks | 62.5% | 75.0% |
| Decision p50 / p95 / p99 (ms) | 2.69 / 39.4 / 540.5 | 3.90 / 33.9 / 202.7 |
| Search nodes/game | 234080 | 230916 |
| Close-decision boosts/game | 14.4 | 16.1 |
| Runtime/game (ms) | 1476 | 760 |

## Guardrails

- P10 loss: 1620.0 points (max 150) — FAIL
- Below-6,000 increase: 12.50 pp (max 1.5 pp) — FAIL

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
