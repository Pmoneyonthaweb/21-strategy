# Paired experiment — pure-mean-endgame vs baseline-B

Plan **decision-lab-v1** (smoke, deck role `smoke`). Generated 2026-11-06T19:36:41.456Z.

- Candidate: C2 · pure-mean exact endgame (no 9,000-target term) (`89bbdf5cba07`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **20 / 20** — complete
- Paired mean difference: **85.0** points/game (95% CI 0.0 … 255.0, SE 85.0)
- Deck pairs: 1 wins / 19 ties / 0 losses
- Decision: **INCONCLUSIVE** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8640.0 | 8725.0 |
| SD | 1011.5 | 1017.4 |
| Median | 8575.0 | 8625.0 |
| P10 | 7440.0 | 7440.0 |
| P05 | 6895.0 | 6895.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 35.0% | 40.0% |
| Games with a bust | 10.0% | 10.0% |
| Busts/game | 0.15 | 0.15 |
| Holds/game | 1.75 | 1.75 |
| 21s/game | 13.20 | 13.20 |
| 777s/game | 0.05 | 0.05 |
| Five-card rows/game | 1.10 | 1.05 |
| Five-card 21s/game | 0.30 | 0.35 |
| Perfect decks | 90.0% | 90.0% |
| Decision p50 / p95 / p99 (ms) | 3.17 / 38.0 / 2439.6 | 3.06 / 37.0 / 2448.9 |
| Runtime/game (ms) | 3024 | 2951 |

## Guardrails

- P10 loss: 0.0 points (max 150) — PASS
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
