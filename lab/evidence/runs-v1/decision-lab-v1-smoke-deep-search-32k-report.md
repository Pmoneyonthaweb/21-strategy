# Paired experiment — deep-search-32k vs baseline-B

Plan **decision-lab-v1** (smoke, deck role `smoke`). Generated 2026-11-06T19:45:54.878Z.

- Candidate: C3 · 32k-node search + close boost 4 (compute test) (`1513da57f957`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **20 / 20** — complete
- Paired mean difference: **377.5** points/game (95% CI 110.0 … 685.0, SE 152.7)
- Deck pairs: 9 wins / 8 ties / 3 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8640.0 | 9017.5 |
| SD | 1011.5 | 1258.2 |
| Median | 8575.0 | 9225.0 |
| P10 | 7440.0 | 7260.0 |
| P05 | 6895.0 | 6875.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 35.0% | 55.0% |
| Games with a bust | 10.0% | 15.0% |
| Busts/game | 0.15 | 0.20 |
| Holds/game | 1.75 | 1.55 |
| 21s/game | 13.20 | 13.55 |
| 777s/game | 0.05 | 0.05 |
| Five-card rows/game | 1.10 | 0.85 |
| Five-card 21s/game | 0.30 | 0.45 |
| Perfect decks | 90.0% | 85.0% |
| Decision p50 / p95 / p99 (ms) | 3.48 / 40.5 / 2330.7 | 12.97 / 430.4 / 2361.0 |
| Runtime/game (ms) | 2970 | 5730 |

## Guardrails

- P10 loss: 180.0 points (max 150) — FAIL
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
