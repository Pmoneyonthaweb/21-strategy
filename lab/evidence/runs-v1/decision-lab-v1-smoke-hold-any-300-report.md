# Paired experiment — hold-any-300 vs baseline-B

Plan **decision-lab-v1** (smoke, deck role `smoke`). Generated 2026-11-06T19:44:07.943Z.

- Candidate: C1b · any-lane hold-reset within 300 points (`a2a9c0c631f3`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **20 / 20** — complete
- Paired mean difference: **202.5** points/game (95% CI -247.5 … 645.0, SE 237.7)
- Deck pairs: 10 wins / 3 ties / 7 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 25)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8640.0 | 8842.5 |
| SD | 1011.5 | 1301.8 |
| Median | 8575.0 | 9000.0 |
| P10 | 7440.0 | 7000.0 |
| P05 | 6895.0 | 6990.0 |
| Below 6,000 | 0.0% | 0.0% |
| 9,000+ | 35.0% | 50.0% |
| Games with a bust | 10.0% | 30.0% |
| Busts/game | 0.15 | 0.40 |
| Holds/game | 1.75 | 1.95 |
| 21s/game | 13.20 | 12.80 |
| 777s/game | 0.05 | 0.05 |
| Five-card rows/game | 1.10 | 0.85 |
| Five-card 21s/game | 0.30 | 0.80 |
| Perfect decks | 90.0% | 70.0% |
| Decision p50 / p95 / p99 (ms) | 3.17 / 39.3 / 2217.9 | 2.50 / 34.6 / 1616.8 |
| Runtime/game (ms) | 2937 | 1900 |

## Guardrails

- P10 loss: 440.0 points (max 150) — FAIL
- Below-6,000 increase: 0.00 pp (max 1.5 pp) — PASS

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
