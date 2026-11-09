# Reconciliation of the reported numbers

One calculation over the saved artifacts. No result below is typed by hand.

## Continuation argmax agreement

| Orders | Same argmax (Wilson 95%) | Greedy gain | Search gain | Difference (95% CI) | Gain > 100 greedy / search |
|---|---:|---:|---:|---:|---:|
| shared | 13/32 (40.6%, 95% 25.5…57.7%) | 216.7 | 109.5 | -107.2 (-208.5…-15.0) | 40.6% / 28.1% |
| independent | 8/32 (25.0%, 95% 13.3…42.1%) | 262.9 | 277.2 | 14.4 (-87.7…118.4) | 59.4% / 59.4% |

The shared-order arm agrees on 13/32; the independent-order arm on 8/32. This is the expected direction: independent draws add sampling noise to each argmax, so agreement falls even when the policies are unchanged. Neither arm is more correct; they answer different questions. The audit must quote the design with the number.

## Sample size and minimum detectable effect

| Comparison | n | Mean | Paired SD | SE | 95% CI | MDE80 (2.8 × SE) |
|---|---:|---:|---:|---:|---:|---:|
| close-boost-4 − baseline | 400 | 22.4 | 530.2 | 26.5 | -29.9…73.4 | 74.2 |
| fixed-nodes-matched − baseline | 400 | 4.4 | 736.4 | 36.8 | -69.9…76.9 | 103.1 |
| close-boost-4 − fixed-nodes-matched | 400 | 18.0 | 618.7 | 30.9 | -40.8…81.0 | 86.6 |

| Target gain | Pairs needed (vs baseline) | Pairs needed (vs fixed control) |
|---:|---:|---:|
| 25 | 3,526 | 4,802 |
| 50 | 882 | 1,201 |
| 75 | 392 | 534 |

The earlier “about 9,000 pairs for 25 points” mixed the score-level SD with the paired SD. The fixed-control comparison needs about 4,802 pairs for a 25-point margin; the baseline comparison needs about 3,526.

- Argmax agreement is a design-dependent statistic: shared rank orders remove action-level noise, so two policies face the same futures; independent orders make each argmax noisier and agreement must fall even if both policies are unchanged.
- The 40.6% and 25.0% figures are therefore not contradictory. They are the same 32 decisions under two sampling designs, and the difference is the selection noise the estimator audit measures.
- Required pairs use the paired SD of the relevant comparison, not the SD of the score level. Sizing from a score SD overstates the requirement by roughly 3x here.
