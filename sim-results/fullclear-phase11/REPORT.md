# Phase 11 — "use all 52 cards, leave nothing on the table": what the mathematics allows

Date: 2026-09-26. Question: *knowing the randomness of the cards and the rules, what is the best mathematical way
to predict and play so that all 52 cards are used and none are left on the table?* Criteria were written before
the runs (`ACCEPTANCE.md`). Every claim below was produced by code and then re-derived by an independent reviewer
with separate code (a 12-agent build → adversarial review → fix workflow); three wording errors the reviewers
found were corrected, no number changed.

## The answer in five lines

1. **Prediction is exactly card counting.** With a fair shuffle the next card is rank r with probability
   (copies of r left) ÷ (cards left), and the order of the cards you have not seen carries no further information.
   Nothing can predict better — the engine already uses these exact probabilities on every decision.
2. **The best possible play is the Bellman equation** — pick the move with the highest expected final score,
   averaging over every card that can come next. It can be solved exactly for the last 12 cards (the engine does);
   solving it from the first card would need ≈ 2 × 10¹⁴ states — about 13 CPU-years and 4 petabytes — so before
   the endgame the engine approximates it with a search and a learned value estimate.
3. **Using all 52 cards is almost never possible.** A game that scores every card must have *exactly* one shape:
   fifteen 3-card 21s + one Ace-and-ten + one five-card hand totalling exactly 14 — no STAY, no bust, no 4-card 21,
   no five-card 21. Even a player who **knew the whole deck order in advance** could do it on only
   **24–27 % of decks**; averaged over all decks the most cards anyone can use is **50.9 of 52**.
4. **Our engine uses 44.9 cards** on the same decks (never all 52 in 300 games). The gap to perfect foresight is
   6.0 cards per game — mostly the price of not knowing the order, partly because the engine plays for points
   (streaks) rather than for cards.
5. **Pushing the engine to use more cards loses points.** Rewarding every used card made it use +0.4 more cards
   and score 17–466 points *less*. The points are in *when* cards clear (consecutive clears pay +250 / +500 /
   +1,000), not in how many are used.

## 1. Prediction: card counting is all there is

- Under a uniform shuffle, given everything seen so far, the unseen cards are a uniformly random arrangement of the
  remaining counts. So the count vector is a *sufficient statistic*: the order in which past cards came adds
  nothing. Checked exactly: summing the next-card uncertainty over a whole deck gives 140.07 bits =
  log₂(52! / (4!⁹ · 16!)), the entropy of a deck, as the chain rule requires; P(card k is a ten) = 16/52 at every k.
- The best possible "guess the next rank" player names it correctly **17.6 times per 52 cards** (16 without
  counting). Card counting helps the *decisions* (which lane can take a ten now), not the guessing.
- The project's shuffler passes χ² / Rosenblatt tests on 104 million conditional draws, replicated on a second
  2-million-deck sample. The real game's shuffle is unknown; if it were not fair, that would be the only way to
  predict better — nothing in the recorded games suggests it.

## 2. What a game that uses every card must look like

The deck's cards add up to 340 (aces as 1). Every clear is a 21 (hard total 21, or 11 with an ace counted as 11)
or a five-card hand under 21. Counting both the pip total and the card count (52 is 1 more than a multiple of 3)
leaves exactly one solution:

| clears in a full clearance | count |
|---|---:|
| 3-card 21s (7-7-7 counts as one) | 15 |
| Ace + ten | 1 |
| five-card hand under 21, hard total exactly 14 | 1 |
| 4-card 21s, five-card 21s, STAYs, busts | 0 |
| **total clears** | **17** (3.06 cards per clear) |

- 21s alone can never use the deck: 340 = 21h + 11s has no solution with at most 4 aces.
- 35 distinct ways exist to split a deck like this; a constructed order replayed through the real game scores all
  52 cards. Such a game scores at least 8,200 (7,200 in hands + the 1,000 perfect-deck bonus) before streak
  bonuses, and at most 15,400 with perfect timing.
- A deck can hold at most **5** five-card hands (the 30 smallest cards sum to 128 > 6 × 21) — why a
  "five-card only" plan cannot work (phase 10).
- The tens: a clear holds at most 2 tens (only as ten-ten-Ace, the Ace last); a five-card hand at most 1; scoring
  all 16 tens needs at least 12 clears that contain a ten.
- End of deck: one card can never clear an empty lane, so with one card left and an empty board that card is
  always stranded; with m unfinished lanes, n cards to come and s STAYs, leaving nothing stranded requires
  m ≤ n + min(s, n).
- For a player who really wants to try: the unscored pip total P and unscored card count C must always satisfy
  3P − 21C ∈ {−72, −63, −9, 0}. Leaving that set proves a full clearance has become impossible (staying inside it
  proves nothing).

## 3. The ceiling: a player who sees the whole deck in advance

`scripts/fullClear.ts` (exact dynamic programme over the known order, real rules; cross-checked against an
independent search in the tests and by the reviewer's own C program on every deck):

| 202 decks, VALIDATION 460,000–460,201 | perfect foresight | production engine, same decks |
|---|---:|---:|
| all 52 cards scored (no STAY, no bust) | **48 decks (23.8 %)**, 95 % CI 18.4–30.1 % | **0 decks** |
| most cards scored, real resources | **50.89** mean, median 51 | **44.87** mean |
| distribution | 52: 48 · 51: 108 · 50: 26 · 49: 16 · 48: 3 · 47: 1 | best game 51 (1 of 300) |

- On 3,000 other decks the foresight rate is 26.5 % ± 1.6 % — the same answer.
- STAYs mattered for foresight (they added cards on 45 decks); busts never did.
- A player without foresight who plays *only* for a full clearance (sampling possible futures) managed it on
  **0.5 %** of decks (a heuristic, so a lower bound; the best achievable rate lies between that and 26.5 %).
- The engine's 6.0-card gap to the ceiling (paired, same decks) is an upper bound on what better play could
  recover in *cards* — and it is not all information: the engine optimises points, the ceiling optimises cards.

## 4. Can the engine be steered toward using every card? (300 paired decks, VALIDATION 460,000–460,299)

`optimal@pcard=X`: the engine decides as if every card that ends in a scoring clear were worth X extra points
(so every card thrown away by a STAY, lost in a bust or left in a lane costs X in its eyes). Games are scored with
the real rules.

| | production | X = 60 | X = 150 | X = 400 |
|---|---:|---:|---:|---:|
| average | **8,742** | 8,725 | 8,601 | 8,277 |
| vs production (95 % CI) | — | −18 (−141 … +106) | −141 (−280 … −2) | −466 (−629 … −303) |
| cards scored / game | 44.75 | 45.13 | 44.97 | 44.86 |
| paired change in cards scored | — | **+0.38** (+0.07 … +0.70) | +0.22 (−0.15 … +0.60) | +0.11 (−0.41 … +0.64) |
| stranded / STAY / busted | 2.58 / 3.53 / 0.97 | 2.33 / 3.47 / 0.85 | 2.45 / 3.44 / 0.94 | 2.46 / 3.31 / 1.24 |
| games with all 52 used | 0 % | 0 % | 0 % | 0 % |
| games with nothing stranded | 13.3 % | 16.0 % | 12.7 % | 10.7 % |

- Card usage barely moves (at most +0.4 cards) and the score falls as X rises. Across games, using one more card
  goes with ~+260 points — but that is because good decks allow both; forcing card use does not buy points.
- Caveat found by the reviewer: inflating every clear's value also widens the point gaps the search uses to stop
  early, so part of each loss may be less search rather than the objective. On the smoke decks correcting for it
  (`gapscale`) changed no move; given the monotone losses it cannot turn these results around.

## 5. What this means for play

- Play for points, not for cards. The engine already uses ~86 % of the deck; the missing ~7 cards are the price of
  the two safety STAYs, lanes still building when the deck ends, and the odd bust.
- The only "prediction" there is — the count — matters most for the tens: 16 of 52 cards, and a lane at 12 or
  more can never take one again.
- A full clearance is a lottery ticket (≤ 26.5 % even with perfect knowledge, ~0.5 % in practice) that forbids
  five-card 21s and four-card 21s; chasing it costs points.

## Reproduce

```
npx tsx scripts/deckMath.ts --sections 1,2,3,4,5      # facts 1–5 (≈ 20 s); --sections 6 and 7 ≈ 5 min each
npx tsx scripts/fullClear.ts --set validation --start 460000 --games 202 --out <file>
npx tsx scripts/cardFlowReport.ts sim-results/tournament/stage1-T2.json --engines optimal,optimal@pcard=60,optimal@pcard=150,optimal@pcard=400
```
