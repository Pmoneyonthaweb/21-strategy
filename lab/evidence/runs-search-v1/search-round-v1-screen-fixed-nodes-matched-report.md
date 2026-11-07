# Paired experiment — fixed-nodes-matched vs baseline-B

Plan **search-round-v1** (screen, deck role `search-tuning`). Generated 2026-11-07T20:51:43.194Z.

- Candidate: C4c · fixed node budget matched to C4 average, no close boost (`fa1baa8e3d78`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **4.4** points/game (95% CI -69.9 … 76.9, SE 36.8)
- Approximate 80%-power minimum detectable gain at this sample size: **103.1** points/game
- Deck pairs: 63 wins / 284 ties / 53 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8871.3 | 8875.6 |
| SD | 1269.0 | 1290.4 |
| Median | 9000.0 | 9000.0 |
| P10 | 7150.0 | 7200.0 |
| P05 | 6800.0 | 6800.0 |
| Below 6,000 | 1.8% | 1.8% |
| 9,000+ | 51.5% | 50.5% |
| Games with a bust | 21.3% | 21.8% |
| Busts/game | 0.29 | 0.29 |
| Holds/game | 1.75 | 1.75 |
| 21s/game | 13.29 | 13.26 |
| 777s/game | 0.04 | 0.04 |
| Mean longest scoring streak | 2.88 | 2.88 |
| Five-card rows/game | 0.71 | 0.70 |
| Five-card 21s/game | 0.67 | 0.70 |
| Perfect decks | 78.8% | 78.3% |
| Decision p50 / p95 / p99 (ms) | 4.49 / 59.3 / 3371.6 | 11.21 / 121.6 / 3375.0 |
| Search nodes/game | 222262 | 442236 |
| Close-decision boosts/game | 15.2 | 0.0 |
| Runtime/game (ms) | 4158 | 4744 |

## Guardrails

- P10 loss: -50.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
