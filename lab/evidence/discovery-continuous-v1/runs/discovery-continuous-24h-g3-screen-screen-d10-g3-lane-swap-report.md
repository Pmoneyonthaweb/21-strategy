# Paired experiment — d10-g3-lane-swap vs baseline-B

Plan **discovery-continuous-24h-g3-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:32:33.629Z.

- Candidate: d10-g3-lane-swap · hold-reset (epsilon=50, anyLane=1) (`6e9408a8e7db`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-18.8** points/game (95% CI -475.0 … 437.5, SE 253.0)
- Approximate 80%-power minimum detectable gain at this sample size: **708.4** points/game
- Deck pairs: 2 wins / 3 ties / 3 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8850.0 |
| SD | 1117.4 | 875.1 |
| Median | 8900.0 | 8725.0 |
| P10 | 7660.0 | 7975.0 |
| P05 | 7555.0 | 7712.5 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 37.5% |
| Games with a bust | 37.5% | 37.5% |
| Busts/game | 0.50 | 0.38 |
| Holds/game | 1.88 | 2.00 |
| 21s/game | 12.50 | 12.50 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 2.75 |
| Five-card rows/game | 0.88 | 0.75 |
| Five-card 21s/game | 0.75 | 1.00 |
| Perfect decks | 62.5% | 62.5% |
| Decision p50 / p95 / p99 (ms) | 2.46 / 34.5 / 495.3 | 2.41 / 33.4 / 281.2 |
| Search nodes/game | 234080 | 229794 |
| Close-decision boosts/game | 14.4 | 14.3 |
| Runtime/game (ms) | 1364 | 1211 |

## Guardrails

- P10 loss: -315.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
