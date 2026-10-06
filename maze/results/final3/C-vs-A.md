# optimal vs optimal@m=maze-lin-v2a – 1000 decks (maze-final3, set sha256 8b80a013e2d11887…, decks 0–999)

Result file(s) `maze/results/final3/merged.json` · commit 871a177 · 4 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,845 | 8,868 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 7,150 | 7,245 |
| Standard deviation | 1,331 | 1,280 |
| Minimum / maximum | 400 / 12,000 | 400 / 11,750 |
| Games ≥ 9,000 | 52.6 % | 52.2 % |
| Deck completion | 99.3 % | 99.2 % |
| Perfect (no-bust) games | 77.7 % | 80.4 % |
| Busts / game (forced · avoidable) | 0.28 (0.28 · 0.00) | 0.26 (0.26 · 0.00) |
| Holds used / game | 1.79 | 1.71 |
| Longest streak (avg) | 2.88 | 2.85 |
| ms per decision, per-game mean: p50 / p95 | 60.5 / 226.2 | 65.6 / 220.0 |
| Slowest single decision (ms) | 7,968 | 6,718 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 22.9, 95 % bootstrap interval [-55.0, 101.8] (10,000 resamples) · median 0.0 · new higher on 400, tied 177, lower 423 of 1000 decks.
Low tail: decks below 6,000 – old 16, new 16.
