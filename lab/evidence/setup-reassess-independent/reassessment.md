# Decision reassessment

Seed **2111020** index **22** turn **16** — card T, 36 left, score 1200, streak 1, Holds 2.

Board [1] 3   [2] 2 2 7   [3] 9 8   [4] —

Engine chose **T → col 4**. Reassessed completion **T → col 2** (regular-21).
Engine root gap 0.0 points (its own search values).
Reassessed action is 38.1 points below the search max — inside a 300-point root band.

greedy: **556.8** (95% 454.3 … 659.3; range 368.8 … 771.9).
search: **393.7** (95% 180.4 … 607.1; range 166.7 … 689.6).

### Greedy continuation (8 seeds × 64 continuations)

| Sample seed | Target | Chosen | Advantage | Paired SE |
|---:|---:|---:|---:|---:|
| 20261107 | 8168.8 | 7677.3 | 491.4 | 189.0 |
| 20261208 | 8077.3 | 7708.6 | 368.8 | 213.5 |
| 20261309 | 8305.5 | 7538.3 | 767.2 | 238.7 |
| 20261410 | 8203.9 | 7600.0 | 603.9 | 191.7 |
| 20261511 | 8216.4 | 7785.9 | 430.5 | 179.0 |
| 20261612 | 8144.5 | 7618.0 | 526.6 | 191.6 |
| 20261713 | 8093.0 | 7321.1 | 771.9 | 202.9 |
| 20261814 | 8200.0 | 7705.5 | 494.5 | 238.6 |
| **across seeds** | | | **556.8** | SD 147.9 |

### Search continuation (4 seeds × 24 continuations)

| Sample seed | Target | Chosen | Advantage | Paired SE |
|---:|---:|---:|---:|---:|
| 20261107 | 8854.2 | 8475.0 | 379.2 | 252.4 |
| 20261208 | 8962.5 | 8272.9 | 689.6 | 256.6 |
| 20261309 | 8597.9 | 8431.3 | 166.7 | 282.2 |
| 20261410 | 8660.4 | 8320.8 | 339.6 | 285.6 |
| **across seeds** | | | **393.7** | SD 217.7 |

## Reading this

Orders: **independent** per action (fresh rank orders for each action).

- The across-seed interval is the honest local uncertainty: each seed draws fresh without-replacement orders.
- `search` replaces the one-ply greedy continuation with the production search at 300 nodes. If the advantage shrinks, the original number was partly policy error.
- With `independent` orders the per-sample SE is the unpaired combination, so it is larger than the shared-order SE by construction.
- Neither arm sees the recorded deck suffix. This is not hindsight and it does not prove what would have happened.
