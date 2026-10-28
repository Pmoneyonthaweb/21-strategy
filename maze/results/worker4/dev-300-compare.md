# optimal@m=maze-lin-v1c vs optimal@m=maze-lin-v1c-w4 – 300 decks (maze-worker4-dev, set sha256 47306dc8644f3d0d…, decks 0–299)

Result file(s) `maze/results/worker4/dev-300.json` · commit 90390a9 · 4 threads · AMD Ryzen 5 5600X 6-Core Processor              · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,835 | 8,834 |
| Median score | 8,900 | 9,000 |
| 10th percentile | 7,245 | 6,950 |
| Standard deviation | 1,296 | 1,432 |
| Minimum / maximum | 2,400 / 12,050 | 1,600 / 12,450 |
| Games ≥ 9,000 | 48.3 % | 51.0 % |
| Deck completion | 99.3 % | 99.0 % |
| Perfect (no-bust) games | 77.7 % | 75.7 % |
| Busts / game (forced · avoidable) | 0.28 (0.28 · 0.00) | 0.31 (0.31 · 0.00) |
| Holds used / game | 1.78 | 1.77 |
| Longest streak (avg) | 2.89 | 2.89 |
| ms per decision, per-game mean: p50 / p95 | 46.6 / 175.5 | 51.9 / 154.1 |
| Slowest single decision (ms) | 4,092 | 3,687 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean -0.8, 95 % bootstrap interval [-105.3, 99.0] (10,000 resamples) · median 0.0 · new higher on 67, tied 178, lower 55 of 300 decks.
Low tail: decks below 6,000 – old 5, new 7.
