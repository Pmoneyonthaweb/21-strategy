# Paired experiment — hold-any-300 vs baseline-B

Plan **decision-lab-v1** (screen, deck role `tuning`). Generated 2026-11-06T19:56:35.845Z.

- Candidate: C1b · any-lane hold-reset within 300 points (`a2a9c0c631f3`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **400 / 400** — complete
- Paired mean difference: **-356.4** points/game (95% CI -498.4 … -205.1, SE 74.6)
- Deck pairs: 128 wins / 40 ties / 232 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8807.0 | 8450.6 |
| SD | 1410.7 | 1335.7 |
| Median | 9050.0 | 8600.0 |
| P10 | 7145.0 | 6700.0 |
| P05 | 6450.0 | 6100.0 |
| Below 6,000 | 2.5% | 4.8% |
| 9,000+ | 53.5% | 39.0% |
| Games with a bust | 20.5% | 36.3% |
| Busts/game | 0.28 | 0.48 |
| Holds/game | 1.73 | 1.98 |
| 21s/game | 13.21 | 12.94 |
| 777s/game | 0.04 | 0.03 |
| Five-card rows/game | 0.74 | 0.81 |
| Five-card 21s/game | 0.64 | 0.64 |
| Perfect decks | 79.5% | 63.7% |
| Decision p50 / p95 / p99 (ms) | 3.83 / 47.5 / 2966.0 | 3.49 / 46.4 / 1490.2 |
| Runtime/game (ms) | 3603 | 2277 |

## Guardrails

- P10 loss: 445.0 points (max 150) — FAIL
- Below-6,000 increase: 2.25 pp (max 1.5 pp) — FAIL

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
