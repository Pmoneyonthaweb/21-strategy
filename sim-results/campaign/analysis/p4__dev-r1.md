# p4 on dev-r1 (vs p4)

Weakest 10 % (100 games): mean 6,632, busts/game 1.66, ended on the 3rd bust 8, forced busts 88, avoidable 78, first bust at card (median) 33, STAYs used 2.00
All games: busts/game 0.334, zero-bust 78.5 %, STAYs/game 1.79, first-bust card median 33
First bust by phase: cards 46–52 28 · cards 36–45 66 · cards 21–35 96 · cards 1–20 25

| deck | score | busts (forced/avoidable) | first bust | STAYs | ended |
|---|---|---|---|---|---|
| 989 | 1,200 | 3 (3/0) | 25 | 2 | OUT_OF_LIVES |
| 338 | 1,600 | 3 (1/2) | 23 | 2 | OUT_OF_LIVES |
| 864 | 3,050 | 3 (2/1) | 22 | 2 | OUT_OF_LIVES |
| 731 | 4,050 | 3 (2/1) | 20 | 2 | OUT_OF_LIVES |
| 766 | 5,150 | 3 (1/2) | 26 | 2 | OUT_OF_LIVES |
| 270 | 5,300 | 3 (1/2) | 40 | 2 | OUT_OF_LIVES |
| 101 | 5,450 | 2 (0/2) | 31 | 2 | DECK_COMPLETE |
| 639 | 5,600 | 2 (2/0) | 23 | 2 | DECK_COMPLETE |
| 79 | 5,900 | 2 (2/0) | 34 | 2 | DECK_COMPLETE |
| 217 | 5,950 | 2 (1/1) | 38 | 2 | DECK_COMPLETE |
| 928 | 5,950 | 2 (2/0) | 22 | 2 | DECK_COMPLETE |
| 753 | 6,050 | 2 (1/1) | 42 | 2 | DECK_COMPLETE |
| 771 | 6,100 | 2 (0/2) | 24 | 2 | DECK_COMPLETE |
| 817 | 6,100 | 2 (1/1) | 29 | 2 | DECK_COMPLETE |
| 22 | 6,300 | 2 (1/1) | 24 | 2 | DECK_COMPLETE |
| 592 | 6,300 | 3 (1/2) | 39 | 2 | OUT_OF_LIVES |
| 869 | 6,300 | 2 (2/0) | 26 | 2 | DECK_COMPLETE |
| 196 | 6,350 | 1 (0/1) | 22 | 2 | DECK_COMPLETE |
| 803 | 6,400 | 2 (1/1) | 35 | 2 | DECK_COMPLETE |
| 5 | 6,450 | 1 (0/1) | 47 | 2 | DECK_COMPLETE |
| 123 | 6,450 | 3 (2/1) | 33 | 2 | OUT_OF_LIVES |
| 480 | 6,450 | 2 (1/1) | 15 | 2 | DECK_COMPLETE |
| 552 | 6,450 | 2 (0/2) | 29 | 2 | DECK_COMPLETE |
| 520 | 6,500 | 2 (1/1) | 41 | 2 | DECK_COMPLETE |
| 528 | 6,500 | 2 (0/2) | 38 | 2 | DECK_COMPLETE |

Largest regressions vs p4:
| deck | this | ref | diff | this busts | ref busts |
|---|---|---|---|---|---|
| 0 | 9,050 | 9,050 | 0 | 0 | 0 |
| 1 | 10,900 | 10,900 | 0 | 0 | 0 |
| 2 | 8,200 | 8,200 | 0 | 0 | 0 |
| 3 | 8,800 | 8,800 | 0 | 0 | 0 |
| 4 | 7,700 | 7,700 | 0 | 0 | 0 |
| 5 | 6,450 | 6,450 | 0 | 1 | 1 |
| 6 | 8,450 | 8,450 | 0 | 1 | 1 |
| 7 | 9,900 | 9,900 | 0 | 0 | 0 |
| 8 | 9,100 | 9,100 | 0 | 0 | 0 |
| 9 | 9,150 | 9,150 | 0 | 0 | 0 |
| 10 | 8,300 | 8,300 | 0 | 0 | 0 |
| 11 | 9,050 | 9,050 | 0 | 0 | 0 |
| 12 | 9,550 | 9,550 | 0 | 0 | 0 |
| 13 | 9,150 | 9,150 | 0 | 0 | 0 |
| 14 | 8,150 | 8,150 | 0 | 1 | 1 |