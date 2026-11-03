# The dream game, the foresight ceiling, and the mathematics of setups (phase 12, 2026-09-26)

Question: *knowing all the cards in the deck, what is the best way to score the most with all 52 cards — even with the
Holds — if you could put every card down yourself? And then, mathematically, how do we score the most by making great
setups in the real game?*

Three tracks, each built by one agent and attacked by an independent reviewer; every number was reproduced by the
reviewer's own code before it went into this report. Details and per-card tables: `dream-deck.md`, `clairvoyant.md`,
`setups.md` (all in this folder, with the machine-readable JSONs).

## 1. The dream game: **15,650 points** — and it does *not* use all 52 cards

If you could choose the order of the 52 cards and every placement, the highest score the rules allow is **15,650**,
proved optimal by an exact integer programme (HiGHS, gap 0) and by an independent analytic bound, and demonstrated by an
explicit 52-card game replayed through both game engines (`npx tsx scripts/dreamDeck.ts witness`).

| ingredient | count | points |
|---|---:|---:|
| A + ten (the only 2-card clear; capped by the 4 aces) | 4 | 1,600 |
| 3-card 21 with one ten: 2-9-T ×3, 3-8-T ×4, 4-7-T, 5-6-T ×4 | 12 | 4,800 |
| 4-card 21: 4-4-4-9 | 1 | 400 |
| 7-7-7 | 1 | 600 |
| four chains of four consecutive clears (+250 +500 +1,000 each) | 4 | 7,000 |
| a closing chain of two | 1 | 250 |
| Perfect deck (52 cards placed, no bust) | | 1,000 |
| **total: 18 clears, 51 cards scored, one 2 stranded** | | **15,650** |

The order (T = any ten): `AAAA TTTT 29 29 29 38 TTTT 38 38 38 444 TTT9 47 56 56 56 TTTT 56 77 T7 2` — build four
lanes, fire four clears in a row, repeat four times, then one last pair.

What it teaches:

- **Count clears, not cards.** 18 clears is the ceiling (19 would need 53 cards), and the optimum reaches it by
  *leaving one card unscored on purpose*. Forcing all 52 cards to score costs 250 points (15,400: 17 clears and an
  800-point five-card hand). "Use all 52 cards" is not the right goal — the right goal is 18 clears in chains of four.
- **A + ten is the most valuable hand per card in the game** (a clear for two cards). Removing it costs 450 points; the
  7-7-7 is worth 200, the 4-card 21 only 50.
- **The tens dictate the shape.** All 16 tens must be scored, a clear holds at most one ten unless it is T-T-A, and the
  aces are better spent on A+T — so 16 of the 18 clears are "a ten plus a pair adding to 11" (2-9, 3-8, 4-7, 5-6).
- **Five-card 21s do not pay, even when you control the deck.** Best game with one five-card 21: 15,600; with two
  14,400; three 13,450; four 12,250; five cannot fit without busting. At most **four** five-card hands of any kind fit a
  bust-free game (phase 11's "at most 5" was a pip bound; the exact answer is 4).
- **Holds and busts are useless when you control the deck:** the optimum needs no Hold, and no game with a bust can
  exceed 14,650 (the Perfect bonus is never repaid).
- **The streak rule is worth 7,050 of the 15,650.** Without it the same deck is worth 8,600: the points are in *when*
  you clear, not *what* you clear.

## 2. Knowing the order but not choosing it: the perfect-foresight ceiling on real decks

`scripts/clairvoyant.ts` solves each shuffled deck exactly with the whole order known in advance (no deliberate busts;
allowing them gained 0 on the 6 decks tested). 97 of the tournament's decks (VALIDATION 470,000–470,096), paired with
the production engine's scores on the same decks:

| | perfect foresight | production engine (optimal-7) |
|---|---:|---:|
| average | **13,148** (min 11,900, max 14,050) | 8,790 |
| streak points | **5,296** | 1,508 |
| chains of four per deck | **2.56** (2 or 3 on 96 of 97 decks) | 0.14 |
| chains of two per deck | 0.69 | 2.30 |
| clears per deck | ≈ 15.6 | 14.3 |
| five-card 21s / five-card hands per deck | 0.66 / 0.52 | 0.69 / 0.90 |
| Holds used | 1.96 (both on 93 of 97 decks) | 1.78 |
| games scoring all 52 cards | 0 of 97 | 0 of 97 |

- **The gap is 4,358 points per deck, and 87 % of it is streak structure** (3,789 points): the clairvoyant clears only
  ~1.3 more lanes than the engine but arranges them into 2–3 chains of four per deck, where the engine gets 0.14. The rest
  is 227 points of Perfect bonus (the engine's 0.41 busts) and 342 points of extra clears.
- **Even with perfect foresight the best deck in the sample is 14,050**, 1,600 below the dream game: a random order
  never deals the right cards at the right time.
- **Perfect foresight uses both Holds on 96 % of decks and never scores all 52 cards.** Throwing a few cards away to
  line up a chain of four is worth more than scoring them.
- This 4,358 is the value of *perfect* prediction, not an amount a better predictor can collect: the count of the
  remaining cards is all the information a fair shuffle leaves (phase 11).

## 3. Great setups: the exact mathematics

All probabilities below are exact, derived from the column table for a fresh deck minus the lane's own cards
(`npx tsx scripts/setupStats.ts exact`; every figure re-derived by the reviewer's independent brute force).

**Single lanes** — a lane of 1–3 cards can be cleared by exactly one rank:

| armed lane | what clears it | P(next card clears) |
|---|---|---:|
| hard 11 without an ace (5-6, 4-7, 2-3-6…), or a lone ace | a ten (16 copies) | **32 %** |
| any other short lane (T-5 needs a 6, 9-9 needs a 3, T-T needs an ace…) | one rank (4 copies) | **8 %** (6 % if a copy is already on the board, 4 % for 7-7) |
| 4 cards at hard ≤ 11 — the **flexible finisher** | any card (800 / 1,000) | **100 %** |
| 4 cards at hard 12 — a **partial finisher** | anything but a ten | 67 % |
| 4 cards at hard 16 | a card ≤ 5 | 33 % |
| 4 cards at hard 20 | an ace | 4–8 % |

**Boards** — the next card fires with probability = (cards that clear something) ÷ (cards left):

| board | P(next card fires) | P(all four fire in a row) | expected streak points |
|---|---:|---:|---:|
| four narrow lanes (each needs one small rank) | 36 % | **0.19 %** | 37 |
| ten-lane + three narrow lanes | 57 % | 0.6 % | 86 |
| hard-12 partial finisher + three narrow | 69 % | 1.2 % | 135 |
| flexible finisher + three narrow | 100 % | 2.0 % | 215 |
| flexible finisher + ten-lane + two narrow | 100 % | 5.9 % | 416 |
| four hard-12 partial finishers | 56 % | 8.2 % | 237 |
| two flexible finishers + ten-lane + narrow | 100 % | 28 % | 965 |
| three hard-12 partials + a ten-lane | 100 % | 33 % | 851 |
| four flexible finishers | 100 % | **100 %** | 1,750 |

**Order matters as much as the board.** Spending the finisher on a card that could also clear a narrow lane cuts the
chance of a chain of four by 3–4× (finisher + three narrow: 2.0 % → 0.56 %; 215 → 105 streak points). The rule: while
more cards are to come, clear the narrow lane whenever the card allows it and keep the sure lane for last.

## 4. What the production engine actually does (215 decks, 11,149 decisions, decisions unchanged by the logging)

- All four lanes are armed on **13 % of decisions** (6.8 per game); of those, all four fire **2.2 %** of the time.
- Chains per game: 6.4 single clears, 2.5 chains of two, 0.86 of three, **0.15 of four**. Step probabilities
  36 % (1→2), 31 % (2→3), **18.5 % (3→4)**.
- **Chains die of empty boards, not of mistakes.** After three clears at most one lane still holds cards; at streak 3
  that lane was empty 7 % of the time, held cards nothing could clear 27 %, was a narrow lane 48 % (fired 19 %), a
  ten-lane 14 % (fired 52 %), a partial finisher 4 % — and *never* a flexible finisher.
- **The engine deliberately declines 29 % of its scoring chances at streak 0** to keep building (7 % at streak 1, 2 % at
  streak 2, 0 % at streak 3). Its firing decisions are the search's, and the tournament score vouches for them.
- Streak points are 17 % of the score (1,522 per game): 40 % from chains of two, 42 % from three, 17 % from four.
- Price list at streak 0 (measured): four lanes armed with a flexible finisher → **417 streak points**, a chain of four
  15 % of the time; four armed with complete coverage late in the deck → 690 (24 %); four armed at coverage 0.7–1 → 278;
  at 0.35–0.5 (typically four narrow lanes) → 50; three armed with a finisher → 118; anything with ≤ 2 armed lanes → ≤ 18.

## 5. How to score the most — the rules, with their numbers

1. **Play for 18 clears in chains of four, not for 52 cards.** Every game that scores all 52 cards is worth less than
   the best game that strands one; the perfect-foresight lines never score all 52 either.
2. **Blackjacks first.** A + ten is the cheapest clear there is (2 cards, 400 + its share of the chain). Never bury an
   ace in a 3-card hand if a ten can come to it: a lone ace fires 31 % of the time, a ten-lane 32 %.
3. **Build ten-lanes (hard 11 in two cards: 5-6, 4-7, 3-8, 2-9).** They fire 4× as often as any other short lane and they
   are what the dream game is made of. A board of ten-lane + three narrow lanes fires on 57 % of cards.
4. **Never wait for the same rank twice.** Two lanes needing a 6 fire together 8.3 %, no better than one; coverage of
   *different* ranks is what makes a board fire (4 narrow lanes with 4 different outs: 36 %).
5. **A chain of four needs a four-card lane.** Boards of short lanes only complete a chain of four ≤ 1 % of the time
   (≤ 105 streak points). One hard-12 partial finisher (a 4-card lane whose fifth card is anything but a ten) lifts that
   to 135–313; a flexible finisher (4 cards, hard ≤ 11) to 215–416; two sure lanes to 600–965. Build them from low cards
   (2s, 3s, aces) that are not needed for the ten-lanes.
6. **Keep the sure one for last.** Fire the narrow lane when its card comes; use the finisher only when nothing else
   clears or on the last card. Greedy firing halves the streak points of every board in the table.
7. **Do not decline clears once a streak is alive** (the engine declines 7 % at streak 1, 2 % at streak 2, 0 % at 3) —
   but at streak 0 it is right to skip a lone 400 to finish a better board: the engine does so 29 % of the time.
8. **Holds are for throwing away what cannot be a 21** — the ten-heavy lane at 18–20 — so that lane can be rebuilt as a
   ten-lane; perfect foresight spends both Holds on 96 % of decks. Never Hold while a streak is alive (the engine: 0 of
   387 Holds).
9. **Five-card 21s are a bonus, not a plan** (phase 10: chasing them costs 160–740 points; even the dream game has
   none). Take one when the finisher is the last lane standing in a chain, not instead of a short 21.
10. **The realistic target.** Perfect foresight on a real deck averages 13,150; the engine 8,814; a 10,000+ game is one
    in six. The 4,358-point gap is almost all "chains of four vs chains of two", which is information the shuffle does
    not give away — the setups above are how you buy as much of it as the cards allow.

## Files

| what | where |
|---|---|
| dream game solver (enumeration, ILP, witness on both engines, 17 tests) | `scripts/dreamDeck.ts`, `scripts/dreamDeck.py`, `src/tests/dreamDeck.test.ts`, `dream-deck.md/.json` |
| perfect-foresight DP with line statistics, 97 decks | `scripts/clairvoyant.ts`, `clairvoyant.md`, `clairvoyant-470000.json` |
| exact setup probabilities + 215-deck engine measurement, 9 tests | `scripts/setupStats.ts`, `src/tests/setupStats.test.ts`, `setups.md`, `setups.json` |
