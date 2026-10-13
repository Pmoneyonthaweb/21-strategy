# optimal@m=maze-lin-v3a − optimal@m=maze-lin-v2a on maze-dev3 (2000 decks, set a88449bea678bee8…)

| metric | optimal@m=maze-lin-v2a | optimal@m=maze-lin-v3a |
|---|---|---|
| Mean | 8845.8 | 8884.5 |
| Median | 9050.0 | 9050.0 |
| P10 (linear / nearest-rank) | 7150.0 / 7150 | 7250.0 / 7250 |
| SD · min · max | 1351.2 · 0 · 12450 | 1305.8 · 0 · 12450 |
| Games < 6,000 | 49 (2.45 %) | 37 (1.85 %) |
| Games ≥ 9,000 | 53.70 % | 54.50 % |
| Perfect (no bust) | 80.10 % | 81.20 % |
| Completed | 98.85 % | 99.00 % |
| Busts / game (forced) · avoidable total | 0.28 (0.28) · 0 | 0.25 (0.25) · 0 |
| Holds / game | 1.74 | 1.71 |
| Failed · fallbacks | 0 · 0 | 0 · 0 |
| Simulator ms / decision · max decision ms | 57.05 · 3627.2 | 57.02 · 3547.6 |

**Paired (new − old):** mean 38.6, 95 % bootstrap [2.1, 75.0] (SE 18.6, per-deck SD 831.6) · median 0.0 · higher 466 / tied 1147 / lower 387.
Below-6,000 increase -0.60 pp [-1.15, -0.05] · Perfect difference 1.10 pp [0.05, 2.20] · ≥ 9,000 difference 0.80 pp [-0.75, 2.35].

| criterion (PLAN §8) | value | verdict |
|---|---|---|
| 1. mean difference 95 % interval entirely above 0 | [2.1, 75.0] | PASS |
| 2. 0 avoidable busts, 0 failed games (new) | 0 · 0 | PASS (invalid moves: verifyReplays.ts) |
| 3. P10 ≥ old P10 − 100 | 7250.0 vs 7150.0 − 100 | PASS |
| 4. upper bound of the below-6,000 increase ≤ 0.5 pp | -0.05 pp | PASS |
| 5. lower bound of the Perfect difference ≥ −1 pp | 0.05 pp | PASS |

**All five: PASS.**
