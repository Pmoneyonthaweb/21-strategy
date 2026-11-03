# optimal vs optimal@m=maze-pilot-v0 – 400 decks (maze-dev, set sha256 efa875149ee9809f…, decks 0–399)

Result file(s) `maze/results/dev/optimal-dev400-t1.json + maze/results/dev/maze-pilot-v0-dev400-t1.json` · commit b32f08c · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,745 | 8,680 |
| Median score | 9,000 | 8,900 |
| 10th percentile | 6,950 | 6,950 |
| Standard deviation | 1,331 | 1,242 |
| Minimum / maximum | 800 / 12,000 | 1,850 / 11,650 |
| Games ≥ 9,000 | 51.0 % | 47.5 % |
| Deck completion | 99.5 % | 99.3 % |
| Perfect (no-bust) games | 75.3 % | 78.3 % |
| Busts / game (forced · avoidable) | 0.33 (0.33 · 0.00) | 0.30 (0.30 · 0.00) |
| Holds used / game | 1.81 | 1.79 |
| Longest streak (avg) | 2.83 | 2.81 |
| ms per decision, per-game mean: p50 / p95 | 50.0 / 199.9 | 58.7 / 201.5 |
| Slowest single decision (ms) | 5,052 | 4,897 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean -64.9, 95 % bootstrap interval [-204.5, 79.9] (10,000 resamples) · median -25.0 · new higher on 175, tied 25, lower 200 of 400 decks.
Low tail: decks below 6,000 – old 14, new 5.
