# Paired experiment — d02-g1-hold-reset vs baseline-B

Plan **discovery-continuous-24h-g1-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:31:56.997Z.

- Candidate: d02-g1-hold-reset · hold-reset (epsilon=300, anyLane=1) (`99f38d3a7495`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-593.8** points/game (95% CI -881.3 … -337.5, SE 148.6)
- Approximate 80%-power minimum detectable gain at this sample size: **416.2** points/game
- Deck pairs: 0 wins / 0 ties / 8 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8275.0 |
| SD | 1117.4 | 902.8 |
| Median | 8900.0 | 8325.0 |
| P10 | 7660.0 | 7320.0 |
| P05 | 7555.0 | 7285.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 12.5% |
| Games with a bust | 37.5% | 50.0% |
| Busts/game | 0.50 | 0.75 |
| Holds/game | 1.88 | 2.00 |
| 21s/game | 12.50 | 12.00 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 2.75 |
| Five-card rows/game | 0.88 | 0.75 |
| Five-card 21s/game | 0.75 | 1.00 |
| Perfect decks | 62.5% | 50.0% |
| Decision p50 / p95 / p99 (ms) | 2.52 / 34.7 / 489.4 | 1.63 / 33.6 / 347.9 |
| Search nodes/game | 234080 | 215042 |
| Close-decision boosts/game | 14.4 | 12.9 |
| Runtime/game (ms) | 1354 | 758 |

## Guardrails

- P10 loss: 340.0 points (max 150) — FAIL
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
