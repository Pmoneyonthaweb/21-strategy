# sf: the 5 worst games and the 4 largest paired losses vs p4frozen

Deck file sim-results/safe1000/decks-final-1000.json. Values: EXACT with ≤ 10 cards left; otherwise a 40,000-node unpruned search with the same value model (an estimate). ✗ = the move busts immediately.

## deck 3: sf 800 (p4frozen 6,700) · busts 3

**Bust at card 23** (6, 30 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 17 **10** · 36 cards left · board 16/3c · 12/2c · 10 · 14/2c · STAYs 1 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · STAY C3→C3 -1138 · STAY C1→C1 -1250 · STAY C4→C4 -1407 · STAY C2→C2 -1781 · C1✗ -3101
  - card 18 **8** · 35 cards left · board 16/3c · 12/2c · 20/2c · 14/2c · STAYs 1 · busts 0
    played **STAY C3→C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: STAY C3→C3 0 · STAY C1→C1 -864 · C2 -958 · STAY C4→C4 -1038 · STAY C2→C2 -1474 · C3✗ -2271
  - card 19 **4** · 34 cards left · board 16/3c · 12/2c · 8 · 14/2c · STAYs 0 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C4 -452 · C2 -918 · C3 -940
  - card 20 **10** · 33 cards left · board 20/4c · 12/2c · 8 · 14/2c · STAYs 0 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -1855 · C4✗ -2188 · C2✗ -2455
  - card 21 **8** · 32 cards left · board 20/4c · 12/2c · 18/2c · 14/2c · STAYs 0 · busts 0
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -509 · C3✗ -737 · C4✗ -942
  - card 22 **4** · 31 cards left · board 20/4c · 20/3c · 18/2c · 14/2c · STAYs 0 · busts 0
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C2✗ -308 · C1✗ -918 · C3✗ -1697
  - card 23 **6** · 30 cards left · board 20/4c · 20/3c · 18/2c · 18/3c · STAYs 0 · busts 0 · the bust
    played **C2** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2✗ 0 · C1✗ -594 · C3✗ -656 · C4✗ -676

**Bust at card 26** (9, 27 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 20 **10** · 33 cards left · board 20/4c · 12/2c · 8 · 14/2c · STAYs 0 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -1855 · C4✗ -2188 · C2✗ -2455
  - card 21 **8** · 32 cards left · board 20/4c · 12/2c · 18/2c · 14/2c · STAYs 0 · busts 0
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -509 · C3✗ -737 · C4✗ -942
  - card 22 **4** · 31 cards left · board 20/4c · 20/3c · 18/2c · 14/2c · STAYs 0 · busts 0
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C2✗ -308 · C1✗ -918 · C3✗ -1697
  - card 23 **6** · 30 cards left · board 20/4c · 20/3c · 18/2c · 18/3c · STAYs 0 · busts 0
    played **C2** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2✗ 0 · C1✗ -594 · C3✗ -656 · C4✗ -676
  - card 24 **10** · 29 cards left · board 20/4c · – · 18/2c · 18/3c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3✗ -1608 · C4✗ -1623 · C1✗ -1900
  - card 25 **7** · 28 cards left · board 20/4c · 10 · 18/2c · 18/3c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3✗ -872 · C4✗ -887 · C1✗ -1108
  - card 26 **9** · 27 cards left · board 20/4c · 17/2c · 18/2c · 18/3c · STAYs 0 · busts 1 · the bust
    played **C2** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2✗ 0 · C3✗ -508 · C4✗ -517 · C1✗ -1009

**Bust at card 30** (9, 23 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 24 **10** · 29 cards left · board 20/4c · – · 18/2c · 18/3c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3✗ -1608 · C4✗ -1623 · C1✗ -1900
  - card 25 **7** · 28 cards left · board 20/4c · 10 · 18/2c · 18/3c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3✗ -872 · C4✗ -887 · C1✗ -1108
  - card 26 **9** · 27 cards left · board 20/4c · 17/2c · 18/2c · 18/3c · STAYs 0 · busts 1
    played **C2** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2✗ 0 · C3✗ -508 · C4✗ -517 · C1✗ -1009
  - card 27 **2** · 26 cards left · board 20/4c · – · 18/2c · 18/3c · STAYs 0 · busts 2
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C4 -436 · C3 -906 · C1✗ -4859
  - card 28 **5** · 25 cards left · board 20/4c · 2 · 18/2c · 18/3c · STAYs 0 · busts 2
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -3463 · C3✗ -3463 · C4✗ -3463
  - card 29 **10** · 24 cards left · board 20/4c · 7/2c · 18/2c · 18/3c · STAYs 0 · busts 2
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -1612 · C3✗ -1612 · C4✗ -1612
  - card 30 **9** · 23 cards left · board 20/4c · 17/3c · 18/2c · 18/3c · STAYs 0 · busts 2 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ 0 · C3✗ 0 · C4✗ 0

## deck 314: sf 1,200 (p4frozen 9,300) · busts 3

**Bust at card 22** (9, 31 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 16 **5** · 37 cards left · board 12/2c · 10 · 16/2c · 15/3c · STAYs 0 · busts 0
    played **C3** (+400) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C4 -1847 · C1 -2095 · C2 -2226
  - card 17 **10** · 36 cards left · board 12/2c · 10 · – · 15/3c · STAYs 0 · busts 0
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3 -79 · C4✗ -3186 · C1✗ -3412
  - card 18 **10** · 35 cards left · board 12/2c · 20/2c · – · 15/3c · STAYs 0 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C2✗ -1777 · C4✗ -2710 · C1✗ -2945
  - card 19 **10** · 34 cards left · board 12/2c · 20/2c · 10 · 15/3c · STAYs 0 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C2✗ -853 · C4✗ -1855 · C1✗ -2125
  - card 20 **4** · 33 cards left · board 12/2c · 20/2c · 20/2c · 15/3c · STAYs 0 · busts 0
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C1 -257 · C2✗ -1170
  - card 21 **8** · 32 cards left · board 12/2c · 20/2c · 20/2c · 19/4c · STAYs 0 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2✗ 0 · C1 -995 · C4✗ -1531  → played move -995
  - card 22 **9** · 31 cards left · board 20/3c · 20/2c · 20/2c · 19/4c · STAYs 0 · busts 0 · the bust
    played **C2** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ -1 · C4✗ -1476  → played move -1

**Bust at card 29** (10, 24 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 23 **6** · 30 cards left · board 20/3c · – · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -1841 · C3✗ -1856 · C4✗ -3266
  - card 24 **5** · 29 cards left · board 20/3c · 6 · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -2364 · C3✗ -2376 · C4✗ -3871
  - card 25 **10** · 28 cards left · board 20/3c · 11/2c · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** (+400) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -1717 · C3✗ -1725 · C4✗ -3157
  - card 26 **7** · 27 cards left · board 20/3c · – · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -1776 · C3✗ -1786 · C4✗ -3139
  - card 27 **4** · 26 cards left · board 20/3c · 7 · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -2488 · C3✗ -2499 · C4✗ -3965
  - card 28 **5** · 25 cards left · board 20/3c · 11/2c · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C3✗ -6 · C2 -205 · C4✗ -1382  → played move -205
  - card 29 **10** · 24 cards left · board 20/3c · 16/3c · 20/2c · 19/4c · STAYs 0 · busts 1 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C3✗ -12 · C2✗ -1155 · C4✗ -1322

**Bust at card 32** (10, 21 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 26 **7** · 27 cards left · board 20/3c · – · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -1776 · C3✗ -1786 · C4✗ -3139
  - card 27 **4** · 26 cards left · board 20/3c · 7 · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1✗ -2488 · C3✗ -2499 · C4✗ -3965
  - card 28 **5** · 25 cards left · board 20/3c · 11/2c · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C3✗ -6 · C2 -205 · C4✗ -1382  → played move -205
  - card 29 **10** · 24 cards left · board 20/3c · 16/3c · 20/2c · 19/4c · STAYs 0 · busts 1
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C3✗ -12 · C2✗ -1155 · C4✗ -1322
  - card 30 **10** · 23 cards left · board – · 16/3c · 20/2c · 19/4c · STAYs 0 · busts 2
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -4191 · C3✗ -4191 · C4✗ -4191
  - card 31 **10** · 22 cards left · board 10 · 16/3c · 20/2c · 19/4c · STAYs 0 · busts 2
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -2586 · C3✗ -2586 · C4✗ -2586
  - card 32 **10** · 21 cards left · board 20/2c · 16/3c · 20/2c · 19/4c · STAYs 0 · busts 2 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ 0 · C4✗ 0

## deck 154: sf 1,600 (p4frozen 6,850) · busts 3

**Bust at card 24** (8, 29 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 18 **5** · 35 cards left · board – · 18/2c · 14/2c · s17/2c · STAYs 1 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C4 -128 · C3 -467 · C2✗ -3343
  - card 19 **10** · 34 cards left · board 5 · 18/2c · 14/2c · s17/2c · STAYs 1 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C4 -112 · STAY C2→C2 -680 · STAY C3→C3 -1021 · STAY C1→C1 -1553 · STAY C4→C4 -1645
  - card 20 **10** · 33 cards left · board 15/2c · 18/2c · 14/2c · s17/2c · STAYs 1 · busts 0
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · STAY C1→C1 -624 · STAY C2→C2 -659 · STAY C3→C3 -910 · STAY C4→C4 -1631 · C1✗ -2158
  - card 21 **10** · 32 cards left · board 15/2c · 18/2c · 14/2c · 17/3c · STAYs 1 · busts 0
    played **STAY C1→C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: STAY C4→C4 0 · STAY C2→C2 -4 · STAY C1→C1 -16 · STAY C3→C3 -421 · C1✗ -1113 · C4✗ -1134  → played move -16
  - card 22 **2** · 31 cards left · board 10 · 18/2c · 14/2c · 17/3c · STAYs 0 · busts 0
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C1 -12 · C3 -772 · C2 -1026
  - card 23 **10** · 30 cards left · board 10 · 18/2c · 14/2c · 19/4c · STAYs 0 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -1555 · C4✗ -1623 · C3✗ -1735
  - card 24 **8** · 29 cards left · board 20/2c · 18/2c · 14/2c · 19/4c · STAYs 0 · busts 0 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C4✗ -1180 · C2✗ -1290 · C3✗ -1577

**Bust at card 31** (10, 22 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 25 **7** · 28 cards left · board – · 18/2c · 14/2c · 19/4c · STAYs 0 · busts 1
    played **C3** (+400) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1 -1320 · C2✗ -4724 · C4✗ -4745
  - card 26 **10** · 27 cards left · board – · 18/2c · – · 19/4c · STAYs 0 · busts 1
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -3266 · C4✗ -3397
  - card 27 **6** · 26 cards left · board 10 · 18/2c · – · 19/4c · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1 -52 · C4✗ -3554 · C2✗ -3566
  - card 28 **10** · 25 cards left · board 10 · 18/2c · 6 · 19/4c · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1 -255 · C2✗ -2463 · C4✗ -2563
  - card 29 **9** · 24 cards left · board 10 · 18/2c · 16/2c · 19/4c · STAYs 0 · busts 1
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C3✗ -1497 · C2✗ -1779 · C4✗ -1810
  - card 30 **4** · 23 cards left · board 19/2c · 18/2c · 16/2c · 19/4c · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -885 · C4✗ -1568 · C2✗ -2201
  - card 31 **10** · 22 cards left · board 19/2c · 18/2c · 20/3c · 19/4c · STAYs 0 · busts 1 · the bust
    played **C3** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3✗ 0 · C1✗ -204 · C4✗ -662 · C2✗ -1658

**Bust at card 34** (9, 19 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 28 **10** · 25 cards left · board 10 · 18/2c · 6 · 19/4c · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1 -255 · C2✗ -2463 · C4✗ -2563
  - card 29 **9** · 24 cards left · board 10 · 18/2c · 16/2c · 19/4c · STAYs 0 · busts 1
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C3✗ -1497 · C2✗ -1779 · C4✗ -1810
  - card 30 **4** · 23 cards left · board 19/2c · 18/2c · 16/2c · 19/4c · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -885 · C4✗ -1568 · C2✗ -2201
  - card 31 **10** · 22 cards left · board 19/2c · 18/2c · 20/3c · 19/4c · STAYs 0 · busts 1
    played **C3** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3✗ 0 · C1✗ -204 · C4✗ -662 · C2✗ -1658
  - card 32 **10** · 21 cards left · board 19/2c · 18/2c · – · 19/4c · STAYs 0 · busts 2
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -4043 · C2✗ -4043 · C4✗ -4043
  - card 33 **5** · 20 cards left · board 19/2c · 18/2c · 10 · 19/4c · STAYs 0 · busts 2
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -2995 · C2✗ -2995 · C4✗ -2995
  - card 34 **9** · 19 cards left · board 19/2c · 18/2c · 15/2c · 19/4c · STAYs 0 · busts 2 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ 0 · C3✗ 0 · C4✗ 0

## deck 24: sf 2,450 (p4frozen 2,000) · busts 3

**Bust at card 20** (8, 33 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 14 **10** · 39 cards left · board 14/2c · 20/2c · 17/3c · 16/2c · STAYs 1 · busts 0
    played **STAY C2→C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: STAY C2→C2 0 · STAY C4→C4 -855 · STAY C3→C3 -925 · C2✗ -1264 · STAY C1→C1 -1536 · C4✗ -2007
  - card 15 **6** · 38 cards left · board 14/2c · 10 · 17/3c · 16/2c · STAYs 0 · busts 0
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1 -239 · C3✗ -1726 · C4✗ -1732
  - card 16 **6** · 37 cards left · board 14/2c · 16/2c · 17/3c · 16/2c · STAYs 0 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -582 · C3✗ -1074
  - card 17 **4** · 36 cards left · board 20/3c · 16/2c · 17/3c · 16/2c · STAYs 0 · busts 0
    played **C3** (+400) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C2 -2781 · C1✗ -4103
  - card 18 **7** · 35 cards left · board 20/3c · 16/2c · – · 16/2c · STAYs 0 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -1560 · C2✗ -1879
  - card 19 **7** · 34 cards left · board 20/3c · 16/2c · 7 · 16/2c · STAYs 0 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C1✗ -887 · C2✗ -1311
  - card 20 **8** · 33 cards left · board 20/3c · 16/2c · 14/2c · 16/2c · STAYs 0 · busts 0 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ -439 · C3✗ -851

**Bust at card 32** (10, 21 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 26 **5** · 27 cards left · board 18/2c · – · 7 · 16/2c · STAYs 0 · busts 1
    played **C4** (+650) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C3 -1654 · C2 -1746 · C1✗ -4938
  - card 27 **10** · 26 cards left · board 18/2c · – · 7 · – · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3 -20 · C1✗ -3824
  - card 28 **10** · 25 cards left · board 18/2c · 10 · 7 · – · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C4 -23 · C2 -84 · C1✗ -3518
  - card 29 **10** · 24 cards left · board 18/2c · 10 · 17/2c · – · STAYs 0 · busts 1
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C2 -28 · C3✗ -2866 · C1✗ -2868
  - card 30 **8** · 23 cards left · board 18/2c · 10 · 17/2c · 10 · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3✗ -2406 · C1✗ -2415
  - card 31 **6** · 22 cards left · board 18/2c · 18/2c · 17/2c · 10 · STAYs 0 · busts 1
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C1✗ -1481 · C3✗ -1850
  - card 32 **10** · 21 cards left · board 18/2c · 18/2c · 17/2c · 16/2c · STAYs 0 · busts 1 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C4✗ -333 · C3✗ -384

**Bust at card 35** (10, 18 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 29 **10** · 24 cards left · board 18/2c · 10 · 17/2c · – · STAYs 0 · busts 1
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C2 -28 · C3✗ -2866 · C1✗ -2868
  - card 30 **8** · 23 cards left · board 18/2c · 10 · 17/2c · 10 · STAYs 0 · busts 1
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3✗ -2406 · C1✗ -2415
  - card 31 **6** · 22 cards left · board 18/2c · 18/2c · 17/2c · 10 · STAYs 0 · busts 1
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C1✗ -1481 · C3✗ -1850
  - card 32 **10** · 21 cards left · board 18/2c · 18/2c · 17/2c · 16/2c · STAYs 0 · busts 1
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C4✗ -333 · C3✗ -384
  - card 33 **10** · 20 cards left · board – · 18/2c · 17/2c · 16/2c · STAYs 0 · busts 2
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -5996 · C3✗ -5996 · C4✗ -5996
  - card 34 **10** · 19 cards left · board 10 · 18/2c · 17/2c · 16/2c · STAYs 0 · busts 2
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -4632 · C3✗ -4632 · C4✗ -4632
  - card 35 **10** · 18 cards left · board 20/2c · 18/2c · 17/2c · 16/2c · STAYs 0 · busts 2 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ 0 · C3✗ 0 · C4✗ 0

## deck 356: sf 3,950 (p4frozen 6,050) · busts 3

**Bust at card 22** (6, 31 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 16 **10** · 37 cards left · board 8 · 15/2c · 9 · 14/2c · STAYs 1 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C3 -27 · STAY C2→C2 -682 · STAY C4→C4 -983 · STAY C3→C3 -1186 · STAY C1→C1 -1301
  - card 17 **10** · 36 cards left · board 18/2c · 15/2c · 9 · 14/2c · STAYs 1 · busts 0
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · STAY C1→C1 -469 · STAY C2→C2 -597 · STAY C4→C4 -932 · STAY C3→C3 -1327 · C1✗ -2207
  - card 18 **8** · 35 cards left · board 18/2c · 15/2c · 19/2c · 14/2c · STAYs 1 · busts 0
    played **STAY C1→C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: STAY C1→C1 0 · STAY C3→C3 -146 · STAY C2→C2 -601 · STAY C4→C4 -1015 · C3✗ -1575 · C1✗ -1771
  - card 19 **5** · 34 cards left · board 8 · 15/2c · 19/2c · 14/2c · STAYs 0 · busts 0
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C1 -539 · C4 -676 · C3✗ -1938
  - card 20 **9** · 33 cards left · board 8 · 20/3c · 19/2c · 14/2c · STAYs 0 · busts 0
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -1072 · C3✗ -1504 · C4✗ -2050
  - card 21 **5** · 32 cards left · board 17/2c · 20/3c · 19/2c · 14/2c · STAYs 0 · busts 0
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C2✗ -334 · C3✗ -777 · C1✗ -997
  - card 22 **6** · 31 cards left · board 17/2c · 20/3c · 19/2c · 19/3c · STAYs 0 · busts 0 · the bust
    played **C3** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3✗ 0 · C4✗ -2 · C2✗ -150 · C1✗ -890

**Bust at card 39** (10, 14 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 33 **7** · 20 cards left · board s18/3c · 13/2c · 5 · 3 · STAYs 0 · busts 1
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C1 -1 · C2 -25 · C3 -877  → played move -1
  - card 34 **2** · 19 cards left · board 15/4c · 13/2c · 5 · 3 · STAYs 0 · busts 1
    played **C1** (+800) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C3 -1100 · C4 -1180 · C2 -1240
  - card 35 **10** · 18 cards left · board – · 13/2c · 5 · 3 · STAYs 0 · busts 1
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C3 -69 · C4 -189 · C2✗ -2153
  - card 36 **10** · 17 cards left · board 10 · 13/2c · 5 · 3 · STAYs 0 · busts 1
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C3 -129 · C4 -254 · C2✗ -1812
  - card 37 **10** · 16 cards left · board 20/2c · 13/2c · 5 · 3 · STAYs 0 · busts 1
    played **C3** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C4 -153 · C1✗ -1022 · C2✗ -1451
  - card 38 **10** · 15 cards left · board 20/2c · 13/2c · 15/2c · 3 · STAYs 0 · busts 1
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C4 0 · C1✗ -417 · C2✗ -768 · C3✗ -972
  - card 39 **10** · 14 cards left · board 20/2c · 13/2c · 15/2c · 13/2c · STAYs 0 · busts 1 · the bust
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ -249 · C3✗ -551

**Bust at card 45** (10, 8 cards left; every action of that moment busts: yes – no STAY left (0) and no lane takes it). The 6 decisions before it:
  - card 39 **10** · 14 cards left · board 20/2c · 13/2c · 15/2c · 13/2c · STAYs 0 · busts 1
    played **C1** (BUST) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ -249 · C3✗ -551
  - card 40 **10** · 13 cards left · board – · 13/2c · 15/2c · 13/2c · STAYs 0 · busts 2
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -3423 · C3✗ -3423
  - card 41 **A** · 12 cards left · board 10 · 13/2c · 15/2c · 13/2c · STAYs 0 · busts 2
    played **C1** (+400) · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2 -274 · C3 -2395
  - card 42 **2** · 11 cards left · board – · 13/2c · 15/2c · 13/2c · STAYs 0 · busts 2
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C3 0 · C2 -22 · C1 -707  → played move -22
  - card 43 **7** · 10 cards left · board – · 15/3c · 15/2c · 13/2c · STAYs 0 · busts 2
    played **C1** · EXACT values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C4 -680 · C2✗ -2899 · C3✗ -2899
  - card 44 **10** · 9 cards left · board 7 · 15/3c · 15/2c · 13/2c · STAYs 0 · busts 2
    played **C1** · EXACT values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2✗ -2024 · C3✗ -2024 · C4✗ -2024
  - card 45 **10** · 8 cards left · board 17/2c · 15/3c · 15/2c · 13/2c · STAYs 0 · busts 2 · the bust
    played **C1** (BUST) · EXACT values under the engine's objective (points − 3000 per expected bust), relative to the best: C1✗ 0 · C2✗ 0 · C3✗ 0 · C4✗ 0


# The 4 largest paired losses (sf − p4frozen)

## deck 314: sf 1,200 vs p4frozen 9,300 (-8100) · busts 3 vs 0
  - card 4 **7** · 49 cards left · board 3 · 7 · 10 · – · STAYs 2 · busts 0 · first different decision – p4frozen played C4
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C4 -214 · C3 -353 · C1 -790

## deck 3: sf 800 vs p4frozen 6,700 (-5900) · busts 3 vs 2
  - card 4 **10** · 49 cards left · board 4 · 2 · 10 · – · STAYs 2 · busts 0 · first different decision – p4frozen played C2
    played **C1** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C2 -7 · C4 -60 · C3 -318

## deck 649: sf 4,900 vs p4frozen 10,300 (-5400) · busts 2 vs 0
  - card 5 **6** · 48 cards left · board 9 · 4 · 3 · s11 · STAYs 2 · busts 0 · first different decision – p4frozen played C1
    played **C4** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C1 0 · C4 -55 · C2 -119 · C3 -145 · STAY C1→C1 -932 · STAY C2→C2 -1178  → played move -55

## deck 154: sf 1,600 vs p4frozen 6,850 (-5250) · busts 3 vs 1
  - card 5 **8** · 48 cards left · board 11/2c · 8 · 5 · – · STAYs 2 · busts 0 · first different decision – p4frozen played C3
    played **C2** · estimated (40k nodes) values under the engine's objective (points − 3000 per expected bust), relative to the best: C2 0 · C3 -1 · C4 -4 · C1 -810

