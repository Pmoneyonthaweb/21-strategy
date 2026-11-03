# Phase 9 — "use all the cards": three ideas, criteria declared BEFORE the runs

Baseline: production `optimal` (optimal-5). Where its cards go (60 live games, 2026-09-26): 45.1 of 52
scored (86.7 %), 3.0 stranded in lanes at the end, 3.0 removed by a STAY, 0.9 lost in busts. 69 % of all
clears are 3-card 21s at ~172 points per card; five-card hands pay 196–223 per card but happen 1.5 times
a game.

## Candidates (every one is optimal-5 plus one change, so all keep "never bust when a safe move exists")

1. FIVE-CARD SINK — steer the non-scoring placements into lanes that become flexible finishers
   (4 cards, hard total ≤ 11: clears on ANY next card for 800/1,000). A shaping bonus at every search
   leaf per such lane (half for a 3-card lane at ≤ 8). Two strengths:
   - `sink150` `optimal@sink=150`
   - `sink400` `optimal@sink=400`
2. CHOICE-AWARE CHAIN — `chain` `optimal@chain=1`. The chain evaluator stops always spending the
   highest-paying lane and picks the lane that maximises points now plus what the remaining lanes can
   still score on the next cards. Verified before the run: never worse than greedy on 4,000 random
   boards (strictly better on 7.4 %), identical next-card probability, and on the research brief's
   example board the chance of the next two cards both scoring rises from 35 % to 58 %. Measured
   search cost: 1.04× at equal nodes, so equal-node and equal-time are the same test here.
   CAVEAT: the value model was fitted to the greedy statistics and is NOT refitted here.
3. END-OF-DECK FINISHING — the exact endgame solver starts earlier, so stranded lanes are planned
   exactly for longer. Measured cost: 3.1× (12 cards) and 4.4× (13 cards) compute per game.
   - `eg12` `optimal@eg=12`
   - `eg13` `optimal@eg=13`

## Screening — 300 paired decks, VALIDATION 440,000–440,299 (never used before)
Drop a candidate whose paired mean is worse than −100 points/game, or whose avoidable busts rise
above 0.01/game. At most one candidate per idea goes to the final (the better of the two strengths).
If two ideas both clear screening with a positive point estimate, their COMBINATION also goes to the
final — declared here, not decided after seeing the final.

## Final — 1,000 paired decks, VALIDATION 450,000–450,999 (never used before)
PROMOTE only if ALL of:
1. paired mean difference > 0 AND the 95 % CI lower bound > 0;
2. avoidable busts ≤ 0.01/game (the safety guarantee survives);
3. perfect-run rate not lower by more than 1 percentage point;
4. P10 not lower by more than 150 points;
5. for an endgame-window candidate: live decision latency still fits the 28 ms budget with background
   pre-search (measured with scripts/liveLatency.ts before any promotion).
Several finalists means several comparisons, so a single "significant" result deserves suspicion; every
finalist is reported, winners and losers.

## Reported for every engine
Everything the paired benchmark prints, plus the new CARD FLOW rows: cards scored / stranded / held /
busted per game — the direct test of "are we using more of the deck?".

## Screening result and the finalists it produced (written before the final was launched)

300 decks, `screen-300.json`. Every candidate kept avoidable busts at 0.00. Paired vs production:
sink150 +33.0 (95 % CI −24.3 … +90.3) · sink400 −32.2 (−123.0 … +58.7) · chain +21.5 (−25.9 … +68.9) ·
eg12 +18.8 (−8.3 … +45.9) · eg13 +17.5 (−10.7 … +45.7). None significant at n = 300.

Applying the rules above, mechanically:
- idea 1 → `sink150` (the better strength); idea 2 → `chain`; idea 3 → `eg12` (better and 30 % cheaper than eg13);
- all three ideas cleared screening with a positive point estimate, so their combination goes too:
  `combo` = `optimal@sink=150+chain=1+eg=12`.
Four finalists = four comparisons. Alongside the 95 % intervals the report gives Bonferroni-adjusted
intervals (98.75 % each, ±2.50 SE), and a promotion must also hold under that stricter reading.

Card flow barely moved in screening: cards scored 44.28–44.56 per game for every engine (production
44.45). Whatever these ideas do, they do not materially change HOW MANY cards get used.
