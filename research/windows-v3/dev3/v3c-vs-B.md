# optimal@m=maze-lin-v3c − optimal@m=maze-lin-v1c on maze-dev3 (2000 decks, set a88449bea678bee8…)

| metric | optimal@m=maze-lin-v1c | optimal@m=maze-lin-v3c |
|---|---|---|
| Mean | 8846.5 | 8885.1 |
| Median | 9050.0 | 9050.0 |
| P10 (linear / nearest-rank) | 7150.0 / 7150 | 7295.0 / 7250 |
| SD · min · max | 1319.0 · 0 · 12150 | 1303.3 · 0 · 12450 |
| Games < 6,000 | 46 (2.30 %) | 37 (1.85 %) |
| Games ≥ 9,000 | 53.85 % | 54.35 % |
| Perfect (no bust) | 79.75 % | 81.00 % |
| Completed | 99.00 % | 99.05 % |
| Busts / game (forced) · avoidable total | 0.27 (0.27) · 0 | 0.25 (0.25) · 0 |
| Holds / game | 1.73 | 1.72 |
| Failed · fallbacks | 0 · 0 | 0 · 0 |
| Simulator ms / decision · max decision ms | 56.19 · 3477.8 | 57.70 · 4149.3 |

**Paired (new − old):** mean 38.6, 95 % bootstrap [-8.0, 86.3] (SE 24.5, per-deck SD 1094.5) · median 0.0 · higher 638 / tied 735 / lower 627.
Below-6,000 increase -0.45 pp [-1.10, 0.20] · Perfect difference 1.25 pp [-0.20, 2.70] · ≥ 9,000 difference 0.50 pp [-1.50, 2.50].

| criterion (PLAN §8) | value | verdict |
|---|---|---|
| 1. mean difference 95 % interval entirely above 0 | [-8.0, 86.3] | FAIL |
| 2. 0 avoidable busts, 0 failed games (new) | 0 · 0 | PASS (invalid moves: verifyReplays.ts) |
| 3. P10 ≥ old P10 − 100 | 7295.0 vs 7150.0 − 100 | PASS |
| 4. upper bound of the below-6,000 increase ≤ 0.5 pp | 0.20 pp | PASS |
| 5. lower bound of the Perfect difference ≥ −1 pp | -0.20 pp | PASS |

**All five: NOT all passed.**
