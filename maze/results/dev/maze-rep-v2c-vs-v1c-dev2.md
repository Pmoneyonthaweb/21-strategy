# optimal@m=maze-lin-v1c vs optimal@m=maze-rep-v2c – 400 decks (maze-dev2, set sha256 57545aaf7d499028…, decks 0–399)

Result file(s) `maze/results/dev/maze-lin-v1c-dev2-400-t1.json + maze/results/dev/maze-rep-v2c-dev2-400-t1.json` · commit 56a53d7 · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,781 | 8,831 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 7,000 | 7,150 |
| Standard deviation | 1,399 | 1,273 |
| Minimum / maximum | 800 / 11,800 | 800 / 12,300 |
| Games ≥ 9,000 | 52.0 % | 51.5 % |
| Deck completion | 99.0 % | 99.3 % |
| Perfect (no-bust) games | 78.5 % | 80.5 % |
| Busts / game (forced · avoidable) | 0.29 (0.29 · 0.00) | 0.25 (0.25 · 0.00) |
| Holds used / game | 1.75 | 1.71 |
| Longest streak (avg) | 2.85 | 2.81 |
| ms per decision, per-game mean: p50 / p95 | 71.1 / 224.0 | 76.7 / 225.6 |
| Slowest single decision (ms) | 6,175 | 6,045 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 49.5, 95 % bootstrap interval [-50.5, 155.5] (10,000 resamples) · median 0.0 · new higher on 122, tied 175, lower 103 of 400 decks.
Low tail: decks below 6,000 – old 11, new 6.
