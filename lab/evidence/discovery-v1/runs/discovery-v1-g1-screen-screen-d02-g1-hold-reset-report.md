# Paired experiment — d02-g1-hold-reset vs baseline-B

Plan **discovery-v1-g1-screen** (screen, deck role `discover-development`). Generated 2026-11-07T21:28:34.951Z.

- Candidate: d02-g1-hold-reset · hold-reset (epsilon=300, anyLane=1) (`99f38d3a7495`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **16 / 16** — complete
- Paired mean difference: **-1050.0** points/game (95% CI -1640.6 … -490.6, SE 307.3)
- Approximate 80%-power minimum detectable gain at this sample size: **860.5** points/game
- Deck pairs: 2 wins / 0 ties / 14 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8996.9 | 7946.9 |
| SD | 1001.7 | 1237.4 |
| Median | 9150.0 | 7850.0 |
| P10 | 7600.0 | 6700.0 |
| P05 | 7437.5 | 6075.0 |
| Below 6,000 | 0.0% | 6.3% |
| 9,000+ | 56.3% | 18.8% |
| Games with a bust | 31.3% | 56.3% |
| Busts/game | 0.38 | 0.81 |
| Holds/game | 1.81 | 2.00 |
| 21s/game | 13.13 | 12.06 |
| 777s/game | 0.06 | 0.00 |
| Mean longest scoring streak | 2.94 | 2.50 |
| Five-card rows/game | 0.75 | 0.88 |
| Five-card 21s/game | 0.69 | 0.81 |
| Perfect decks | 68.8% | 43.8% |
| Decision p50 / p95 / p99 (ms) | 2.61 / 36.2 / 2304.7 | 1.98 / 32.7 / 268.1 |
| Search nodes/game | 229056 | 201688 |
| Close-decision boosts/game | 14.3 | 13.4 |
| Runtime/game (ms) | 2415 | 1029 |

## Guardrails

- P10 loss: 900.0 points (max 150) — FAIL
- Below-6,000 increase: 6.25 pp (max 1.5 pp) — FAIL

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
