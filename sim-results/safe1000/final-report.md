
SAFE1000-FINAL 0…999 · 1,000 completed pairs of 1,000 (0 excluded: an engine failed) · rules r130489e2 · threads 7 · commit e4fc048+dirty
  p4frozen: p4frozen · phase-4/5 policy, decides with the historical 4th-clear +500 · 290 s
  sf: sf · safety-first candidate (λ 3000/bust, leaf risk, no avoidable bust, 4,300 nodes = equal time) · 314 s
  p4safe: p4safe · phase-4 policy, corrected rewards + no avoidable bust (fallback) · 289 s

| metric | p4frozen | sf | p4safe | Δ sf vs p4frozen (95 % CI) | Δ p4safe vs p4frozen (95 % CI) |
|---|---|---|---|---|---|
| Mean final score | 8,766 | 8,645 | 8,724 | −120.6 (−204.4 … −36.8) | −41.5 (−72.1 … −11.0) |
| Median | 8,850 | 8,750 | 8,850 |  |  |
| Standard deviation | 1,219 | 1,309 | 1,311 |  |  |
| Minimum / maximum | 800 / 11,800 | 800 / 12,300 | 400 / 11,800 |  |  |
| Average of the worst 10 % | 6,485 | 6,068 | 6,148 |  |  |
| P5 | 6,800 | 6,350 | 6,500 |  |  |
| P10 | 7,200 | 6,900 | 7,000 |  |  |
| P90 | 10,200 | 10,200 | 10,200 |  |  |
| P95 | 10,600 | 10,550 | 10,650 |  |  |
| ≥ 9,000 | 47.1 % | 41.8 % | 47.1 % | −5.3 pp (−8.9 … −1.7) | +0.0 pp (−1.0 … +1.0) |
| ≥ 10,000 | 14.3 % | 14.3 % | 15.2 % | +0.0 pp (−2.5 … +2.5) | +0.9 pp (+0.0 … +1.8) |
| ≥ 11,000 | 3.0 % | 1.7 % | 2.9 % | −1.3 pp (−2.3 … −0.3) | −0.1 pp (−0.5 … +0.3) |
| Perfect bonus earned | 75.7 % | 81.0 % | 77.8 % | +5.3 pp (+2.5 … +8.1) | +2.1 pp (+0.9 … +3.3) |
| Deck completed (no 3rd bust) | 98.8 % | 99.5 % | 99.4 % | +0.7 pp (−0.1 … +1.5) | +0.6 pp (−0.0 … +1.2) |
| Games with a bust | 24.3 % | 19.0 % | 22.2 % | −5.3 pp (−8.1 … −2.5) | −2.1 pp (−3.3 … −0.9) |
| Games with exactly 1 bust | 11.2 % | 14.0 % | 15.5 % | +2.8 pp (+0.1 … +5.5) | +4.3 pp (+2.4 … +6.2) |
| Games with exactly 2 busts | 11.9 % | 4.5 % | 6.1 % | −7.4 pp (−9.6 … −5.2) | −5.8 pp (−7.6 … −4.0) |
| Games ended early (3rd bust) | 1.2 % | 0.5 % | 0.6 % | −0.7 pp (−1.5 … +0.1) | −0.6 pp (−1.2 … +0.0) |
| Busts / game | 0.386 | 0.245 | 0.295 | −0.141 (−0.186 … −0.096) | −0.091 (−0.115 … −0.067) |
| AVOIDABLE immediate busts (total) | 198 | 0 | 0 |  |  |
| Locally unavoidable busts / game | 0.188 | 0.245 | 0.295 | +0.057 (+0.023 … +0.091) | +0.107 (+0.083 … +0.131) |
| STAYs used / game | 1.801 | 1.759 | 1.812 | −0.042 (−0.073 … −0.011) | +0.011 (+0.000 … +0.022) |
| Cards processed / game | 51.91 | 51.92 | 51.91 | +0.00 (−0.10 … +0.10) | −0.01 (−0.07 … +0.05) |
| Points from plain 21s | 5,214 | 5,286 | 5,209 | +71.2 (+22.4 … +120.0) | −5.2 (−23.7 … +13.3) |
| Points from special hands | 1,340 | 1,175 | 1,293 | −164.8 (−211.1 … −118.5) | −46.6 (−65.1 … −28.1) |
| Streak bonus points | 1,454 | 1,374 | 1,444 | −80.0 (−130.2 … −29.8) | −10.8 (−30.6 … +9.1) |
| Perfect bonus points | 757 | 810 | 778 | +53.0 (+24.8 … +81.2) | +21.0 (+9.5 … +32.5) |
| Streaks reaching ≥ 2 clears / game (2-, 3- and 4-clear runs) | 3.343 | 3.217 | 3.308 | −0.126 (−0.205 … −0.047) | −0.035 (−0.065 … −0.005) |
| … reaching ≥ 3 clears / game (3- and 4-clear runs) | 0.949 | 0.844 | 0.919 | −0.105 (−0.164 … −0.046) | −0.030 (−0.054 … −0.006) |
| … reaching 4 clears (CRAZY RUN) / game | 0.144 | 0.148 | 0.157 | +0.004 (−0.023 … +0.031) | +0.013 (+0.000 … +0.026) |
| Games with at least one 4-clear run | 14.0 % | 14.5 % | 15.3 % | +0.5 pp (−2.2 … +3.2) | +1.3 pp (+0.0 … +2.6) |
| Decision time: mean per decision (ms) | 35.04 | 40.30 | 35.99 |  |  |
| Slowest decision of a game (incl. idle endgame pre-solve) – median over games (ms) | 449 | 521 | 470 |  |  |
| … P95 over games (ms) | 3740 | 4138 | 3922 |  |  |
| … maximum (ms) | 5133 | 4829 | 4561 |  |  |
| Search fallbacks (depth-1 not completed), total | 0 | 0 | 0 |  |  |
| Mean paired score difference (paired bootstrap 95 % CI) |  |  |  | −120.6 (−205.2 … −37.5) | −41.5 (−71.9 … −9.9) |
| Perfect-rate change (paired bootstrap 95 % CI) |  |  |  | +5.3 pp (+2.5 … +8.0) | +2.1 pp (+1.0 … +3.3) |
| Busts/game change (paired bootstrap 95 % CI) |  |  |  | −0.141 (−0.184 … −0.097) | −0.091 (−0.114 … −0.068) |
| Median of paired differences (bootstrap 95 % CI) |  |  |  | +0 (−50 … +0) | +0 (+0 … +0) |
| Wins / ties / losses vs the first engine |  |  |  | 40.2 % / 11.4 % / 48.4 % | 9.1 % / 77.0 % / 13.9 % |
