# Paired experiment — d05-g2-tighten vs baseline-B

Plan **discovery-continuous-24h-g2-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:32:09.306Z.

- Candidate: d05-g2-tighten · setup-completion (epsilon=50) (`4d4ca33f7de7`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-206.3** points/game (95% CI -556.3 … 0.0, SE 173.3)
- Approximate 80%-power minimum detectable gain at this sample size: **485.3** points/game
- Deck pairs: 0 wins / 6 ties / 2 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8662.5 |
| SD | 1117.4 | 1338.6 |
| Median | 8900.0 | 8900.0 |
| P10 | 7660.0 | 7165.0 |
| P05 | 7555.0 | 6832.5 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 50.0% | 50.0% |
| Games with a bust | 37.5% | 37.5% |
| Busts/game | 0.50 | 0.50 |
| Holds/game | 1.88 | 1.88 |
| 21s/game | 12.50 | 12.50 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 2.75 |
| Five-card rows/game | 0.88 | 0.75 |
| Five-card 21s/game | 0.75 | 0.88 |
| Perfect decks | 62.5% | 62.5% |
| Decision p50 / p95 / p99 (ms) | 2.39 / 34.4 / 490.0 | 2.59 / 33.3 / 386.9 |
| Search nodes/game | 234080 | 239225 |
| Close-decision boosts/game | 14.4 | 14.1 |
| Runtime/game (ms) | 1356 | 1044 |

## Guardrails

- P10 loss: 495.0 points (max 150) — FAIL
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
