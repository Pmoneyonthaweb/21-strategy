## Round 1: safeall
Hypothesis: The no-deliberate-bust rule is enforced only at the root; inside the look-ahead search and the exact endgame solver the engine still values positions as if it could bust on purpose later, so it steers into positions whose planned escape is then forbidden. Enforcing the rule consistently should recover part of the rule cost.
Change: SearchConfig.safetyInner: the safetyFilter rule applied at every decision node of the search tree and in the exact endgame solver (its own memo); everything else = p4safe (phase-4 search, 8,000 nodes, model streak-full-v2).

|  | candidate | current best (p4) | baseline (p4) |
|---|---|---|---|
| games (technical failures) | 2000 (0) | 2000 (0) | 2000 (0) |
| mean (95 % CI) | 8,762 (8,702 … 8,820) | 8,815 (8,760 … 8,868) | 8,815 (8,760 … 8,868) |
| median | 8,900 | 8,900 | 8,900 |
| P10 / P90 | 7,000 / 10,300 | 7,250 / 10,250 | 7,250 / 10,250 |
| zero-bust games (95 % CI) | 78.1 % (76.3 % … 80.0 %) | 75.9 % (74.1 % … 77.8 %) | 75.9 % (74.1 % … 77.8 %) |
| busts / game | 0.287 | 0.381 | 0.381 |
| ≥ 8,750 / ≥ 9,500 | 56.9 % / 29.5 % | 57.2 % / 29.1 % | 57.2 % / 29.1 % |
| avoidable / forced busts (total) | 0 / 575 | 376 / 386 | 376 / 386 |
| decision latency p50 / p95 / p99 / max (ms) | 5.21 / 51 / 68 / 185 | 6.07 / 58 / 76 / 201 | 6.07 / 58 / 76 / 201 |

Paired vs current best (2000 games): -52.9 (95 % CI -81.0 … -24.9) · W/T/L 235/1457/308
Paired vs baseline: -52.9 (95 % CI -81.8 … -24.9) · W/T/L 235/1457/308
  dev-r1: mean 8,785 · vs best -79.5 (-118.5 … -42.9) · vs baseline -79.5
  validation: mean 8,739 · vs best -26.2 (-68.5 … +14.4) · vs baseline -26.2

**Decision: rejected** – average vs current best not supported: -52.9 (95 % CI -81.0 … -24.9); P10 7,000 below baseline 7,250
Elapsed 25 min of 360; plateau counter 1/3
