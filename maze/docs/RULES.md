# RULES – the four-column 21 game as the maze project uses it

Rules identity: **Triumph preset, `GAME_RULES`, rules version `r130489e2`** (`src/config/gameRules.ts`, hash of the
canonical rules object, pinned by `src/tests/blitzRules.test.ts`). Every number below is read from that file, from
`src/engine/scoringEngine.ts` (hand resolution), `src/engine/gameEngine.ts` (the single transition function) and
`src/engine/compactGame.ts` (the engine's compact model, cross-checked against `gameEngine` on thousands of random
games by `src/tests/compactGame.test.ts`). Nothing here is taken from memory. The evidence labels (VERIFIED /
OBSERVED / ASSUMED) are the repository's own (`RULE_ASSUMPTIONS` in `gameRules.ts`, shown in the app menu).

The 21 Blitz preset (`src/config/blitzRules.ts`) is **out of scope** for this project: different deck, awards,
wilds, no Holds, a time award. The state contract carries the rules version, so a Blitz dataset can never be mixed in.

## Deck

52 cards, suits irrelevant, ranks merged by value: **A, 2, 3, 4, 5, 6, 7, 8, 9 – four each; ten-value (10, J, Q, K) –
sixteen** (`deckComposition = [4,4,4,4,4,4,4,4,4,16]`). Rank index 0 = Ace … 8 = 9, 9 = ten-value. One pass through
the deck, no reshuffle.

## Board and placement

* **Four columns** (`columnCount = 4`). Each card must be placed on exactly one column; every column is always a
  legal target (no capacity limit other than the hand rules below).
* **Aces** count 1 or 11: a column's best total is `hard + 10` when it holds an Ace and `hard + 10 ≤ 21`, else `hard`
  (`bestTotal`, `handEvaluator.ts`). A **soft 21** (A+10, A+A+9 …) is 21 and clears at once (VERIFIED).
* A column whose **hard** total exceeds 21 **busts** (the soft total is never forced over 21).

## Hands that clear a column (checked after every placement)

| hand | condition | points (`GAME_RULES`) | evidence |
|---|---|---|---|
| 21 | best total = 21, any card count | **400** (`score21`) | VERIFIED |
| Three 7s ("777") | exactly three cards, all 7s (total 21) | **600** (`scoreThreeSevens`) | VERIFIED value; stacking ASSUMED |
| Five-card hand | five cards, not busted (total ≤ 21) | **800** (`scoreFiveCard`) | ASSUMED (clears the moment the 5th card lands) |
| Five-card 21 | five cards totalling exactly 21 | **1,000** (`scoreFiveCard21`) | OBSERVED (recorded 11,000 game) |

**Stacking: HIGHEST award only** (`stacking.mode = 'HIGHEST_ONLY'`): a 7-7-7 is 600 (not 600 + 400), a five-card 21
is 1,000 (not 1,000 + 800 + 400). OBSERVED for the five-card 21; ASSUMED for 7-7-7 and the plain five-card hand.
There is **no separate two-card blackjack award**: A+10 is an ordinary 21 (400).

A clearing hand empties the column. A placement that neither clears nor busts leaves the card in the column.

## Busts and lives

* **3 lives** (`maxLives = 3`). A bust costs one life; the third bust ends the game at once.
* A busted column is **emptied** together with the busting card (`bustClearsColumn = true`, ASSUMED).
* A bust scores nothing and resets the streak.

## Holds ("STAY")

* **2 Holds per game** (`maxHolds = 2`). A Hold empties one non-empty column (its cards are discarded, no points, no
  life lost) and is followed by placing the current card – on the emptied column or any other column. In the app's
  move model a Hold is always "Hold column h, then play the card on column t" (`HOLD_AND_PLAY`); a standalone Hold
  is also accepted by the game engine.
* A Hold does **not** reset the streak (`streak.resetOnHold = false`, ASSUMED) and does **not** forfeit the perfect
  bonus (`perfectBonusRequiresNoHolds = false`, OBSERVED: the 11,000 game used a STAY and was paid the bonus).

## Streak ("consecutive clears")

A streak is the number of consecutive placed cards that each produced a clearing hand. The bonus for the k-th
consecutive clear is added to that hand's points: **k=1: 0 · k=2: +250 ("ON A ROLL") · k=3: +500 ("ON FIRE") ·
k=4: +1,000 ("CRAZY RUN")** (`streakBonusTable = [0,250,500,1000]`, all OBSERVED). A non-scoring placement or a bust
resets the streak to 0; a Hold does not. A 5th consecutive clear is impossible with four columns (every clear empties
a column that needs ≥ 2 cards to clear, and a Hold adds no card), so the table never extends.

## End of game and end bonus

* The game ends when **all 52 cards have been placed** (deck complete) or at the **third bust**.
* **Perfect bonus 1,000** (`perfectDeckBonus`) when the deck is completed with **no bust** (Holds allowed). Not paid
  on a third-bust ending.
* There is no timer in the scoring model. The real game is timed (3 minutes, per the user's original spec); every
  result in this project is an **untimed score benchmark**, and decision latency is reported separately.

## The objective

The final score = Σ hand points + Σ streak bonuses + perfect bonus. The engines maximise its **expected value** given
the information available at each decision. Optimal-8's exact endgame (last 12 cards) additionally weights
P(final ≥ 9,000) with 1,500 planning points (`PRODUCTION_ENDGAME_TARGET`); that weight is never scored. The maze labels
are plain expected additional score.

## Action restriction (preserved: "no avoidable bust")

Optimal-8 (`PRODUCTION_SAFETY = SAFE_EVERYWHERE`): a placement that busts is excluded whenever any legal non-busting
action exists – a non-busting placement **or a Hold-plus-placement** (a Hold followed by placing on the emptied
column never busts). A bust is played only when every legal action busts (no Holds left and every column busts). This
applies at the root, inside the search tree and inside the exact endgame solver (`safeOnly`). Every engine compared
in this project uses the same restriction; the maze solvers label actions under it too.

## Known disagreements and open points

| item | status | consequence |
|---|---|---|
| 7-7-7 stacking (600 vs 1,000) | ASSUMED highest-only | affects only 7-7-7 hands; their rate is reported per benchmark (`n777`) |
| plain five-card hand (800) clears at once | ASSUMED | changes five-card planning if wrong |
| busted column emptied | ASSUMED | every bust-related value depends on it |
| Hold does not reset the streak | ASSUMED | affects Hold timing during a streak |
| timer | not modelled | results are untimed; latency reported separately |

No performance claim in this project depends on resolving these: all compared engines are scored with the same
`GAME_RULES`, and a change to any of them changes the rules version, which invalidates every maze artifact (they record
the version and the loader refuses a mismatch).
