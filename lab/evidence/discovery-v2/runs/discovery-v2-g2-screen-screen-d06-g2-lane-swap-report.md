# Paired experiment — d06-g2-lane-swap vs baseline-B

Plan **discovery-v2-g2-screen** (screen, deck role `discover-development`). Generated 2026-11-07T21:40:25.283Z.

- Candidate: d06-g2-lane-swap · hold-reset (epsilon=150, anyLane=1) (`58d40b5f4e2a`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **16 / 16** — complete
- Paired mean difference: **-506.3** points/game (95% CI -1356.3 … 215.6, SE 415.4)
- Approximate 80%-power minimum detectable gain at this sample size: **1163.1** points/game
- Deck pairs: 5 wins / 2 ties / 9 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8996.9 | 8490.6 |
| SD | 1001.7 | 1897.2 |
| Median | 9150.0 | 8700.0 |
| P10 | 7600.0 | 7400.0 |
| P05 | 7437.5 | 6112.5 |
| Below 6,000 | 0.0% | 6.3% |
| 9,000+ | 56.3% | 43.8% |
| Games with a bust | 31.3% | 37.5% |
| Busts/game | 0.38 | 0.50 |
| Holds/game | 1.81 | 2.00 |
| 21s/game | 13.13 | 12.69 |
| 777s/game | 0.06 | 0.00 |
| Mean longest scoring streak | 2.94 | 2.75 |
| Five-card rows/game | 0.75 | 0.50 |
| Five-card 21s/game | 0.69 | 0.88 |
| Perfect decks | 68.8% | 62.5% |
| Decision p50 / p95 / p99 (ms) | 2.96 / 40.1 / 2549.7 | 2.86 / 38.7 / 780.1 |
| Search nodes/game | 229056 | 221509 |
| Close-decision boosts/game | 14.3 | 13.9 |
| Runtime/game (ms) | 2636 | 1627 |

## Guardrails

- P10 loss: 200.0 points (max 150) — FAIL
- Below-6,000 increase: 6.25 pp (max 1.5 pp) — FAIL

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
