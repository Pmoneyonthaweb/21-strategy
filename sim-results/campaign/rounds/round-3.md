## Round 3: safeall@nodes=32000+holdsPly=2
Hypothesis: In the no-bust engine s weakest games both STAYs are gone before the first forced bust (weakest 10 %: 2.00 STAYs used, only forced busts, first bust around card 35). The search considers every STAY only at the first reply (innerHoldsMaxPly 1); deeper in the tree it assumes a STAY is used only when forced, so it undervalues keeping a STAY for later. Searching every STAY at the second reply ply as well should improve STAY timing and cut forced busts.
Change: SearchConfig.innerHoldsMaxPly 1 -> 2; everything else = the round-2 candidate safeall@nodes=32000

|  | candidate | current best (p4) | baseline (p4) |
|---|---|---|---|
| games (technical failures) | 2000 (0) | 2000 (0) | 2000 (0) |
| mean (95 % CI) | 8,818 (8,758 … 8,876) | 8,809 (8,754 … 8,864) | 8,809 (8,754 … 8,864) |
| median | 8,925 | 8,900 | 8,900 |
| P10 / P90 | 7,200 / 10,300 | 7,200 / 10,300 | 7,200 / 10,300 |
| zero-bust games (95 % CI) | 78.0 % (76.1 % … 79.8 %) | 74.0 % (72.0 % … 75.8 %) | 74.0 % (72.0 % … 75.8 %) |
| busts / game | 0.284 | 0.413 | 0.413 |
| ≥ 8,750 / ≥ 9,500 | 58.1 % / 31.3 % | 56.3 % / 28.9 % | 56.3 % / 28.9 % |
| avoidable / forced busts (total) | 0 / 568 | 400 / 427 | 400 / 427 |
| decision latency p50 / p95 / p99 / max (ms) | 21 / 359 / 452 / 1016444 | 6.25 / 58 / 75 / 232 | 6.25 / 58 / 75 / 232 |

Paired vs current best (2000 games): +8.3 (95 % CI -37.6 … +53.3) · W/T/L 694/635/671
Paired vs baseline: +8.3 (95 % CI -37.5 … +53.1) · W/T/L 694/635/671
  dev-r3: mean 8,859 · vs best +6.0 (-57.0 … +68.6) · vs baseline +6.0
  validation: mean 8,776 · vs best +10.5 (-55.3 … +77.4) · vs baseline +10.5

Legality: 2000 candidate games replayed through the app's game engine – 0 problem(s)

**Decision: rejected** – average vs current best not supported: +8.3 (95 % CI -37.6 … +53.3)
Elapsed 159 min of 360; plateau counter 3/3; STOP: plateau: 3 consecutive rounds without an accepted improvement
