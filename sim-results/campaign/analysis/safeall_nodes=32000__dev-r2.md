# safeall@nodes=32000 on dev-r2 (vs p4)

Weakest 10 % (100 games): mean 6,256, busts/game 1.50, ended on the 3rd bust 10, forced busts 150, avoidable 0, first bust at card (median) 35, STAYs used 2.00
All games: busts/game 0.300, zero-bust 77.1 %, STAYs/game 1.83, first-bust card median 34
First bust by phase: cards 36–45 68 · cards 1–20 26 · cards 21–35 103 · cards 46–52 32

| deck | score | busts (forced/avoidable) | first bust | STAYs | ended |
|---|---|---|---|---|---|
| 57 | 1,200 | 3 (3/0) | 19 | 2 | OUT_OF_LIVES |
| 412 | 1,200 | 3 (3/0) | 14 | 2 | OUT_OF_LIVES |
| 563 | 2,400 | 3 (3/0) | 31 | 2 | OUT_OF_LIVES |
| 922 | 3,050 | 3 (3/0) | 27 | 2 | OUT_OF_LIVES |
| 743 | 3,650 | 3 (3/0) | 26 | 2 | OUT_OF_LIVES |
| 551 | 3,700 | 3 (3/0) | 27 | 2 | OUT_OF_LIVES |
| 781 | 4,050 | 3 (3/0) | 36 | 2 | OUT_OF_LIVES |
| 512 | 4,200 | 3 (3/0) | 28 | 2 | OUT_OF_LIVES |
| 812 | 4,550 | 3 (3/0) | 26 | 2 | OUT_OF_LIVES |
| 508 | 5,100 | 3 (3/0) | 41 | 2 | OUT_OF_LIVES |
| 119 | 5,250 | 1 (1/0) | 27 | 2 | DECK_COMPLETE |
| 755 | 5,250 | 2 (2/0) | 38 | 2 | DECK_COMPLETE |
| 511 | 5,450 | 2 (2/0) | 46 | 2 | DECK_COMPLETE |
| 598 | 5,700 | 2 (2/0) | 33 | 2 | DECK_COMPLETE |
| 599 | 5,700 | 1 (1/0) | 45 | 2 | DECK_COMPLETE |
| 478 | 5,800 | 2 (2/0) | 34 | 2 | DECK_COMPLETE |
| 619 | 5,850 | 2 (2/0) | 25 | 2 | DECK_COMPLETE |
| 632 | 5,900 | 1 (1/0) | 35 | 2 | DECK_COMPLETE |
| 920 | 5,900 | 2 (2/0) | 47 | 2 | DECK_COMPLETE |
| 288 | 5,950 | 1 (1/0) | 48 | 2 | DECK_COMPLETE |
| 413 | 6,050 | 1 (1/0) | 46 | 2 | DECK_COMPLETE |
| 35 | 6,100 | 1 (1/0) | 42 | 2 | DECK_COMPLETE |
| 136 | 6,100 | 2 (2/0) | 41 | 2 | DECK_COMPLETE |
| 199 | 6,100 | 2 (2/0) | 25 | 2 | DECK_COMPLETE |
| 811 | 6,100 | 1 (1/0) | 44 | 2 | DECK_COMPLETE |

Largest regressions vs p4:
| deck | this | ref | diff | this busts | ref busts |
|---|---|---|---|---|---|
| 580 | 6,200 | 9,750 | -3550 | 1 | 0 |
| 331 | 6,950 | 10,250 | -3300 | 1 | 0 |
| 511 | 5,450 | 8,600 | -3150 | 2 | 0 |
| 512 | 4,200 | 7,300 | -3100 | 3 | 2 |
| 781 | 4,050 | 7,000 | -2950 | 3 | 2 |
| 813 | 6,500 | 9,400 | -2900 | 1 | 0 |
| 551 | 3,700 | 6,550 | -2850 | 3 | 2 |
| 743 | 3,650 | 6,500 | -2850 | 3 | 2 |
| 654 | 7,500 | 10,250 | -2750 | 0 | 0 |
| 108 | 6,150 | 8,850 | -2700 | 2 | 2 |
| 508 | 5,100 | 7,750 | -2650 | 3 | 0 |
| 969 | 6,950 | 9,600 | -2650 | 1 | 0 |
| 458 | 6,900 | 9,350 | -2450 | 1 | 0 |
| 288 | 5,950 | 8,350 | -2400 | 1 | 0 |
| 35 | 6,100 | 8,450 | -2350 | 1 | 0 |