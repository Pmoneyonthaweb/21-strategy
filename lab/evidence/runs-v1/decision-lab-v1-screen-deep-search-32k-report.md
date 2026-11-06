# Paired experiment — deep-search-32k vs baseline-B

Plan **decision-lab-v1** (screen, deck role `tuning`). Generated 2026-11-06T20:42:03.273Z.

- Candidate: C3 · 32k-node search + close boost 4 (compute test) (`1513da57f957`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **57.6** points/game (95% CI -37.3 … 151.1, SE 47.4)
- Approximate 80%-power minimum detectable gain at this sample size: **132.9** points/game
- Deck pairs: 132 wins / 148 ties / 120 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8807.0 | 8864.6 |
| SD | 1410.7 | 1455.6 |
| Median | 9050.0 | 9050.0 |
| P10 | 7145.0 | 7200.0 |
| P05 | 6450.0 | 6397.5 |
| Below 6,000 | 2.5% | 2.3% |
| 9,000+ | 53.5% | 56.5% |
| Games with a bust | 20.5% | 19.8% |
| Busts/game | 0.28 | 0.28 |
| Holds/game | 1.73 | 1.74 |
| 21s/game | 13.21 | 13.23 |
| 777s/game | 0.04 | 0.03 |
| Mean longest scoring streak | 2.86 | 2.90 |
| Five-card rows/game | 0.74 | 0.76 |
| Five-card 21s/game | 0.64 | 0.61 |
| Perfect decks | 79.5% | 80.3% |
| Decision p50 / p95 / p99 (ms) | 4.62 / 56.9 / 3393.0 | 18.63 / 632.2 / 3437.3 |
| Runtime/game (ms) | 4176 | 8261 |

## Guardrails

- P10 loss: -55.0 points (max 150) — PASS
- Below-6,000 increase: -0.25 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
