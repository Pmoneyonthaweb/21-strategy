# Paired experiment — d11-g3-interaction vs baseline-B

Plan **discovery-continuous-24h-g3-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:32:45.690Z.

- Candidate: d11-g3-interaction · setup-streak (epsilon=100, scoredBoost=150, holdValue=150, clogPenalty=100) (`0449e66f9949`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-212.5** points/game (95% CI -1425.0 … 1006.3, SE 661.5)
- Approximate 80%-power minimum detectable gain at this sample size: **1852.2** points/game
- Deck pairs: 3 wins / 0 ties / 5 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8656.3 |
| SD | 1117.4 | 1266.4 |
| Median | 8900.0 | 8625.0 |
| P10 | 7660.0 | 7445.0 |
| P05 | 7555.0 | 6972.5 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 37.5% |
| Games with a bust | 37.5% | 25.0% |
| Busts/game | 0.50 | 0.25 |
| Holds/game | 1.88 | 1.88 |
| 21s/game | 12.50 | 13.00 |
| 777s/game | 0.13 | 0.13 |
| Mean longest scoring streak | 2.75 | 3.00 |
| Five-card rows/game | 0.88 | 0.75 |
| Five-card 21s/game | 0.75 | 0.63 |
| Perfect decks | 62.5% | 75.0% |
| Decision p50 / p95 / p99 (ms) | 2.57 / 34.3 / 494.9 | 3.92 / 36.8 / 229.9 |
| Search nodes/game | 234080 | 256830 |
| Close-decision boosts/game | 14.4 | 15.8 |
| Runtime/game (ms) | 1356 | 1426 |

## Guardrails

- P10 loss: 215.0 points (max 150) — FAIL
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
