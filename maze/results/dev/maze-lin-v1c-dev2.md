# optimal vs optimal@m=maze-lin-v1c – 400 decks (maze-dev2, set sha256 57545aaf7d499028…, decks 0–399)

Result file(s) `maze/results/dev/optimal-dev2-400-t1.json + maze/results/dev/maze-lin-v1c-dev2-400-t1.json` · commit 924d279 · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,728 | 8,781 |
| Median score | 8,900 | 9,000 |
| 10th percentile | 7,045 | 7,000 |
| Standard deviation | 1,323 | 1,399 |
| Minimum / maximum | 800 / 11,800 | 800 / 11,800 |
| Games ≥ 9,000 | 48.5 % | 52.0 % |
| Deck completion | 99.3 % | 99.0 % |
| Perfect (no-bust) games | 76.0 % | 78.5 % |
| Busts / game (forced · avoidable) | 0.30 (0.30 · 0.00) | 0.29 (0.29 · 0.00) |
| Holds used / game | 1.75 | 1.75 |
| Longest streak (avg) | 2.83 | 2.85 |
| ms per decision, per-game mean: p50 / p95 | 63.9 / 226.1 | 71.1 / 224.0 |
| Slowest single decision (ms) | 5,052 | 6,175 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 53.0, 95 % bootstrap interval [-45.9, 150.0] (10,000 resamples) · median 0.0 · new higher on 161, tied 112, lower 127 of 400 decks.
Low tail: decks below 6,000 – old 7, new 11.
