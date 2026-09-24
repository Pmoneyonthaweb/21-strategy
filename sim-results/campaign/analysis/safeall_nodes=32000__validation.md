# safeall@nodes=32000 on validation (vs p4)

Weakest 10 % (100 games): mean 6,022, busts/game 1.50, ended on the 3rd bust 14, forced busts 150, avoidable 0, first bust at card (median) 37, STAYs used 2.00
All games: busts/game 0.317, zero-bust 76.5 %, STAYs/game 1.81, first-bust card median 35
First bust by phase: cards 21–35 99 · cards 46–52 29 · cards 36–45 85 · cards 1–20 22

| deck | score | busts (forced/avoidable) | first bust | STAYs | ended |
|---|---|---|---|---|---|
| 229 | 0 | 3 (3/0) | 15 | 2 | OUT_OF_LIVES |
| 492 | 800 | 3 (3/0) | 20 | 2 | OUT_OF_LIVES |
| 78 | 1,850 | 3 (3/0) | 21 | 2 | OUT_OF_LIVES |
| 387 | 2,000 | 3 (3/0) | 31 | 2 | OUT_OF_LIVES |
| 34 | 2,600 | 3 (3/0) | 24 | 2 | OUT_OF_LIVES |
| 205 | 2,650 | 3 (3/0) | 15 | 2 | OUT_OF_LIVES |
| 504 | 2,800 | 3 (3/0) | 30 | 2 | OUT_OF_LIVES |
| 815 | 2,900 | 3 (3/0) | 29 | 2 | OUT_OF_LIVES |
| 21 | 3,400 | 3 (3/0) | 27 | 2 | OUT_OF_LIVES |
| 911 | 3,450 | 3 (3/0) | 38 | 2 | OUT_OF_LIVES |
| 355 | 4,200 | 3 (3/0) | 36 | 2 | OUT_OF_LIVES |
| 514 | 4,250 | 3 (3/0) | 36 | 2 | OUT_OF_LIVES |
| 874 | 4,500 | 3 (3/0) | 15 | 2 | OUT_OF_LIVES |
| 99 | 4,650 | 2 (2/0) | 26 | 2 | DECK_COMPLETE |
| 370 | 5,100 | 3 (3/0) | 43 | 2 | OUT_OF_LIVES |
| 797 | 5,200 | 1 (1/0) | 43 | 2 | DECK_COMPLETE |
| 526 | 5,450 | 2 (2/0) | 21 | 2 | DECK_COMPLETE |
| 965 | 5,500 | 2 (2/0) | 44 | 2 | DECK_COMPLETE |
| 577 | 5,650 | 2 (2/0) | 38 | 2 | DECK_COMPLETE |
| 120 | 5,700 | 1 (1/0) | 41 | 2 | DECK_COMPLETE |
| 306 | 5,700 | 1 (1/0) | 52 | 2 | DECK_COMPLETE |
| 651 | 5,700 | 1 (1/0) | 47 | 2 | DECK_COMPLETE |
| 712 | 5,700 | 1 (1/0) | 42 | 2 | DECK_COMPLETE |
| 146 | 5,850 | 1 (1/0) | 47 | 2 | DECK_COMPLETE |
| 478 | 5,900 | 1 (1/0) | 46 | 2 | DECK_COMPLETE |

Largest regressions vs p4:
| deck | this | ref | diff | this busts | ref busts |
|---|---|---|---|---|---|
| 229 | 0 | 8,750 | -8750 | 3 | 0 |
| 492 | 800 | 7,400 | -6600 | 3 | 2 |
| 34 | 2,600 | 8,950 | -6350 | 3 | 1 |
| 78 | 1,850 | 8,000 | -6150 | 3 | 2 |
| 911 | 3,450 | 8,200 | -4750 | 3 | 2 |
| 815 | 2,900 | 7,250 | -4350 | 3 | 2 |
| 355 | 4,200 | 8,100 | -3900 | 3 | 0 |
| 504 | 2,800 | 6,700 | -3900 | 3 | 2 |
| 21 | 3,400 | 7,000 | -3600 | 3 | 2 |
| 803 | 8,850 | 12,300 | -3450 | 0 | 0 |
| 743 | 8,150 | 11,550 | -3400 | 0 | 0 |
| 1 | 6,600 | 9,800 | -3200 | 1 | 0 |
| 232 | 7,050 | 10,250 | -3200 | 1 | 0 |
| 526 | 5,450 | 8,400 | -2950 | 2 | 0 |
| 577 | 5,650 | 8,450 | -2800 | 2 | 0 |