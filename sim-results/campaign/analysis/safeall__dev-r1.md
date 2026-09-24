# safeall on dev-r1 (vs p4)

Weakest 10 % (100 games): mean 6,193, busts/game 1.40, ended on the 3rd bust 8, forced busts 140, avoidable 0, first bust at card (median) 34, STAYs used 2.00
All games: busts/game 0.272, zero-bust 79.0 %, STAYs/game 1.79, first-bust card median 36
First bust by phase: cards 46–52 40 · cards 36–45 65 · cards 21–35 83 · cards 1–20 22

| deck | score | busts (forced/avoidable) | first bust | STAYs | ended |
|---|---|---|---|---|---|
| 864 | 800 | 3 (3/0) | 23 | 2 | OUT_OF_LIVES |
| 989 | 1,200 | 3 (3/0) | 25 | 2 | OUT_OF_LIVES |
| 338 | 1,600 | 3 (3/0) | 24 | 2 | OUT_OF_LIVES |
| 82 | 3,050 | 3 (3/0) | 24 | 2 | OUT_OF_LIVES |
| 731 | 3,050 | 3 (3/0) | 22 | 2 | OUT_OF_LIVES |
| 644 | 3,250 | 3 (3/0) | 27 | 2 | OUT_OF_LIVES |
| 221 | 3,650 | 3 (3/0) | 16 | 2 | OUT_OF_LIVES |
| 202 | 3,900 | 3 (3/0) | 17 | 2 | OUT_OF_LIVES |
| 528 | 5,250 | 1 (1/0) | 48 | 2 | DECK_COMPLETE |
| 270 | 5,300 | 1 (1/0) | 42 | 2 | DECK_COMPLETE |
| 441 | 5,450 | 1 (1/0) | 50 | 2 | DECK_COMPLETE |
| 766 | 5,450 | 2 (2/0) | 30 | 2 | DECK_COMPLETE |
| 639 | 5,600 | 2 (2/0) | 23 | 2 | DECK_COMPLETE |
| 771 | 5,700 | 2 (2/0) | 21 | 2 | DECK_COMPLETE |
| 396 | 5,850 | 1 (1/0) | 39 | 2 | DECK_COMPLETE |
| 698 | 5,850 | 1 (1/0) | 43 | 2 | DECK_COMPLETE |
| 863 | 5,850 | 1 (1/0) | 46 | 2 | DECK_COMPLETE |
| 79 | 5,900 | 2 (2/0) | 34 | 2 | DECK_COMPLETE |
| 520 | 5,900 | 2 (2/0) | 14 | 2 | DECK_COMPLETE |
| 217 | 5,950 | 1 (1/0) | 38 | 2 | DECK_COMPLETE |
| 894 | 5,950 | 2 (2/0) | 36 | 2 | DECK_COMPLETE |
| 928 | 5,950 | 2 (2/0) | 22 | 2 | DECK_COMPLETE |
| 979 | 6,000 | 1 (1/0) | 45 | 2 | DECK_COMPLETE |
| 552 | 6,100 | 1 (1/0) | 32 | 2 | DECK_COMPLETE |
| 817 | 6,100 | 1 (1/0) | 29 | 2 | DECK_COMPLETE |

Largest regressions vs p4:
| deck | this | ref | diff | this busts | ref busts |
|---|---|---|---|---|---|
| 221 | 3,650 | 10,300 | -6650 | 3 | 0 |
| 82 | 3,050 | 7,500 | -4450 | 3 | 2 |
| 202 | 3,900 | 7,450 | -3550 | 3 | 2 |
| 726 | 7,000 | 10,550 | -3550 | 1 | 1 |
| 644 | 3,250 | 6,650 | -3400 | 3 | 2 |
| 485 | 6,200 | 9,500 | -3300 | 2 | 1 |
| 441 | 5,450 | 8,400 | -2950 | 1 | 0 |
| 264 | 8,450 | 11,000 | -2550 | 0 | 0 |
| 638 | 6,150 | 8,700 | -2550 | 2 | 2 |
| 904 | 6,800 | 9,350 | -2550 | 2 | 0 |
| 263 | 7,500 | 9,800 | -2300 | 0 | 0 |
| 878 | 7,750 | 10,050 | -2300 | 0 | 0 |
| 864 | 800 | 3,050 | -2250 | 3 | 3 |
| 861 | 6,350 | 8,450 | -2100 | 1 | 0 |
| 720 | 6,350 | 8,400 | -2050 | 2 | 2 |