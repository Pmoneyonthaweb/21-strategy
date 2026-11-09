# Paired experiment — d01-g1-setup-completion vs baseline-B

Plan **discovery-v1-g1-screen** (screen, deck role `discover-development`). Generated 2026-11-07T21:28:02.884Z.

- Candidate: d01-g1-setup-completion · setup-completion (epsilon=150) (`366822904b05`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **16 / 16** — complete
- Paired mean difference: **-246.9** points/game (95% CI -581.3 … 62.5, SE 170.8)
- Approximate 80%-power minimum detectable gain at this sample size: **478.1** points/game
- Deck pairs: 3 wins / 7 ties / 6 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8996.9 | 8750.0 |
| SD | 1001.7 | 1065.1 |
| Median | 9150.0 | 8950.0 |
| P10 | 7600.0 | 7550.0 |
| P05 | 7437.5 | 7175.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 56.3% | 50.0% |
| Games with a bust | 31.3% | 31.3% |
| Busts/game | 0.38 | 0.38 |
| Holds/game | 1.81 | 1.75 |
| 21s/game | 13.13 | 13.31 |
| 777s/game | 0.06 | 0.00 |
| Mean longest scoring streak | 2.94 | 2.88 |
| Five-card rows/game | 0.75 | 0.69 |
| Five-card 21s/game | 0.69 | 0.69 |
| Perfect decks | 68.8% | 68.8% |
| Decision p50 / p95 / p99 (ms) | 2.62 / 36.0 / 2414.5 | 2.66 / 37.6 / 901.8 |
| Search nodes/game | 229056 | 233896 |
| Close-decision boosts/game | 14.3 | 14.3 |
| Runtime/game (ms) | 2474 | 1914 |

## Guardrails

- P10 loss: 50.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
