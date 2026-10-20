# optimal@m=maze-lin-v1c vs optimal@m=maze-lin-v2b – 400 decks (maze-dev2, set sha256 57545aaf7d499028…, decks 0–399)

Result file(s) `maze/results/dev/maze-lin-v1c-dev2-400-t1.json + maze/results/dev/maze-lin-v2b-dev2-400-t1.json` · commit 56a53d7 · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,781 | 8,862 |
| Median score | 9,000 | 9,025 |
| 10th percentile | 7,000 | 7,200 |
| Standard deviation | 1,399 | 1,268 |
| Minimum / maximum | 800 / 11,800 | 800 / 12,300 |
| Games ≥ 9,000 | 52.0 % | 52.3 % |
| Deck completion | 99.0 % | 99.3 % |
| Perfect (no-bust) games | 78.5 % | 80.8 % |
| Busts / game (forced · avoidable) | 0.29 (0.29 · 0.00) | 0.24 (0.24 · 0.00) |
| Holds used / game | 1.75 | 1.70 |
| Longest streak (avg) | 2.85 | 2.81 |
| ms per decision, per-game mean: p50 / p95 | 71.1 / 224.0 | 64.9 / 206.8 |
| Slowest single decision (ms) | 6,175 | 5,480 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 81.0, 95 % bootstrap interval [-16.8, 183.8] (10,000 resamples) · median 0.0 · new higher on 117, tied 189, lower 94 of 400 decks.
Low tail: decks below 6,000 – old 11, new 5.
