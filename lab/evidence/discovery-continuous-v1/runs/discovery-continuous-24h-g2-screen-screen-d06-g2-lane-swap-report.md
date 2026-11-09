# Paired experiment — d06-g2-lane-swap vs baseline-B

Plan **discovery-continuous-24h-g2-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:32:19.510Z.

- Candidate: d06-g2-lane-swap · hold-reset (epsilon=150, anyLane=1) (`58d40b5f4e2a`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-806.3** points/game (95% CI -2175.0 … 118.8, SE 660.9)
- Approximate 80%-power minimum detectable gain at this sample size: **1850.6** points/game
- Deck pairs: 1 wins / 1 ties / 6 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8062.5 |
| SD | 1117.4 | 2500.0 |
| Median | 8900.0 | 8700.0 |
| P10 | 7660.0 | 5855.0 |
| P05 | 7555.0 | 4052.5 |
| Below 6,000 | 0.0% | 12.5% |
| 9,000+ | 50.0% | 37.5% |
| Games with a bust | 37.5% | 50.0% |
| Busts/game | 0.50 | 0.75 |
| Holds/game | 1.88 | 2.00 |
| 21s/game | 12.50 | 11.75 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 2.63 |
| Five-card rows/game | 0.88 | 0.38 |
| Five-card 21s/game | 0.75 | 1.13 |
| Perfect decks | 62.5% | 50.0% |
| Decision p50 / p95 / p99 (ms) | 2.56 / 34.3 / 490.2 | 2.46 / 34.5 / 184.9 |
| Search nodes/game | 234080 | 227294 |
| Close-decision boosts/game | 14.4 | 13.8 |
| Runtime/game (ms) | 1346 | 750 |

## Guardrails

- P10 loss: 1805.0 points (max 150) — FAIL
- Below-6,000 increase: 12.50 pp (max 1.5 pp) — FAIL

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
