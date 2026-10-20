# optimal@m=maze-lin-v1c vs optimal@m=maze-lin-v2a – 5000 decks (maze-final2, set sha256 e16c8871669b0746…, decks 0–4999)

Result file(s) `maze/results/final2/merged.json + maze/results/dev-final2/v2a/merged.json` · commit df12476 · 4 threads · Intel(R) Xeon(R) Processor @ 2.10GHz · rules r130489e2. Untimed score benchmark (no game clock); latency below is simulator decision time.

| metric | old | new |
|---|---|---|
| Mean score | 8,841 | 8,852 |
| Median score | 9,000 | 9,000 |
| 10th percentile | 7,150 | 7,150 |
| Standard deviation | 1,308 | 1,296 |
| Minimum / maximum | 800 / 13,300 | 400 / 13,050 |
| Games ≥ 9,000 | 51.6 % | 52.1 % |
| Deck completion | 99.2 % | 99.3 % |
| Perfect (no-bust) games | 79.1 % | 79.2 % |
| Busts / game (forced · avoidable) | 0.27 (0.27 · 0.00) | 0.27 (0.27 · 0.00) |
| Holds used / game | 1.74 | 1.73 |
| Longest streak (avg) | 2.86 | 2.87 |
| ms per decision, per-game mean: p50 / p95 | 57.8 / 200.9 | 62.8 / 217.2 |
| Slowest single decision (ms) | 5,739 | 8,014 |
| Depth-0 fallbacks / game · failed games | 0.00 · 0 | 0.00 · 0 |

**Paired difference (new − old):** mean 10.8, 95 % bootstrap interval [-16.7, 37.7] (10,000 resamples) · median 0.0 · new higher on 1459, tied 2145, lower 1396 of 5000 decks.
Low tail: decks below 6,000 – old 113, new 110.
