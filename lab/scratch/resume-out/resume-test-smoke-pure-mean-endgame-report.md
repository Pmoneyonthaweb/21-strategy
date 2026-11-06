# Paired experiment — pure-mean-endgame vs baseline-B

Plan **resume-test** (smoke, deck role `smoke`). Generated 2026-11-06T19:41:24.741Z.

- Candidate: C2 · pure-mean exact endgame (no 9,000-target term) (`89bbdf5cba07`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **12 / 12** — complete
- Paired mean difference: **141.7** points/game (95% CI 0.0 … 425.0, SE 141.7)
- Deck pairs: 1 wins / 11 ties / 0 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8700.0 | 8841.7 |
| SD | 899.2 | 895.7 |
| Median | 8475.0 | 8575.0 |
| P10 | 7765.0 | 7800.0 |
| P05 | 7637.5 | 7637.5 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 33.3% | 41.7% |
| Games with a bust | 0.0% | 0.0% |
| Busts/game | 0.00 | 0.00 |
| Holds/game | 1.67 | 1.67 |
| 21s/game | 13.67 | 13.67 |
| 777s/game | 0.00 | 0.00 |
| Five-card rows/game | 0.92 | 0.83 |
| Five-card 21s/game | 0.33 | 0.42 |
| Perfect decks | 100.0% | 100.0% |
| Decision p50 / p95 / p99 (ms) | 4.64 / 40.6 / 2599.4 | 3.81 / 42.3 / 2614.1 |
| Runtime/game (ms) | 3338 | 3198 |

## Guardrails

- P10 loss: -35.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
