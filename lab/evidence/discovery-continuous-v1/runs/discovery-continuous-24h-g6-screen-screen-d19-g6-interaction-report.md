# Paired experiment — d19-g6-interaction vs baseline-B

Plan **discovery-continuous-24h-g6-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:34:50.069Z.

- Candidate: d19-g6-interaction · setup-streak (epsilon=150, scoredBoost=150, holdValue=150, clogPenalty=100) (`ddde98950ee4`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-156.3** points/game (95% CI -1343.9 … 1118.8, SE 659.4)
- Approximate 80%-power minimum detectable gain at this sample size: **1846.2** points/game
- Deck pairs: 3 wins / 0 ties / 5 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8712.5 |
| SD | 1117.4 | 965.0 |
| Median | 8900.0 | 8625.0 |
| P10 | 7660.0 | 7745.0 |
| P05 | 7555.0 | 7622.5 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 25.0% |
| Games with a bust | 37.5% | 12.5% |
| Busts/game | 0.50 | 0.13 |
| Holds/game | 1.88 | 1.88 |
| 21s/game | 12.50 | 13.25 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 3.00 |
| Five-card rows/game | 0.88 | 0.75 |
| Five-card 21s/game | 0.75 | 0.63 |
| Perfect decks | 62.5% | 87.5% |
| Decision p50 / p95 / p99 (ms) | 2.64 / 37.3 / 510.8 | 5.43 / 40.1 / 187.0 |
| Search nodes/game | 234080 | 270488 |
| Close-decision boosts/game | 14.4 | 14.5 |
| Runtime/game (ms) | 1418 | 1045 |

## Guardrails

- P10 loss: -85.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
