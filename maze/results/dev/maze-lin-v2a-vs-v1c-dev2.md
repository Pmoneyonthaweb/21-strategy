# optimal@m=maze-lin-v1c vs optimal@m=maze-lin-v2a – 400 decks (maze-dev2, set sha256 57545aaf7d499028…, decks 0–399)

Result file(s) `maze/results/dev/maze-lin-v1c-dev2-400-t1.json + maze/results/dev/maze-lin-v2a-dev2-400-t1.json` · commit 56a53d7 · 1 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,781 | 8,927 |
| Median score | 9,000 | 9,050 |
| 10th percentile | 7,000 | 7,390 |
| Standard deviation | 1,399 | 1,215 |
| Minimum / maximum | 800 / 11,800 | 800 / 12,300 |
| Games ≥ 9,000 | 52.0 % | 53.3 % |
| Deck completion | 99.0 % | 99.5 % |
| Perfect (no-bust) games | 78.5 % | 82.3 % |
| Busts / game (forced · avoidable) | 0.29 (0.29 · 0.00) | 0.23 (0.23 · 0.00) |
| Holds used / game | 1.75 | 1.70 |
| Longest streak (avg) | 2.85 | 2.85 |
| ms per decision, per-game mean: p50 / p95 | 71.1 / 224.0 | 66.4 / 219.1 |
| Slowest single decision (ms) | 6,175 | 5,879 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 146.3, 95 % bootstrap interval [50.5, 245.0] (10,000 resamples) · median 0.0 · new higher on 133, tied 168, lower 99 of 400 decks.
Low tail: decks below 6,000 – old 11, new 4.
