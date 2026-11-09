# Paired experiment — d15-g4-five-chase vs baseline-B

Plan **discovery-continuous-24h-g4-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:33:13.720Z.

- Candidate: d15-g4-five-chase · five-chase (epsilon=100) (`a42e917781be`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **0.0** points/game (95% CI 0.0 … 0.0, SE 0.0)
- Approximate 80%-power minimum detectable gain at this sample size: **0.0** points/game
- Deck pairs: 0 wins / 8 ties / 0 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8868.8 |
| SD | 1117.4 | 1117.4 |
| Median | 8900.0 | 8900.0 |
| P10 | 7660.0 | 7660.0 |
| P05 | 7555.0 | 7555.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 50.0% |
| Games with a bust | 37.5% | 37.5% |
| Busts/game | 0.50 | 0.50 |
| Holds/game | 1.88 | 1.88 |
| 21s/game | 12.50 | 12.50 |
| 777s/game | 0.13 | 0.13 |
| Mean longest scoring streak | 2.75 | 2.75 |
| Five-card rows/game | 0.88 | 0.88 |
| Five-card 21s/game | 0.75 | 0.75 |
| Perfect decks | 62.5% | 62.5% |
| Decision p50 / p95 / p99 (ms) | 2.59 / 34.9 / 494.4 | 2.50 / 34.4 / 467.7 |
| Search nodes/game | 234080 | 234080 |
| Close-decision boosts/game | 14.4 | 14.4 |
| Runtime/game (ms) | 1346 | 1312 |

## Guardrails

- P10 loss: 0.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
