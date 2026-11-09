# Paired experiment — d14-g5-tighten vs baseline-B

Plan **discovery-continuous-24h-g5-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:34:25.903Z.

- Candidate: d14-g5-tighten · hold-defer (epsilon=150) (`5d8fab6050b0`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-187.5** points/game (95% CI -568.8 … 37.5, SE 183.4)
- Approximate 80%-power minimum detectable gain at this sample size: **513.5** points/game
- Deck pairs: 1 wins / 5 ties / 2 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8681.3 |
| SD | 1117.4 | 893.6 |
| Median | 8900.0 | 8950.0 |
| P10 | 7660.0 | 7660.0 |
| P05 | 7555.0 | 7555.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 50.0% |
| Games with a bust | 37.5% | 25.0% |
| Busts/game | 0.50 | 0.38 |
| Holds/game | 1.88 | 1.63 |
| 21s/game | 12.50 | 12.50 |
| 777s/game | 0.13 | 0.13 |
| Mean longest scoring streak | 2.75 | 2.75 |
| Five-card rows/game | 0.88 | 0.88 |
| Five-card 21s/game | 0.75 | 0.75 |
| Perfect decks | 62.5% | 75.0% |
| Decision p50 / p95 / p99 (ms) | 2.48 / 36.7 / 492.8 | 2.56 / 35.5 / 700.2 |
| Search nodes/game | 234080 | 243885 |
| Close-decision boosts/game | 14.4 | 15.0 |
| Runtime/game (ms) | 1383 | 1486 |

## Guardrails

- P10 loss: 0.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
