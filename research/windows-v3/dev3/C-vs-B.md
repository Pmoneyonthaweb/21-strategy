# optimal@m=maze-lin-v2a − optimal@m=maze-lin-v1c on maze-dev3 (2000 decks, set a88449bea678bee8…)

| metric | optimal@m=maze-lin-v1c | optimal@m=maze-lin-v2a |
|---|---|---|
| Mean | 8846.5 | 8845.8 |
| Median | 9050.0 | 9050.0 |
| P10 (linear / nearest-rank) | 7150.0 / 7150 | 7150.0 / 7150 |
| SD · min · max | 1319.0 · 0 · 12150 | 1351.2 · 0 · 12450 |
| Games < 6,000 | 46 (2.30 %) | 49 (2.45 %) |
| Games ≥ 9,000 | 53.85 % | 53.70 % |
| Perfect (no bust) | 79.75 % | 80.10 % |
| Completed | 99.00 % | 98.85 % |
| Busts / game (forced) · avoidable total | 0.27 (0.27) · 0 | 0.28 (0.28) · 0 |
| Holds / game | 1.73 | 1.74 |
| Failed · fallbacks | 0 · 0 | 0 · 0 |
| Simulator ms / decision · max decision ms | 56.19 · 3477.8 | 57.05 · 3627.2 |

**Paired (new − old):** mean -0.7, 95 % bootstrap [-42.7, 41.3] (SE 21.5, per-deck SD 959.9) · median 0.0 · higher 551 / tied 851 / lower 598.
Below-6,000 increase 0.15 pp [-0.40, 0.70] · Perfect difference 0.35 pp [-1.00, 1.70] · ≥ 9,000 difference -0.15 pp [-2.05, 1.70].

| criterion (PLAN §8) | value | verdict |
|---|---|---|
| 1. mean difference 95 % interval entirely above 0 | [-42.7, 41.3] | FAIL |
| 2. 0 avoidable busts, 0 failed games (new) | 0 · 0 | PASS (invalid moves: verifyReplays.ts) |
| 3. P10 ≥ old P10 − 100 | 7150.0 vs 7150.0 − 100 | PASS |
| 4. upper bound of the below-6,000 increase ≤ 0.5 pp | 0.70 pp | FAIL |
| 5. lower bound of the Perfect difference ≥ −1 pp | -1.00 pp | PASS |

**All five: NOT all passed.**
