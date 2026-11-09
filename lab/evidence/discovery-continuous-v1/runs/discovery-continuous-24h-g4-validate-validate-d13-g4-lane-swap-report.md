# Paired experiment — d13-g4-lane-swap vs baseline-B

Plan **discovery-continuous-24h-g4-validate** (validate, deck role `discover-validation`). Generated 2026-11-09T02:34:11.391Z.

- Candidate: d13-g4-lane-swap · hold-defer (epsilon=50) (`bcd9a5d5f567`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **20 / 20** — complete
- Paired mean difference: **0.0** points/game (95% CI 0.0 … 0.0, SE 0.0)
- Approximate 80%-power minimum detectable gain at this sample size: **0.0** points/game
- Deck pairs: 0 wins / 20 ties / 0 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8460.0 | 8460.0 |
| SD | 1731.5 | 1731.5 |
| Median | 8975.0 | 8975.0 |
| P10 | 6260.0 | 6260.0 |
| P05 | 5755.0 | 5755.0 |
| Below 6,000 | 10.0% | 10.0% |
| 9,000+ | 50.0% | 50.0% |
| Games with a bust | 25.0% | 25.0% |
| Busts/game | 0.40 | 0.40 |
| Holds/game | 1.70 | 1.65 |
| 21s/game | 13.00 | 13.00 |
| 777s/game | 0.05 | 0.05 |
| Mean longest scoring streak | 2.70 | 2.70 |
| Five-card rows/game | 0.60 | 0.60 |
| Five-card 21s/game | 0.65 | 0.65 |
| Perfect decks | 75.0% | 75.0% |
| Decision p50 / p95 / p99 (ms) | 2.96 / 34.8 / 2197.2 | 2.82 / 34.2 / 2196.2 |
| Search nodes/game | 225960 | 225960 |
| Close-decision boosts/game | 14.8 | 14.8 |
| Runtime/game (ms) | 2757 | 2744 |

## Guardrails

- P10 loss: 0.0 points (max 300) — PASS
- Below-6,000 increase: 0.00 pp (max 0.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
