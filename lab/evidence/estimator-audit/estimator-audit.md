# Replay estimator audit

Source **lab/evidence/sampler-check/sampler-check.json** (generated 2026-11-07T20:36:26.043Z), 266 endgame decisions, 5248 action pairs (4901 with a nonzero exact difference).

| Quantity | Value |
|---|---:|
| Level signed bias | -158.4 |
| Level MAE / RMSE | 166.7 / 269.2 |
| Per-action 95% interval coverage | 58.0% |
| **Paired action-difference signed bias** | **7.8** |
| **Paired action-difference MAE / RMSE** | **164.8 / 246.2** |
| Paired action-difference p90 absolute error | 416.6 |
| Pairwise sign agreement | 88.3% |
| Mean Kendall tau per decision | 0.832 |
| Decisions ranked exactly | 63.9% |
| Top-1 agreement | 79.7% |
| Mean top-two overlap | 1.78 of 2 |
| Exact top gap / sampled top gap | 377.6 / 398.8 |
| Gap inflation | 21.3 |
| **Selection inflation** | **29.1** |
| Decisions where the sampled best is not the exact best (inflation > 0) | 20.3% |
| Sampler-argmax regret mean / p90 / max | 21.9 / 89.9 / 370.2 |
| Decisions with sampler regret > 100 / > 300 | 9.8% / 1.1% |
| Engine move regret (mean) | 3.7 |
| Paired best-vs-chosen interval coverage | 92.9% |

## Reading this

- A pair error is the sampled version of "A beats B by X" minus the exact version of the same quantity.
- Sign agreement above 0.5 means the sampler ranks actions better than chance; it does not make a single pair significant.
- Mean inflation > 0 is the winner's curse: the maximum of noisy action estimates is optimistic even when every action is unbiased.
- Regret is measured against the optimal value, so it includes continuation-policy error; it is an upper bound on what better ranking alone can recover.
