# Paired experiment — hold-reset-300 vs baseline-B

Plan **decision-lab-v1** (smoke, deck role `smoke`). Generated 2026-11-06T19:43:04.704Z.

- Candidate: C1 · hold-reset within 300 points (weak-lane Hold preference) (`873da2e4a366`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **20 / 20** — complete
- Paired mean difference: **12.5** points/game (95% CI -255.0 … 285.0, SE 139.2)
- Deck pairs: 4 wins / 13 ties / 3 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8640.0 | 8652.5 |
| SD | 1011.5 | 1181.9 |
| Median | 8575.0 | 8400.0 |
| P10 | 7440.0 | 7395.0 |
| P05 | 6895.0 | 6895.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 35.0% | 35.0% |
| Games with a bust | 10.0% | 15.0% |
| Busts/game | 0.15 | 0.20 |
| Holds/game | 1.75 | 1.85 |
| 21s/game | 13.20 | 13.20 |
| 777s/game | 0.05 | 0.05 |
| Five-card rows/game | 1.10 | 1.10 |
| Five-card 21s/game | 0.30 | 0.35 |
| Perfect decks | 90.0% | 85.0% |
| Decision p50 / p95 / p99 (ms) | 3.13 / 37.3 / 2224.8 | 2.93 / 35.4 / 2063.3 |
| Runtime/game (ms) | 2896 | 2351 |

## Guardrails

- P10 loss: 45.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
