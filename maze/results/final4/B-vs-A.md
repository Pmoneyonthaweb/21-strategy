# optimal vs optimal@m=maze-lin-v1c – 5000 decks (maze-final4, set sha256 616f21a4cb443487…, decks 0–4999)

Result file(s) `maze/results/final4/merged.json` · commit af78877 · 4 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,805 | 8,858 |
| Median score | 9,000 | 9,050 |
| 10th percentile | 7,100 | 7,150 |
| Standard deviation | 1,336 | 1,292 |
| Minimum / maximum | 0 / 12,750 | 0 / 12,750 |
| Games ≥ 9,000 | 52.0 % | 53.5 % |
| Deck completion | 99.0 % | 99.3 % |
| Perfect (no-bust) games | 77.5 % | 79.2 % |
| Busts / game (forced · avoidable) | 0.30 (0.30 · 0.00) | 0.27 (0.27 · 0.00) |
| Holds used / game | 1.79 | 1.74 |
| Longest streak (avg) | 2.85 | 2.88 |
| ms per decision, per-game mean: p50 / p95 | 55.5 / 197.6 | 64.5 / 212.0 |
| Slowest single decision (ms) | 6,441 | 6,383 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 53.2, 95 % bootstrap interval [22.0, 85.0] (10,000 resamples) · median 0.0 · new higher on 1851, tied 1351, lower 1798 of 5000 decks.
Low tail: decks below 6,000 – old 112, new 102.
