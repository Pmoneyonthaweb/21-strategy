# Campaign rounds (development data only – the final evaluation is reported separately)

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

