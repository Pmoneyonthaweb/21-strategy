# Paired experiment — hold-reset-300 vs baseline-B

Plan **decision-lab-v1** (screen, deck role `tuning`). Generated 2026-11-06T20:08:01.624Z.

- Candidate: C1 · hold-reset within 300 points (weak-lane Hold preference) (`873da2e4a366`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **-51.5** points/game (95% CI -154.4 … 52.5, SE 53.2)
- Approximate 80%-power minimum detectable gain at this sample size: **149.0** points/game
- Deck pairs: 102 wins / 187 ties / 111 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8807.0 | 8755.5 |
| SD | 1410.7 | 1341.5 |
| Median | 9050.0 | 9000.0 |
| P10 | 7145.0 | 7090.0 |
| P05 | 6450.0 | 6400.0 |
| Below 6,000 | 2.5% | 2.3% |
| 9,000+ | 53.5% | 51.5% |
| Games with a bust | 20.5% | 22.5% |
| Busts/game | 0.28 | 0.30 |
| Holds/game | 1.73 | 1.86 |
| 21s/game | 13.21 | 13.04 |
| 777s/game | 0.04 | 0.04 |
| Mean longest scoring streak | 2.86 | 2.84 |
| Five-card rows/game | 0.74 | 0.78 |
| Five-card 21s/game | 0.64 | 0.68 |
| Perfect decks | 79.5% | 77.5% |
| Decision p50 / p95 / p99 (ms) | 3.63 / 45.5 / 2742.9 | 3.74 / 45.0 / 2568.2 |
| Runtime/game (ms) | 3436 | 3050 |

## Guardrails

- P10 loss: 55.0 points (max 150) — PASS
- Below-6,000 increase: -0.25 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
