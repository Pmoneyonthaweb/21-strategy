# optimal@m=maze-lin-v3b − optimal@m=maze-lin-v2a on maze-dev3 (2000 decks, set a88449bea678bee8…)

| metric | optimal@m=maze-lin-v2a | optimal@m=maze-lin-v3b |
|---|---|---|
| Mean | 8845.8 | 8887.1 |
| Median | 9050.0 | 9050.0 |
| P10 (linear / nearest-rank) | 7150.0 / 7150 | 7200.0 / 7200 |
| SD · min · max | 1351.2 · 0 · 12450 | 1308.3 · 0 · 12650 |
| Games < 6,000 | 49 (2.45 %) | 37 (1.85 %) |
| Games ≥ 9,000 | 53.70 % | 54.60 % |
| Perfect (no bust) | 80.10 % | 80.85 % |
| Completed | 98.85 % | 99.05 % |
| Busts / game (forced) · avoidable total | 0.28 (0.28) · 0 | 0.25 (0.25) · 0 |
| Holds / game | 1.74 | 1.73 |
| Failed · fallbacks | 0 · 0 | 0 · 0 |
| Simulator ms / decision · max decision ms | 57.05 · 3627.2 | 57.09 · 3839.6 |

**Paired (new − old):** mean 41.3, 95 % bootstrap [8.8, 74.3] (SE 16.8, per-deck SD 750.9) · median 0.0 · higher 368 / tied 1333 / lower 299.
Below-6,000 increase -0.60 pp [-1.10, -0.10] · Perfect difference 0.75 pp [-0.20, 1.75] · ≥ 9,000 difference 0.90 pp [-0.45, 2.30].

| criterion (PLAN §8) | value | verdict |
|---|---|---|
| 1. mean difference 95 % interval entirely above 0 | [8.8, 74.3] | PASS |
| 2. 0 avoidable busts, 0 failed games (new) | 0 · 0 | PASS (invalid moves: verifyReplays.ts) |
| 3. P10 ≥ old P10 − 100 | 7200.0 vs 7150.0 − 100 | PASS |
| 4. upper bound of the below-6,000 increase ≤ 0.5 pp | -0.10 pp | PASS |
| 5. lower bound of the Perfect difference ≥ −1 pp | -0.20 pp | PASS |

**All five: PASS.**
