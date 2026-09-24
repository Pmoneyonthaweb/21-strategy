
VALIDATION 600000…600999 · 1,000 completed pairs of 1,000 (0 excluded: an engine failed) · rules r130489e2 · threads 7 · commit 67652c1+dirty
  optimal: Optimal · shipped engine (= p4: corrected rules, no bust filter, pre-searched in the background) · 256 s
  p4safe: p4safe · phase-4 policy, corrected rewards + no avoidable bust (Optimal from phase 6 until 2026-09-21) · 281 s

| metric | optimal | p4safe | Δ p4safe vs optimal (95 % CI) |
|---|---|---|---|
| Mean final score | 8,793 | 8,702 | −91.5 (−126.2 … −56.9) |
| Median | 8,900 | 8,900 |  |
| Standard deviation | 1,267 | 1,442 |  |
| Minimum / maximum | 1,200 / 12,050 | 400 / 12,050 |  |
| Average of the worst 10 % | 6,439 | 5,824 |  |
| P5 | 6,750 | 6,300 |  |
| P10 | 7,200 | 6,950 |  |
| P90 | 10,300 | 10,300 |  |
| P95 | 10,700 | 10,700 |  |
| ≥ 9,000 | 48.3 % | 48.3 % | +0.0 pp (−0.6 … +0.6) |
| ≥ 10,000 | 16.4 % | 16.3 % | −0.1 pp (−0.4 … +0.2) |
| ≥ 11,000 | 2.2 % | 2.2 % | +0.0 pp (−0.3 … +0.3) |
| Perfect bonus earned | 74.0 % | 76.3 % | +2.3 pp (+1.4 … +3.2) |
| Deck completed (no 3rd bust) | 98.5 % | 98.4 % | −0.1 pp (−0.9 … +0.7) |
| Games with a bust | 26.0 % | 23.7 % | −2.3 pp (−3.2 … −1.4) |
| Games with exactly 1 bust | 11.4 % | 16.5 % | +5.1 pp (+3.3 … +6.9) |
| Games with exactly 2 busts | 13.1 % | 5.6 % | −7.5 pp (−9.3 … −5.7) |
| Games ended early (3rd bust) | 1.5 % | 1.6 % | +0.1 pp (−0.7 … +0.9) |
| Busts / game | 0.421 | 0.325 | −0.096 (−0.119 … −0.073) |
| AVOIDABLE immediate busts (total) | 217 | 0 |  |
| Locally unavoidable busts / game | 0.204 | 0.325 | +0.121 (+0.095 … +0.147) |
| STAYs used / game | 1.802 | 1.804 | +0.002 (−0.003 … +0.007) |
| Cards processed / game | 51.91 | 51.83 | −0.09 (−0.17 … −0.00) |
| Points from plain 21s | 5,225 | 5,186 | −39.2 (−58.0 … −20.4) |
| Points from special hands | 1,316 | 1,300 | −15.6 (−30.8 … −0.4) |
| Streak bonus points | 1,512 | 1,452 | −59.8 (−75.5 … −44.0) |
| Perfect bonus points | 740 | 763 | +23.0 (+13.7 … +32.3) |
| Streaks reaching ≥ 2 clears / game (2-, 3- and 4-clear runs) | 3.342 | 3.285 | −0.057 (−0.082 … −0.032) |
| … reaching ≥ 3 clears / game (3- and 4-clear runs) | 1.021 | 0.960 | −0.061 (−0.079 … −0.043) |
| … reaching 4 clears (CRAZY RUN) / game | 0.166 | 0.151 | −0.015 (−0.023 … −0.007) |
| Games with at least one 4-clear run | 16.2 % | 14.7 % | −1.5 pp (−2.3 … −0.7) |
| Decision time: mean per decision (ms) | 32.05 | 35.45 |  |
| Slowest decision of a game (incl. idle endgame pre-solve) – median over games (ms) | 398 | 437 |  |
| … P95 over games (ms) | 3453 | 3829 |  |
| … maximum (ms) | 4515 | 4883 |  |
| Search fallbacks (depth-1 not completed), total | 0 | 0 |  |
| Mean paired score difference (paired bootstrap 95 % CI) |  |  | −91.5 (−127.9 … −59.0) |
| Perfect-rate change (paired bootstrap 95 % CI) |  |  | +2.3 pp (+1.4 … +3.3) |
| Busts/game change (paired bootstrap 95 % CI) |  |  | −0.096 (−0.119 … −0.074) |
| Median of paired differences (bootstrap 95 % CI) |  |  | +0 (+0 … +0) |
| Wins / ties / losses vs the first engine |  |  | 4.1 % / 86.0 % / 9.9 % |
