# Paired experiment — d16-g5-interaction vs baseline-B

Plan **discovery-continuous-24h-g5-screen** (screen, deck role `discover-development`). Generated 2026-11-09T02:34:39.070Z.

- Candidate: d16-g5-interaction · setup-streak (epsilon=50, scoredBoost=350, holdValue=350, clogPenalty=200) (`98117e511096`)
- Baseline: B · optimal-8 search + maze-lin-v1c (frozen reference) (`95126ced9cac`)
- Pairs: **8 / 8** — complete
- Paired mean difference: **-775.0** points/game (95% CI -2137.5 … 506.3, SE 721.1)
- Approximate 80%-power minimum detectable gain at this sample size: **2019.1** points/game
- Deck pairs: 3 wins / 0 ties / 5 losses
- Decision: **GUARDRAIL_FAIL** (predeclared minimum gain 0)

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean score | 8868.8 | 8093.8 |
| SD | 1117.4 | 2214.6 |
| Median | 8900.0 | 8850.0 |
| P10 | 7660.0 | 5190.0 |
| P05 | 7555.0 | 4595.0 |
| Below 6,000 | 0.0% | 25.0% |
| 9,000+ | 50.0% | 50.0% |
| Games with a bust | 37.5% | 37.5% |
| Busts/game | 0.50 | 0.63 |
| Holds/game | 1.88 | 1.88 |
| 21s/game | 12.50 | 12.25 |
| 777s/game | 0.13 | 0.00 |
| Mean longest scoring streak | 2.75 | 2.63 |
| Five-card rows/game | 0.88 | 0.75 |
| Five-card 21s/game | 0.75 | 0.63 |
| Perfect decks | 62.5% | 62.5% |
| Decision p50 / p95 / p99 (ms) | 2.57 / 36.1 / 502.3 | 3.46 / 35.9 / 472.7 |
| Search nodes/game | 234080 | 236682 |
| Close-decision boosts/game | 14.4 | 16.0 |
| Runtime/game (ms) | 1389 | 1573 |

## Guardrails

- P10 loss: 2470.0 points (max 150) — FAIL
- Below-6,000 increase: 25.00 pp (max 1.5 pp) — FAIL

## Notes

- Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.
- The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.
- The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.
- Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.
