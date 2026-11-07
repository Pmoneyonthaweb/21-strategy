# Paired experiment — close-boost-4 vs baseline-B

Plan **search-round-v1** (screen, deck role `search-tuning`). Generated 2026-11-07T20:35:54.668Z.

- Candidate: C4 · close-decision boost 4× (production is 2× at a 100-point gap) (`634dcbdc3a86`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **22.4** points/game (95% CI -29.9 … 73.4, SE 26.5)
- Approximate 80%-power minimum detectable gain at this sample size: **74.2** points/game
- Deck pairs: 53 wins / 310 ties / 37 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8871.3 | 8893.6 |
| SD | 1269.0 | 1302.2 |
| Median | 9000.0 | 9025.0 |
| P10 | 7150.0 | 7150.0 |
| P05 | 6800.0 | 6797.5 |
| Below 6,000 | 1.8% | 2.0% |
| 9,000+ | 51.5% | 53.3% |
| Games with a bust | 21.3% | 22.0% |
| Busts/game | 0.29 | 0.30 |
| Holds/game | 1.75 | 1.74 |
| 21s/game | 13.29 | 13.28 |
| 777s/game | 0.04 | 0.04 |
| Mean longest scoring streak | 2.88 | 2.90 |
| Five-card rows/game | 0.71 | 0.71 |
| Five-card 21s/game | 0.67 | 0.67 |
| Perfect decks | 78.8% | 78.0% |
| Decision p50 / p95 / p99 (ms) | 4.14 / 55.8 / 3123.7 | 5.26 / 144.5 / 3130.7 |
| Search nodes/game | 222262 | 436114 |
| Close-decision boosts/game | 15.2 | 15.3 |
| Runtime/game (ms) | 3888 | 4382 |

## Guardrails

- P10 loss: 0.0 points (max 150) — PASS
- Below-6,000 increase: 0.25 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
