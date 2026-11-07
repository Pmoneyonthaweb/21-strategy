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
| Total bias of the sampled best (max sampled − max exact) | -112.4 |
| Pure selection inflation (max sampled − sampled(exact best)) | 29.1 |
| **Regret of following the sampler's argmax** | 21.9 |
| … p90 / max of that regret | 92.3 / 370.2 |
| Exact regret of the engine's move (mean / p90) | 3.7 / 0.0 |
| **Best-vs-chosen interval coverage** | 92.9% |

**What is being estimated.** Each arm is the expected final score of *playing `a` and then following the fixed continuation*, not the optimal expected value. The exact column is the optimal value. The difference between them is policy error, and it is why level bias is large and negative: a one-ply greedy continuation gives up points that the exact solver keeps. This report is therefore a calibration of the estimator used for **relative** replay and diagnosis claims, not a quotient of engine strength and not an expected-score quote.

**Selection.** Two different quantities are easy to confuse. `max sampled − max exact` is the total bias of the estimated best: it mixes the continuation's policy bias with the selection effect. `max sampled − sampled(exact best)` isolates selection: by construction it cannot be negative, and it is the winner's-curse inflation of picking the best-looking arm. The honest consequence of trusting the argmax is `regret of following the sampler's argmax`, the exact points actually given up. Read that, not the raw gap.

**What the intervals cover.** The per-action interval is `sampled mean ± 1.96 × SE` for the *policy* value with the fixed continuation. It does not cover the optimal value, so per-action coverage below 95% is expected and is not by itself a bug. The decision-relevant interval is the paired **best-vs-chosen** difference reported in the last row, because every replay and screening claim in this lab is that difference. Its coverage is the number to read.

**Earlier-game calibration is unresolved.** The exact solver only covers the last 12 cards, so this check cannot measure absolute error before that. A separate `validate-continuation` run compares the greedy continuation with a stronger search continuation on the same earlier positions; that measures *policy sensitivity*, not truth. No earlier-game point estimate should be treated as calibrated until a stronger reference exists.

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
