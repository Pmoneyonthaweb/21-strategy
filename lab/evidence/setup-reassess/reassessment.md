# Decision reassessment

Seed **2111020** index **22** turn **16** — card T, 36 left, score 1200, streak 1, Holds 2.

Board [1] 3   [2] 2 2 7   [3] 9 8   [4] —

Engine chose **T → col 4**. Reassessed completion **T → col 2** (regular-21).
Engine root gap 0.0 points (its own search values).
Reassessed action is 38.1 points below the search max — inside a 300-point root band.

greedy: **614.8** (95% 520.1 … 709.6; range 425.8 … 785.2).
search: **477.1** (95% 222.8 … 731.4; range 162.5 … 747.9).

### Greedy continuation (8 seeds × 64 continuations)

| Sample seed | Target | Chosen | Advantage | Paired SE |
|---:|---:|---:|---:|---:|
| 20261107 | 7991.4 | 7464.8 | 526.6 | 158.4 |
| 20261208 | 8191.4 | 7659.4 | 532.0 | 141.5 |
| 20261309 | 8286.7 | 7550.8 | 735.9 | 156.9 |
| 20261410 | 8253.9 | 7643.8 | 610.2 | 166.7 |
| 20261511 | 8000.8 | 7215.6 | 785.2 | 188.4 |
| 20261612 | 8307.0 | 7785.9 | 521.1 | 190.2 |
| 20261713 | 8012.5 | 7586.7 | 425.8 | 154.5 |
| 20261814 | 8328.9 | 7546.9 | 782.0 | 199.7 |
| **across seeds** | | | **614.8** | SD 136.7 |

### Search continuation (4 seeds × 24 continuations)

| Sample seed | Target | Chosen | Advantage | Paired SE |
|---:|---:|---:|---:|---:|
| 20261107 | 8435.4 | 8056.3 | 379.2 | 141.7 |
| 20261208 | 8743.8 | 8581.3 | 162.5 | 213.8 |
| 20261309 | 8864.6 | 8245.8 | 618.8 | 213.7 |
| 20261410 | 9016.7 | 8268.8 | 747.9 | 324.7 |
| **across seeds** | | | **477.1** | SD 259.5 |

## Reading this

- The across-seed interval is the honest local uncertainty: each seed draws fresh without-replacement orders.
- `search` replaces the one-ply greedy continuation with the production search at 300 nodes. If the advantage shrinks, the original number was partly policy error.
- Neither arm sees the recorded deck suffix. This is not hindsight and it does not prove what would have happened.
