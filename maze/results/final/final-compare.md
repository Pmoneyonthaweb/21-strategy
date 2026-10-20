# optimal vs optimal@m=maze-lin-v1c – 1000 decks (maze-final, set sha256 75f8da6bdb47808d…, decks 0–999)

Result file(s) `maze/results/final/final.json` · commit c7e2195 · 3 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,800 | 8,850 |
| Median score | 9,050 | 9,050 |
| 10th percentile | 7,045 | 7,200 |
| Standard deviation | 1,333 | 1,357 |
| Minimum / maximum | 800 / 12,400 | 800 / 12,200 |
| Games ≥ 9,000 | 51.2 % | 53.2 % |
| Deck completion | 99.1 % | 98.7 % |
| Perfect (no-bust) games | 78.5 % | 80.9 % |
| Busts / game (forced · avoidable) | 0.28 (0.28 · 0.00) | 0.26 (0.26 · 0.00) |
| Holds used / game | 1.81 | 1.75 |
| Longest streak (avg) | 2.85 | 2.82 |
| ms per decision, per-game mean: p50 / p95 | 52.0 / 203.7 | 66.2 / 224.9 |
| Slowest single decision (ms) | 5,210 | 5,640 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 49.8, 95 % bootstrap interval [-23.9, 118.7] (10,000 resamples) · median 0.0 · new higher on 403, tied 255, lower 342 of 1000 decks.
Low tail: decks below 6,000 – old 14, new 18.
