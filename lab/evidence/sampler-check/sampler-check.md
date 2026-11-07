# Sampled estimates vs the exact solver

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** on 24 decks (seed 2111030); 288 endgame decisions, 1366 compared actions, 32 shared continuations. 22 decisions skipped (exact solve incomplete or fewer than two actions).

The endgame gate is the same one `analyseDecision` uses: `cards left + 1 <= 12`. Every compared action is evaluated from the same visible state by both the memoised expectimax solver and the shared without-replacement sample.

| Metric | Value |
|---|---:|
| Mean absolute error | 166.7 |
| RMSE | 269.2 |
| Bias (sampled − exact) | -158.4 |
| 95% interval coverage | 58.0% |
| Sampled-best = exact-best | 79.7% |
| Mean top-two overlap | 1.78 / 2 |
| Mean abs regret error on the engine move | 29.5 |
| Mean signed regret error | 23.3 |
| Per-action regret bias (sampled − exact) | 13.2 |
| Per-action regret MAE | 102.0 |
| Per-action regret RMSE | 170.8 |

**Level bias vs regret bias.** The first block measures the *level* of the sampled value; a fixed greedy continuation is not optimal, so levels are expected to sit below the exact optimum. Every diagnosis claim in this lab is a *difference* between actions, so the per-action regret calibration below the level table is the one that matters. The two are reported separately on purpose: a large level bias with a small regret bias means the sampler ranks actions correctly but cannot be quoted as an expected score in points.

## Where the error lives

| Group | Actions | Mean error | Mean abs error | RMSE |
|---|---:|---:|---:|---:|
| Scoring placements | 251 | -113.84 | 119.80 | 228.20 |
| Non-scoring placements | 1115 | -168.40 | 177.31 | 277.60 |
| Hold + placement | 637 | -187.40 | 195.11 | 291.67 |
| Plain placement | 729 | -133.01 | 141.96 | 247.92 |

| Cards left | Actions | Mean error | Mean abs error |
|---|---:|---:|---:|
| 8–11 | 594 | -260.6 | 266.8 |
| 5–7 | 389 | -150.5 | 163.7 |
| 3–4 | 383 | -7.8 | 14.6 |

## Reading this

- Bias > 0 means the fixed continuation makes actions look better than they are; the scored/non-scored split shows whether that bias is concentrated in cashing clears.
- A perfect sampler would have zero error, 100% best agreement and 100% interval coverage. Neither is expected: the continuation is a fixed greedy policy, not the exact optimal policy, so it carries policy error as well as sampling error.
- Interval coverage is the check that matters for replay claims: if the sampled mean is far outside its own interval relative to the exact value, a single replay win is not evidence of a general improvement.
