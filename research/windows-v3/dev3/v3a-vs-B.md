# optimal@m=maze-lin-v3a − optimal@m=maze-lin-v1c on maze-dev3 (2000 decks, set a88449bea678bee8…)

| metric | optimal@m=maze-lin-v1c | optimal@m=maze-lin-v3a |
|---|---|---|
| Mean | 8846.5 | 8884.5 |
| Median | 9050.0 | 9050.0 |
| P10 (linear / nearest-rank) | 7150.0 / 7150 | 7250.0 / 7250 |
| SD · min · max | 1319.0 · 0 · 12150 | 1305.8 · 0 · 12450 |
| Games < 6,000 | 46 (2.30 %) | 37 (1.85 %) |
| Games ≥ 9,000 | 53.85 % | 54.50 % |
| Perfect (no bust) | 79.75 % | 81.20 % |
| Completed | 99.00 % | 99.00 % |
| Busts / game (forced) · avoidable total | 0.27 (0.27) · 0 | 0.25 (0.25) · 0 |
| Holds / game | 1.73 | 1.71 |
| Failed · fallbacks | 0 · 0 | 0 · 0 |
| Simulator ms / decision · max decision ms | 56.19 · 3477.8 | 57.02 · 3547.6 |

**Paired (new − old):** mean 38.0, 95 % bootstrap [-10.2, 86.7] (SE 24.8, per-deck SD 1109.0) · median 0.0 · higher 679 / tied 681 / lower 640.
Below-6,000 increase -0.45 pp [-1.10, 0.20] · Perfect difference 1.45 pp [-0.05, 2.95] · ≥ 9,000 difference 0.65 pp [-1.40, 2.70].

| criterion (PLAN §8) | value | verdict |
|---|---|---|
| 1. mean difference 95 % interval entirely above 0 | [-10.2, 86.7] | FAIL |
| 2. 0 avoidable busts, 0 failed games (new) | 0 · 0 | PASS (invalid moves: verifyReplays.ts) |
| 3. P10 ≥ old P10 − 100 | 7250.0 vs 7150.0 − 100 | PASS |
| 4. upper bound of the below-6,000 increase ≤ 0.5 pp | 0.20 pp | PASS |
| 5. lower bound of the Perfect difference ≥ −1 pp | -0.05 pp | PASS |

**All five: NOT all passed.**
