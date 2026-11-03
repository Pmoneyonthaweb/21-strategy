# Phase 13 — the opponent study: criteria declared BEFORE the 400-deck run

## What was measured first (five recorded head-to-heads, identical decks)
| deck | our engine | opponent | margin |
|---|---:|---:|---:|
| v1 | 9,300 | 10,000 | +700 |
| v2 | 8,350 | 8,600 | +250 |
| v3 | 8,600 | 9,500 | +900 |
| v4 | 9,550 | 10,350 | +800 |
| v5 | 8,650 | 9,050 | +400 |
Opponent 9,500 vs 8,890 average, 5–0, +610/game. Every transcription was reproduced through the canonical
engine to his on-screen scores and independently spot-checked frame by frame (0 mismatches).

His last 12 cards were EXACTLY optimal in all five games (0 points left vs the provably best line);
our live play left 75 (v2) and 56 (v3). Our model's worst disagreements with him sit at 13–14 cards left
(v1 #40–44, v4 #40, #43), yet from card 41 the exact solver rates his positions higher than ours.

## Candidates for the "side engine that plays like him"
Chosen by two independent signals, in this order: (1) likeness — which configuration reproduces the most
of his 232 recorded decisions (scripts/opponentFit.ts); (2) the 20×-deeper evaluation of his moves vs ours
(scripts/opponentCompare.ts --nodes 160000). The candidate set is fixed here, before either result is read:
production `optimal`, `p4open`, deeper search (`nodes=16000`, `32000`), a wider exact endgame (`eg=13`, `eg=14`),
late-game deepening (`late=20x4`, `late=20x8`, `late=24x8`), five-card shaping (`sink=150`), chain choice
(`chain=1`). The mimic = the best-likeness configuration among those whose deep-evaluation regret is not worse
than production's. At most TWO candidates go to the 400-deck run beside production.

## The 400-deck run — VALIDATION 480,000–480,399, never used before
Paired: every engine plays the same 400 decks. Reported: mean, median, P10, ≥ 9,000 rate, ≥ 10,000 rate,
Perfect rate, busts (avoidable / unavoidable), streak points, 3- and 4-clear runs, cards scored, paired
difference with 95 % CI and win/loss/tie, and seconds per game.

"MATCHING HIM" means: mean ≥ 9,500 on these decks is NOT the bar (his 9,500 came from five decks he beat us on;
his own 50-game average is 8,799). The bar is the paired difference vs production:
- PROMOTE a candidate only if its paired mean gain is > 0 with the 95 % CI lower bound > 0, avoidable busts stay
  0.00, perfect rate does not fall by more than 1 pp, and live decision latency stays within the 49 ms ceiling
  (late-game deepening multiplies the live time budget — that must be measured with scripts/liveLatency.ts).
- Otherwise production stays and the result is reported as-is, including every candidate that lost.
400 decks resolve a difference of roughly ±35 points/game (paired SE ≈ 17); smaller true effects will read as
"not distinguishable from zero" and are reported that way, not rounded up.

## Also to be reported regardless of the benchmark
The live-vs-simulation endgame gap: whether our exact solver actually finished on the input path in the
recorded games (from the replays' per-decision diagnostics), and what it would take to close it.
