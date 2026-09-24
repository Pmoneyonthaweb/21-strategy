# Final evaluation – 1000 decks generated after the freeze, run once

Frozen candidate: safeall@nodes=32000+holdsPly=2 (not promoted) · baseline p4 · deck set hash b0d5be66d40b6bb72ae70590abac0d0cc502d546cb6ebf1c5024267bc38e2b35 (master seed 940000000)

|  | candidate | baseline |
|---|---|---|
| games (technical failures) | 1000 (0) | 1000 (0) |
| mean (95 % CI) | 8,788 (8,707 … 8,867) | 8,775 (8,698 … 8,850) |
| median | 8,900 | 8,900 |
| P10 / P90 | 7,095 / 10,300 | 7,195 / 10,250 |
| zero-bust games (95 % CI) | 75.9 % (73.3 % … 78.5 %) | 73.2 % (70.5 % … 75.9 %) |
| busts / game | 0.313 | 0.422 |
| ≥ 8,750 / ≥ 9,500 | 57.2 % / 29.2 % | 55.3 % / 29.1 % |
| avoidable / forced busts (total) | 0 / 313 | 188 / 234 |
| decision latency p50 / p95 / p99 / max (ms) | 37 / 602 / 731 / 978 | 11 / 96 / 118 / 360 |

Paired candidate − baseline (1000 decks): +13.8 (95 % bootstrap CI -46.9 … +76.9) · W/T/L 365/303/332
Legality: 1000 candidate games replayed through the app's game engine – 0 problem(s)
Finished 202 min after the campaign clock started (budget 360 min)

- minimumObserved: PASSED
- minimumSupported: missed
- stretchObserved: missed
- zeroBustTarget: missed
- baselineImprovement: missed
- weakGameProtection: missed
- zeroBustNotBelowBaseline: PASSED
- legality: PASSED
- latency: PASSED
- noAvoidableBusts: PASSED
