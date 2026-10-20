# optimal@m=maze-lin-v1c vs optimal@m=maze-rep113-v2 – 400 decks (maze-dev2, set sha256 57545aaf7d499028…, decks 0–399)

Result file(s) `maze/results/dev/maze-lin-v1c-dev2-400-t1.json + maze/results/dev/maze-rep113-v2-dev2-400-t1.json` · commit 56a53d7 · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,781 | 8,777 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 7,000 | 7,000 |
| Standard deviation | 1,399 | 1,405 |
| Minimum / maximum | 800 / 11,800 | 800 / 11,800 |
| Games ≥ 9,000 | 52.0 % | 50.5 % |
| Deck completion | 99.0 % | 99.0 % |
| Perfect (no-bust) games | 78.5 % | 78.3 % |
| Busts / game (forced · avoidable) | 0.29 (0.29 · 0.00) | 0.29 (0.29 · 0.00) |
| Holds used / game | 1.75 | 1.74 |
| Longest streak (avg) | 2.85 | 2.84 |
| ms per decision, per-game mean: p50 / p95 | 71.1 / 224.0 | 72.8 / 208.4 |
| Slowest single decision (ms) | 6,175 | 4,487 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean -4.3, 95 % bootstrap interval [-29.5, 21.6] (10,000 resamples) · median 0.0 · new higher on 16, tied 360, lower 24 of 400 decks.
Low tail: decks below 6,000 – old 11, new 12.
