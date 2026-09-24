## Round 2: safeall@nodes=32000
Hypothesis: The no-bust engine loses points where the only non-busting options need a longer plan (when to spend a STAY, which lane to fill). Its search stops at 8,000 nodes, far inside the latency limit (p95 51 ms of 1,000 ms); four times the nodes should find better safe plans.
Change: SearchConfig.nodeBudget 8,000 -> 32,000; everything else = safeall (round-1 candidate: no-avoidable-bust rule at the root, inside the search tree and in the exact endgame)

|  | candidate | current best (p4) | baseline (p4) |
|---|---|---|---|
| games (technical failures) | 2000 (0) | 2000 (0) | 2000 (0) |
| mean (95 % CI) | 8,785 (8,724 … 8,844) | 8,761 (8,703 … 8,819) | 8,761 (8,703 … 8,819) |
| median | 8,900 | 8,850 | 8,850 |
| P10 / P90 | 7,100 / 10,300 | 7,150 / 10,250 | 7,150 / 10,250 |
| zero-bust games (95 % CI) | 76.8 % (74.9 % … 78.6 %) | 73.0 % (71.0 % … 75.0 %) | 73.0 % (71.0 % … 75.0 %) |
| busts / game | 0.308 | 0.435 | 0.435 |
| ≥ 8,750 / ≥ 9,500 | 57.3 % / 30.3 % | 55.3 % / 27.9 % | 55.3 % / 27.9 % |
| avoidable / forced busts (total) | 0 / 617 | 407 / 463 | 407 / 463 |
| decision latency p50 / p95 / p99 / max (ms) | 20 / 316 / 397 / 1363 | 5.97 / 56 / 74 / 201 | 5.97 / 56 / 74 / 201 |

Paired vs current best (2000 games): +23.1 (95 % CI -21.5 … +68.4) · W/T/L 667/713/620
Paired vs baseline: +23.1 (95 % CI -21.7 … +67.7) · W/T/L 667/713/620
  dev-r2: mean 8,830 · vs best +72.5 (+12.8 … +133.1) · vs baseline +72.5
  validation: mean 8,739 · vs best -26.3 (-93.3 … +39.3) · vs baseline -26.3

**Decision: rejected** – average vs current best not supported: +23.1 (95 % CI -21.5 … +68.4); P10 7,100 below baseline 7,150
Elapsed 58 min of 360; plateau counter 2/3
