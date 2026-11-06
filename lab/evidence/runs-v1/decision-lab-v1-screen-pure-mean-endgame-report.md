# Paired experiment — pure-mean-endgame vs baseline-B

Plan **decision-lab-v1** (screen, deck role `tuning`). Generated 2026-11-06T20:20:47.533Z.

- Candidate: C2 · pure-mean exact endgame (no 9,000-target term) (`89bbdf5cba07`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **2.1** points/game (95% CI -16.4 … 21.6, SE 9.7)
- Approximate 80%-power minimum detectable gain at this sample size: **27.0** points/game
- Deck pairs: 23 wins / 356 ties / 21 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8807.0 | 8809.1 |
| SD | 1410.7 | 1412.4 |
| Median | 9050.0 | 9050.0 |
| P10 | 7145.0 | 7145.0 |
| P05 | 6450.0 | 6450.0 |
| Below 6,000 | 2.5% | 2.5% |
| 9,000+ | 53.5% | 52.3% |
| Games with a bust | 20.5% | 20.8% |
| Busts/game | 0.28 | 0.28 |
| Holds/game | 1.73 | 1.74 |
| 21s/game | 13.21 | 13.26 |
| 777s/game | 0.04 | 0.03 |
| Mean longest scoring streak | 2.86 | 2.85 |
| Five-card rows/game | 0.74 | 0.74 |
| Five-card 21s/game | 0.64 | 0.61 |
| Perfect decks | 79.5% | 79.3% |
| Decision p50 / p95 / p99 (ms) | 4.16 / 51.8 / 3104.8 | 3.97 / 51.2 / 3107.6 |
| Runtime/game (ms) | 3848 | 3427 |

## Guardrails

- P10 loss: 0.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
