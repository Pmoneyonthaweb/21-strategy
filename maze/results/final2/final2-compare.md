# optimal vs optimal@m=maze-lin-v1c – 5000 decks (maze-final2, set sha256 e16c8871669b0746…, decks 0–4999)

Result file(s) `maze/results/final2/merged.json` · commit df12476 · 4 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,782 | 8,841 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 7,050 | 7,150 |
| Standard deviation | 1,333 | 1,308 |
| Minimum / maximum | 400 / 12,650 | 800 / 13,300 |
| Games ≥ 9,000 | 50.2 % | 51.6 % |
| Deck completion | 99.0 % | 99.2 % |
| Perfect (no-bust) games | 77.4 % | 79.1 % |
| Busts / game (forced · avoidable) | 0.29 (0.29 · 0.00) | 0.27 (0.27 · 0.00) |
| Holds used / game | 1.78 | 1.74 |
| Longest streak (avg) | 2.85 | 2.86 |
| ms per decision, per-game mean: p50 / p95 | 50.7 / 189.8 | 57.8 / 200.9 |
| Slowest single decision (ms) | 5,209 | 5,739 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 58.8, 95 % bootstrap interval [28.1, 91.0] (10,000 resamples) · median 0.0 · new higher on 1845, tied 1387, lower 1768 of 5000 decks.
Low tail: decks below 6,000 – old 126, new 113.
