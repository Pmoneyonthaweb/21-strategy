# optimal vs optimal@m=maze-lin-v1a – 400 decks (maze-dev, set sha256 efa875149ee9809f…, decks 0–399)

Result file(s) `maze/results/dev/optimal-dev400-t1.json + maze/results/dev/maze-lin-v1a-dev400-t1.json` · commit b32f08c · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,745 | 8,761 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 6,950 | 6,950 |
| Standard deviation | 1,331 | 1,384 |
| Minimum / maximum | 800 / 12,000 | 800 / 11,650 |
| Games ≥ 9,000 | 51.0 % | 52.8 % |
| Deck completion | 99.5 % | 98.5 % |
| Perfect (no-bust) games | 75.3 % | 77.5 % |
| Busts / game (forced · avoidable) | 0.33 (0.33 · 0.00) | 0.30 (0.30 · 0.00) |
| Holds used / game | 1.81 | 1.74 |
| Longest streak (avg) | 2.83 | 2.83 |
| ms per decision, per-game mean: p50 / p95 | 50.0 / 199.9 | 60.8 / 213.1 |
| Slowest single decision (ms) | 5,052 | 5,397 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 16.6, 95 % bootstrap interval [-111.1, 142.4] (10,000 resamples) · median 0.0 · new higher on 173, tied 54, lower 173 of 400 decks.
Low tail: decks below 6,000 – old 14, new 15.
