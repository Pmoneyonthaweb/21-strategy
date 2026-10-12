# Win-rate study for optimal-8: results

Engine code 33c3913+dirty · rules r130489e2 · VALIDATION decks, threads 7. Plan: PLAN.md (written before the runs).

## Bottom line

- **Against an opponent as strong as the engine it is a coin flip:** same-deck win rate (tie ½) vs optimal-7 48.9 %, vs optimal-4 49.9 %, vs optimal-6 50.9 %; the engine against its own score distribution: 50.0 %.
- **Against human-like opponents** (optimal-4 with random mistakes, same deck): 1 % mistakes 57.6 %, 2 % 62.7 %, 3 % 66.6 %, 5 % 75.0 %, 10 % 86.0 %.
- **Money:** a 5/3 payout needs 60 %: opponents must average about 8,425 or less (different decks; a little higher on the same deck). Your real opponents averaged 8,559 (43 games) and 7,630 (5 games with optimal-8); the regular opponent 8,799.
- **Live play = the engine:** on your 6 real decks the app made exactly the simulator's moves.

## 1. optimal-8's score distribution (10,000 fresh decks: 610000–611999, 612000–613999, 614000–615999, 616000–617999, 618000–619999)

| mean | SD | P10 | P25 | median | P75 | P90 | ≥ 8,000 | ≥ 9,000 | ≥ 10,000 |
|---|---|---|---|---|---|---|---|---|---|
| 8,783 | 1,340 | 7,000 | 8,100 | 9,000 | 9,600 | 10,300 | 76.7 % | 50.6 % | 16.6 % |

## 2. Against other engines and a human-like mistake ladder – SAME 2,000 decks for both players

optimal-8 on these decks: mean 8,774, Perfect 78.1 %, busts/game 0.30.

| opponent | its mean | its Perfect | W / T / L | win % (95 %) | win % with a tie as ½ (95 %) | win % of decided | margin per game (95 %) | other-deck win % (tie ½) | money per entry (tie = refund / loss) |
|---|---|---|---|---|---|---|---|---|---|
| optimal7 | 8,798 | 75.0 % | 442 / 1070 / 488 | 22.1 % (20.3 – 24.0) | 48.9 % (47.3 – 50.3) | 47.5 % | −23 (−59 … +13) | 49.9 % (48.6 – 51.3) | −9.7 % / −63.2 % |
| p4 | 8,782 | 75.3 % | 495 / 1006 / 499 | 24.8 % (22.9 – 26.7) | 49.9 % (48.4 – 51.4) | 49.8 % | −8 (−42 … +28) | 50.3 % (48.9 – 51.6) | −8.5 % / −58.7 % |
| optimal6 | 8,765 | 78.1 % | 203 / 1632 / 165 | 10.2 % (8.9 – 11.6) | 50.9 % (50.0 – 51.9) | 55.2 % | +9 (−3 … +22) | 50.0 % (48.6 – 51.3) | −1.5 % / −83.1 % |
| p4safe | 8,733 | 77.5 % | 488 / 1114 / 398 | 24.4 % (22.6 – 26.3) | 52.3 % (50.8 – 53.7) | 55.1 % | +41 (+8 … +73) | 50.7 % (49.3 – 52.2) | −3.6 % / −59.3 % |
| p3 | 8,669 | 74.0 % | 950 / 324 / 726 | 47.5 % (45.3 – 49.7) | 55.6 % (53.6 – 57.6) | 56.7 % | +106 (+53 … +158) | 53.5 % (52.1 – 54.9) | −4.6 % / −20.8 % |
| slip1:p4 | 8,558 | 66.3 % | 790 / 725 / 485 | 39.5 % (37.4 – 41.7) | 57.6 % (55.9 – 59.3) | 62.0 % | +216 (+169 … +262) | 55.0 % (53.7 – 56.5) | +2.1 % / −34.2 % |
| classic-new | 8,375 | 79.5 % | 1262 / 52 / 686 | 63.1 % (61.0 – 65.2) | 64.4 % (62.4 – 66.4) | 64.8 % | +399 (+338 … +460) | 60.8 % (59.5 – 62.0) | +7.8 % / +5.2 % |
| slip2:p4 | 8,367 | 58.5 % | 978 / 553 / 469 | 48.9 % (46.7 – 51.1) | 62.7 % (61.0 – 64.5) | 67.6 % | +408 (+354 … +462) | 59.0 % (57.6 – 60.4) | +9.2 % / −18.5 % |
| slip3:p4 | 8,176 | 51.0 % | 1135 / 395 / 470 | 56.8 % (54.6 – 58.9) | 66.6 % (64.8 – 68.4) | 70.7 % | +599 (+539 … +660) | 62.7 % (61.4 – 64.1) | +14.3 % / −5.4 % |
| fast-new | 7,918 | 71.1 % | 1453 / 30 / 517 | 72.7 % (70.7 – 74.6) | 73.4 % (71.4 – 75.3) | 73.8 % | +856 (+786 … +924) | 68.5 % (67.3 – 69.7) | +22.6 % / +21.1 % |
| slip5:p4 | 7,757 | 38.5 % | 1399 / 200 / 401 | 70.0 % (67.9 – 71.9) | 75.0 % (73.2 – 76.7) | 77.7 % | +1,018 (+946 … +1,090) | 70.0 % (68.7 – 71.3) | +26.6 % / +16.6 % |
| slip10:p4 | 6,724 | 19.5 % | 1697 / 45 / 258 | 84.9 % (83.2 – 86.4) | 86.0 % (84.5 – 87.4) | 86.8 % | +2,050 (+1,959 … +2,144) | 82.3 % (81.3 – 83.4) | +43.7 % / +41.4 % |
| slip20:p4 | 4,771 | 3.8 % | 1930 / 11 / 59 | 96.5 % (95.6 – 97.2) | 96.8 % (96.0 – 97.5) | 97.0 % | +4,004 (+3,901 … +4,109) | 94.9 % (94.4 – 95.4) | +61.4 % / +60.8 % |
| greedy | 4,144 | 8.0 % | 1977 / 0 / 23 | 98.9 % (98.3 – 99.2) | 98.9 % (98.4 – 99.3) | 98.9 % | +4,630 (+4,545 … +4,714) | 98.4 % (98.2 – 98.6) | +64.8 % / +64.8 % |
| random | 412 | 0.0 % | 1999 / 1 / 0 | 100.0 % (99.7 – 100.0) | 100.0 % (99.9 – 100.0) | 100.0 % | +8,362 (+8,298 … +8,426) | 100.0 % (100.0 – 100.0) | +66.6 % / +66.6 % |

Same-deck ties are frequent against engines that play almost like ours (identical moves → identical scores); a human opponent will tie far less often.

## 3. Does playing the same deck change the odds? (mistake ladder)

| opponent | its mean | same deck (tie ½) | different decks (tie ½) | normal pool with the same mean, SD 1,250 |
|---|---|---|---|---|
| slip1:p4 | 8,558 | 57.6 % | 55.0 % | 56.8 % |
| slip2:p4 | 8,367 | 62.7 % | 59.0 % | 61.0 % |
| slip3:p4 | 8,176 | 66.6 % | 62.7 % | 65.0 % |
| slip5:p4 | 7,757 | 75.0 % | 70.0 % | 73.1 % |
| slip10:p4 | 6,724 | 86.0 % | 82.3 % | 87.7 % |
| slip20:p4 | 4,771 | 96.8 % | 94.9 % | 98.0 % |

On the same deck both players get the same good and bad cards, so the better player wins more often than the averages alone suggest.

## 4. The chance optimal-8 beats a given opponent score (10,000 games)

| opponent scored | optimal-8 wins (95 %) | tie | loses |
|---|---|---|---|
| 5,000 | 99.0 % (98.8 – 99.2) | 0.0 % | 1.0 % |
| 5,250 | 98.9 % (98.7 – 99.1) | 0.1 % | 1.1 % |
| 5,500 | 98.6 % (98.4 – 98.8) | 0.1 % | 1.3 % |
| 5,750 | 98.2 % (97.9 – 98.4) | 0.0 % | 1.8 % |
| 6,000 | 97.5 % (97.2 – 97.8) | 0.1 % | 2.5 % |
| 6,250 | 96.5 % (96.1 – 96.8) | 0.2 % | 3.3 % |
| 6,500 | 95.1 % (94.7 – 95.5) | 0.4 % | 4.5 % |
| 6,750 | 92.8 % (92.3 – 93.3) | 0.6 % | 6.6 % |
| 7,000 | 90.0 % (89.3 – 90.5) | 0.7 % | 9.3 % |
| 7,250 | 86.9 % (86.3 – 87.6) | 0.9 % | 12.2 % |
| 7,500 | 83.7 % (82.9 – 84.4) | 0.9 % | 15.5 % |
| 7,750 | 80.0 % (79.2 – 80.8) | 0.9 % | 19.0 % |
| 8,000 | 75.7 % (74.9 – 76.5) | 1.0 % | 23.3 % |
| 8,250 | 70.8 % (69.9 – 71.7) | 1.1 % | 28.2 % |
| 8,500 | 64.3 % (63.4 – 65.3) | 1.2 % | 34.5 % |
| 8,750 | 56.6 % (55.6 – 57.5) | 1.4 % | 42.1 % |
| 9,000 | 47.9 % (46.9 – 48.9) | 2.8 % | 49.4 % |
| 9,250 | 37.3 % (36.4 – 38.3) | 2.5 % | 60.2 % |
| 9,500 | 28.1 % (27.2 – 29.0) | 3.0 % | 68.9 % |
| 9,750 | 20.6 % (19.8 – 21.4) | 2.0 % | 77.4 % |
| 10,000 | 15.1 % (14.4 – 15.8) | 1.5 % | 83.4 % |
| 10,250 | 10.4 % (9.8 – 11.0) | 1.1 % | 88.4 % |
| 10,500 | 6.9 % (6.4 – 7.4) | 0.9 % | 92.3 % |
| 10,750 | 4.4 % (4.0 – 4.8) | 0.6 % | 95.0 % |
| 11,000 | 2.3 % (2.1 – 2.7) | 0.4 % | 97.2 % |
| 11,250 | 1.3 % (1.1 – 1.5) | 0.2 % | 98.5 % |
| 11,500 | 0.7 % (0.6 – 0.9) | 0.1 % | 99.2 % |
| 11,750 | 0.4 % (0.3 – 0.5) | 0.0 % | 99.6 % |
| 12,000 | 0.2 % (0.1 – 0.3) | 0.0 % | 99.8 % |

## 5. Synthetic opponent pools ("a bunch of different scores", modelled – not real data)

Each pool is a normal distribution of opponent scores on the 50-point grid, played against optimal-8 on different decks.

| opponent average | SD 1,000: win % (tie ½) | SD 1,250 | SD 1,500 | money per entry at SD 1,250 (tie = refund) |
|---|---|---|---|---|
| 6,500 | 91.6 % | 89.8 % (89.5 – 90.1) | 87.7 % | +49.8 % |
| 6,750 | 89.4 % | 87.4 % (87.0 – 87.8) | 85.2 % | +45.7 % |
| 7,000 | 86.7 % | 84.5 % (84.1 – 84.9) | 82.2 % | +41.0 % |
| 7,250 | 83.5 % | 81.2 % (80.8 – 81.7) | 78.9 % | +35.5 % |
| 7,500 | 79.7 % | 77.4 % (77.0 – 77.9) | 75.2 % | +29.2 % |
| 7,750 | 75.4 % | 73.2 % (72.7 – 73.8) | 71.1 % | +22.2 % |
| 8,000 | 70.6 % | 68.5 % (68.0 – 69.1) | 66.7 % | +14.4 % |
| 8,250 | 65.2 % | 63.5 % (63.0 – 64.0) | 62.0 % | +6.0 % |
| 8,500 | 59.4 % | 58.1 % (57.6 – 58.7) | 57.1 % | −2.9 % |
| 8,750 | 53.2 % | 52.5 % (52.0 – 53.1) | 52.0 % | −12.3 % |
| 9,000 | 46.8 % | 46.8 % (46.3 – 47.4) | 46.9 % | −21.8 % |
| 9,250 | 40.4 % | 41.1 % (40.5 – 41.6) | 41.8 % | −31.3 % |
| 9,500 | 34.2 % | 35.5 % (35.0 – 36.0) | 36.8 % | −40.6 % |
| 9,750 | 28.3 % | 30.2 % (29.7 – 30.7) | 31.9 % | −49.4 % |
| 10,000 | 22.9 % | 25.3 % (24.8 – 25.7) | 27.4 % | −57.7 % |

An opponent exactly as good as the engine (its own distribution, different decks): 49.3 % win / 1.4 % tie / 49.3 % loss.

## 6. Against the real opponents' scores

| opponents | their average | real record | real win % | optimal-8 vs exactly those scores (different decks, tie ½, 95 %) | money per entry |
|---|---|---|---|---|---|
| 43 recorded real games (older engines, your average 8,547) | 8,559 | 19–22–2 | 44.2 % (30.4 – 58.9) | 55.5 % (47.1 – 64.3) | −7.4 % |
| 5 games with optimal-8 (2026-09-28) | 7,630 | 3–2–0 | 60.0 % (23.1 – 88.2) | 72.7 % (45.6 – 93.4) | +21.3 % |
| the regular opponent (50-game average 8,799, modelled as the engine's own spread shifted to that average) | 8,799 | 0–5 on 5 recorded same-deck games | – | 50.0 % | −16.4 % |

Real scores come without their decks, so these comparisons are "different decks"; on the same deck a stronger player wins somewhat more often and a weaker one somewhat less (section 3).

## 7. Your own real decks, replayed

Your 6 completed real games of 2026-09-28 (cards read from the app's History) replayed in the simulator. The simulated optimal-8 made the same move as your live game at every card of 5 games (52/52); in the 6th the only difference follows the one card you placed yourself (same final score). Live play = the engine.

| engine | total on your 6 decks | deck 1 | deck 2 | deck 3 | deck 4 | deck 5 | deck 6 |
|---|---|---|---|---|---|---|---|
| optimal | 50,850 | 8,150 | 8,700 | 8,800 | 7,550 | 8,500 | 9,150 |
| optimal7 | 53,000 | 8,150 | 10,000 | 9,050 | 7,550 | 9,100 | 9,150 |
| optimal6 | 51,100 | 8,150 | 8,700 | 9,050 | 7,550 | 8,500 | 9,150 |
| p4 | 52,100 | 8,150 | 9,100 | 9,050 | 7,550 | 9,100 | 9,150 |

Six decks say nothing about which engine is better; section 2 does.

## 8. What it means for money (5/3 payout → 60 % break-even)

A 1-v-1 pays 5/3 of the entry to the winner (Triumph's own example: each player pays $0.60, the winner gets $1.00 – docs.triumpharcade.com). Expected return per entry = win % × 5/3 − 1 (a tie: refund, or counted as a loss).

- Break-even (60 %) needs opponents averaging about 8,425 or less (normal pool, SD 1,250, different decks).
- 55 % needs about 8,650 or less; 50 % is reached at about 8,875.
- On the SAME deck the stronger player gains about 2–5 points of win rate over these different-deck numbers (section 3), which moves the 60 % line to roughly 8,450–8,500.
- Separately from the odds: Triumph's Terms of Use §8.1(b) prohibit "utilizing software except for the Triumph Platform and game software, bots or artificial intelligence (AI)", and §8.2 allows disqualification, account termination and forfeiture of the entire account balance.
