# optimal@m=maze-lin-v1c vs optimal@m=maze-rep113-v2 – 400 decks (maze-dev, set sha256 efa875149ee9809f…, decks 0–399)

Result file(s) `maze/results/dev/maze-lin-v1c-dev400-t1.json + maze/results/dev/maze-rep113-v2-dev400-t1.json` · commit 56a53d7 · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,840 | 8,830 |
| Median score | 9,025 | 9,050 |
| 10th percentile | 7,245 | 7,200 |
| Standard deviation | 1,347 | 1,331 |
| Minimum / maximum | 800 / 11,750 | 800 / 11,550 |
| Games ≥ 9,000 | 53.5 % | 54.3 % |
| Deck completion | 98.8 % | 99.0 % |
| Perfect (no-bust) games | 78.8 % | 78.5 % |
| Busts / game (forced · avoidable) | 0.28 (0.28 · 0.00) | 0.28 (0.28 · 0.00) |
| Holds used / game | 1.74 | 1.73 |
| Longest streak (avg) | 2.89 | 2.87 |
| ms per decision, per-game mean: p50 / p95 | 59.4 / 207.3 | 63.3 / 188.0 |
| Slowest single decision (ms) | 5,427 | 4,423 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean -9.8, 95 % bootstrap interval [-38.8, 18.1] (10,000 resamples) · median 0.0 · new higher on 20, tied 360, lower 20 of 400 decks.
Low tail: decks below 6,000 – old 11, new 10.
