# optimal vs optimal@m=maze-lin-v2a – 5000 decks (maze-final4, set sha256 616f21a4cb443487…, decks 0–4999)

Result file(s) `maze/results/final4/merged.json` · commit af78877 · 4 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,805 | 8,882 |
| Median score | 9,000 | 9,050 |
| 10th percentile | 7,100 | 7,200 |
| Standard deviation | 1,336 | 1,277 |
| Minimum / maximum | 0 / 12,750 | 0 / 12,900 |
| Games ≥ 9,000 | 52.0 % | 53.9 % |
| Deck completion | 99.0 % | 99.2 % |
| Perfect (no-bust) games | 77.5 % | 79.8 % |
| Busts / game (forced · avoidable) | 0.30 (0.30 · 0.00) | 0.26 (0.26 · 0.00) |
| Holds used / game | 1.79 | 1.73 |
| Longest streak (avg) | 2.85 | 2.88 |
| ms per decision, per-game mean: p50 / p95 | 55.5 / 197.6 | 67.6 / 216.9 |
| Slowest single decision (ms) | 6,441 | 6,164 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 77.2, 95 % bootstrap interval [43.0, 113.2] (10,000 resamples) · median 0.0 · new higher on 2189, tied 786, lower 2025 of 5000 decks.
Low tail: decks below 6,000 – old 112, new 95.
