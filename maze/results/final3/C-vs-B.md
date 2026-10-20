# optimal@m=maze-lin-v1c vs optimal@m=maze-lin-v2a – 1000 decks (maze-final3, set sha256 8b80a013e2d11887…, decks 0–999)

Result file(s) `maze/results/final3/merged.json` · commit 871a177 · 4 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,858 | 8,868 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 7,200 | 7,245 |
| Standard deviation | 1,302 | 1,280 |
| Minimum / maximum | 400 / 12,200 | 400 / 11,750 |
| Games ≥ 9,000 | 53.1 % | 52.2 % |
| Deck completion | 99.2 % | 99.2 % |
| Perfect (no-bust) games | 79.2 % | 80.4 % |
| Busts / game (forced · avoidable) | 0.27 (0.27 · 0.00) | 0.26 (0.26 · 0.00) |
| Holds used / game | 1.75 | 1.71 |
| Longest streak (avg) | 2.86 | 2.85 |
| ms per decision, per-game mean: p50 / p95 | 70.2 / 231.1 | 65.6 / 220.0 |
| Slowest single decision (ms) | 6,991 | 6,718 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 9.8, 95 % bootstrap interval [-48.0, 68.6] (10,000 resamples) · median 0.0 · new higher on 281, tied 429, lower 290 of 1000 decks.
Low tail: decks below 6,000 – old 22, new 16.
