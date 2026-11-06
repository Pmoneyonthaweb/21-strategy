# Paired experiment — setup-completion-300 vs baseline-B

Plan **setup-round-v1** (screen, deck role `setup-tuning`). Generated 2026-11-06T21:28:05.384Z.

- Candidate: S1 · take a legal 21 inside the 300-point search band (`b6fadcadbb13`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **-79.0** points/game (95% CI -151.0 … -3.5, SE 37.0)
- Approximate 80%-power minimum detectable gain at this sample size: **103.5** points/game
- Deck pairs: 90 wins / 135 ties / 175 losses
- Decision: **NEGATIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8931.4 | 8852.4 |
| SD | 1212.4 | 1175.8 |
| Median | 9050.0 | 9000.0 |
| P10 | 7245.0 | 7345.0 |
| P05 | 6897.5 | 6850.0 |
| Below 6,000 | 0.5% | 1.0% |
| 9,000+ | 55.0% | 54.0% |
| Games with a bust | 17.3% | 15.8% |
| Busts/game | 0.21 | 0.19 |
| Holds/game | 1.75 | 1.55 |
| 21s/game | 13.37 | 13.70 |
| 777s/game | 0.03 | 0.04 |
| Mean longest scoring streak | 2.89 | 2.81 |
| Five-card rows/game | 0.79 | 0.70 |
| Five-card 21s/game | 0.60 | 0.57 |
| Perfect decks | 82.8% | 84.3% |
| Decision p50 / p95 / p99 (ms) | 4.37 / 56.2 / 3240.8 | 4.44 / 55.3 / 3263.0 |
| Runtime/game (ms) | 4037 | 4099 |

## Guardrails

- P10 loss: -100.0 points (max 150) — PASS
- Below-6,000 increase: 0.50 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
