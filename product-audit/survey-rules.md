I found these files most relevant:
- `/Users/alexirafael/21-strategy/src/config/gameRules.ts`, `/Users/alexirafael/21-strategy/src/config/blitzRules.ts`, `/Users/alexirafael/21-strategy/src/config/blitzEngine.ts`, `/Users/alexirafael/21-strategy/src/config/presets.ts`
- `/Users/alexirafael/21-strategy/src/engine/{handEvaluator,scoringEngine,wildScoring,gameEngine,compactGame,blitzPlanning,session,cards,strategyEngineV2}.ts`, `/Users/alexirafael/21-strategy/src/hooks/gameStore.ts`
- `/Users/alexirafael/21-strategy/docs/blitz/DESIGN.md`, `/Users/alexirafael/21-strategy/maze/docs/RULES.md`, `/Users/alexirafael/21-strategy/HANDOFF.md`, `/Users/alexirafael/21-strategy/regressions/human/human-11000.json`

# Rules audit: Triumph 21 vs 21 Blitz, and how they map to "52 Card Bust" / "52 Card Undo"

**Labels.** [V] means I read it directly in the code or a file. [I] means my inference. The repo's own evidence labels are shown in CAPS.
- Triumph uses VERIFIED (it means "stated in the owner's original spec", not checked against the live game), OBSERVED and ASSUMED.
- Blitz uses TRANSCRIBED, INFERRED and PROVISIONAL, plus ASSUMED for the time model.

## 0. Where things stand

- **Two rule sets, two app presets.**
  - Triumph 21: `GAME_RULES` (gameRules.ts:240-272), rules version **r130489e2**, pinned by blitzRules.test.ts:75.
  - 21 Blitz (Tether Studios / Skillz): `BLITZ_RULES` (blitzRules.ts:36-62), rules version **r56d027b6**.
    - That version is recorded in sim-results/blitz/final-1000.json.
    - The rule files have not changed since commit 2f36ee6, which is an ancestor of the benchmark commit 84c3b1f.
- **Presets** (presets.ts:65-124):
  - `triumph` and `triumph-maze` share the same rules, session and history.
  - `blitz` is the third.
  - The menu lists only `['triumph','blitz']` (presets.ts:127). The default is `triumph` (:128).
- **[V] Blitz is not on `origin/main`.** `origin/main` is 991da58 ("Ship optimal-8"). Commit 2f36ee6 (Blitz rules) is not an ancestor of it, and `blitzRules.ts` is absent from `origin/main`. Blitz exists only on this branch, 89 commits ahead.
- **[V] No other mode exists.** `GameOverReason` is only `'DECK_COMPLETE' | 'OUT_OF_LIVES'` (types/game.ts:26).

## 1. Deck, dealing, Aces, wilds

**Triumph**
- [V] `deckComposition [4,4,4,4,4,4,4,4,4,16]` (gameRules.ts:241): A–9 four each, plus 16 ten-value cards (10/J/Q/K merged). 52 cards, one pass, no reshuffle (RULES.md:13-17).

**Blitz**
- [V] `[4×9, 14, 2]` (blitzRules.ts:39): 14 ordinary ten-value cards (four each of 10/Q/K, plus two red Jacks) and 2 wild black Jacks (`W`, rank index 10). Total 52 (TRANSCRIBED).
- Input keys: `B` = wild, `J` = red Jack = ten; a plain "J" is never accepted as a wild (cards.ts:72-78).
- `W` has `RANK_VALUES` 0 (cards.ts:8) because a wild never stays in a column.

**Aces (both modes)** — handEvaluator.ts:25-32
- [V] Hard total counts every Ace as 1. Best total = hard + 10 if an Ace is present and hard + 10 ≤ 21 (soft).
- A bust is hard > 21. A soft 21 (A+T, A+A+9) is a 21 and clears.
- Blitz: the source lists the Ace twice; normal 1/11 handling is used and the inconsistency is recorded (blitzRules.ts:12-13; evidence `ace`).

**How decks are dealt**
- [V] mulberry32 RNG (cards.ts:118-127), `deriveSeed` (:130-135), Fisher–Yates `shuffledDeckIndices` (:138-153) over the rules' composition.
- Triumph simulator: deck i = `shuffledDeckIndices(createRng(deriveSeed(seed, start+i)))`, or a fixed deck file (simulator.ts:997-1004).
- Deck sets TRAIN / VALIDATION / TEST use seeds 1,000,001 / 2,000,001 / 3,000,001 (training/seeds.ts:19-23).
- Maze deck files store explicit rank orders plus sha256 (maze/decks/*.json; seeds in maze/config/seeds.json).
- Blitz benchmark: VALIDATION seed shuffled with the Blitz composition (scripts/blitzBenchmark.ts:63-68). Dev decks 600,000–600,399; final decks 610,000–610,999. Because the composition differs, Blitz deck i is not Triumph deck i.
- The app does not deal in real play: the user types each card seen. Practice mode deals one fixed order from a `Math.random` seed (gameStore.ts:739-745) and rejects a card that does not match it (gameStore.ts:356-362).

## 2. Placements, clears, scoring, busts, lives, Holds

**Common engine path**
- [V] `applyCard` (gameEngine.ts:230-310) calls `evaluatePlacement` (scoringEngine.ts:105-111), then either bust, clear or leave the card in place, then `commit`.
- `compactApply` (compactGame.ts:216-265) mirrors this. It is cross-checked against the game engine on hundreds of random games (compactGame.test.ts:74-93, blitzEngine.test.ts:207-220, phase5Invariants.test.ts:484).
- Every column is always a legal target. Clears are checked after every placement (scoringEngine.ts:39-97):
  - 21: best total = 21, any card count.
  - THREE_SEVENS: exactly 7,7,7.
  - FIVE_CARD: 5 cards, not busted.
  - FIVE_CARD_21: 5 cards totalling 21.
- A clear empties the column. A placement that neither clears nor busts leaves the card there (gameEngine.ts:286-289).

**Triumph** — gameRules.ts:244-271

| Item | Rule |
|---|---|
| 21 | 400 |
| 7-7-7 | 600 |
| Five-card hand | 800 |
| Five-card 21 | 1000 |
| Stacking | `HIGHEST_ONLY`: 7-7-7 = 600, not 1000; five-card 21 = 1000, not 2200 |
| Natural blackjack | No separate award (RULES.md:38) |
| Streak bonus | `[0,250,500,1000]`, 1st–4th consecutive clear ("ON A ROLL" / "ON FIRE" / "CRAZY RUN"); `REPEAT_LAST` is unreachable because a streak can't exceed 4 with 4 lanes (:128-133) |
| Streak resets | A non-scoring placement or a bust resets it; a Hold does not (gameRules.ts:267-271; scoringEngine.ts:122-140) |
| Lives | 3. Each bust costs one; the third ends the game at once (gameEngine.ts:155-157) |
| Bust | hard > 21. No points; column and busting card are discarded (`bustClearsColumn: true`); streak resets (gameEngine.ts:261-271) |
| Holds / STAY | `maxHolds 2` |
| Perfect | +1000 at deck completion iff 0 busts. Holds allowed (`perfectBonusRequiresNoHolds: false`); the board need not be empty (compactGame.ts:195). The human 11,000 game ended with K+4 still in C1 and was paid Perfect (safetyFirst.test.ts:66) |
| End of deck | Cards left on the board score nothing |

How a Hold works:
- It empties a non-empty column with no points and no life lost, then the current card is placed (`HOLD_AND_PLAY`, gameEngine.ts:245-252).
- A standalone Hold is also accepted (gameEngine.ts:313-344).
- A Hold cannot target an empty column (:248-250), and it does not consume a card.

**Blitz** — blitzRules.ts:24-62

| Item | Rule |
|---|---|
| 21 | 400 |
| Five cards ≤ 21 | 600 |
| 7-7-7 / five-card-21 values | `scoreThreeSevens 0` and `scoreFiveCard21 0` |
| Stacking | `ADDITIVE`: five-card 21 = 400 + 600 + 0 = 1000; 7-7-7 = 400 + 0 = 400 (blitzRules.test.ts:22-45) |
| Natural blackjack | No award |
| Wild placement | Always clears the column, including an empty one; pays exactly 200; never busts (wildScoring.ts:19-50) |
| Wild, alternative rule | `wildCountsTowardsTotal: true` (also pay 400 / 600) is supported but off. `wildClearsEmptyColumn: false` throws, because the compact board representation can't model it (wildScoring.ts:25-29) |
| Streak bonus | `[0,250,500,750,1000,1250]`. Maximum 6 = 4 loaded lanes + 2 wilds; a 7th is unreachable |
| Streak resets | Same as Triumph (PROVISIONAL) |
| Lives | 3 |
| Holds | `maxHolds 0`; Undo is the only reversal |
| Bust | Clears the column (PROVISIONAL); no deduction |
| No-bust award | +100 at deck completion iff 0 busts |
| Perfect | +1000 iff all 4 columns are empty after the last card. Busts do not forfeit it (`perfectRequiresNoBusts: false`, PROVISIONAL) |
| Same terminal function | Both awards come from `terminalAwards` (compactGame.ts:193-208), also used by the solver and `gameEngine.commit` (:161-174). Worked cases: empty board + 0 busts = 1100; one card left + 0 busts = 100; empty board + 2 busts = 1000 (blitzEngine.test.ts:87-97) |

Cosmetic quirks in Blitz stats [V]:
- A 7-7-7 still increments `tally.threeSevens` even though it pays 0 (gameEngine.ts:279).
- A five-card 21 increments three tally counters.

## 3. Undo

**(a) The app's ordinary undo: input correction, both modes**

Key ⌫/U. The button is labelled "UNDO" in Triumph and "FIX INPUT" in Blitz (Controls.tsx:60-62).
- [V] `session.undo` (session.ts:364-377) restores the complete previous `GameState` snapshot from `past`.
- Depth is unlimited, all the way back to an empty game (session.test.ts:276).
- It can reopen a finished game (session.test.ts:286; gameStore.ts:502).
- It clears `knownNext`.
- It has no time cost and no game meaning: it fixes a typo.
- Related: `correctLastCard` (session.ts:314-348), triggered by tapping a column, re-applies the last card to another column.
- Randomness: in real play the app has no deck. In practice mode the deal order is fixed, so after an undo the same card is expected again (gameStore.ts:356-361). Nothing is reshuffled.

**(b) Blitz's in-game Undo**

Key Z, button "GAME UNDO". Blitz only (presets.ts:121 `gameUndo: true`; Triumph `false` at :82).
- The published rule (as TRANSCRIBED): "Undo is unlimited but reverses only the latest action; seeing the next card before undoing is permitted" (blitzRules.ts:140).
- Encoded as `undo {depth:1, afterClear:false, afterBust:false, afterTerminal:false}` (blitzRules.ts:33). The three `after*` limits are PROVISIONAL.
- [V] `gameUndoTarget` (session.ts:244-257) allows only the latest action, only if it was a plain card placement: not a Hold, not a clear, not a bust, and the game not over. It returns null without `rules.blitz`.
- [V] `gameUndo` (session.ts:264-277) restores the pre-placement snapshot exactly (score, streak, busts, deck counts) and **keeps `knownNext`**.
- The undone card goes back "in hand": the restored deck counts include it and the player re-enters it.
- [I] The doc comment at session.ts:262 says the undone card is "remembered as the next card to enter". No such field exists and nothing enforces it.
- [I] **Bug, found by reading the code, not covered by tests:** consecutive Z presses are not blocked.
  - After a game Undo, `lastCardAction` sees the action before it, so a second Z rewinds another plain placement.
  - `knownNext` is still kept, but it then describes a card two positions ahead. The re-entered card's advice would be conditioned on the wrong "next card".
  - DESIGN.md §2.6:104-107 intended "cleared after … second action (one step only)". That was not implemented.
- Whether the real client allows repeated undos ("unlimited") is unverified (checklist `undo-boundary`, blitzRules.ts:158).

**Time cost**
- The app keeps no clock.
- The simulator charges `secondsPerUndo 0.5 + secondsPerReplace 0.8` = 1.3 s = 13 points per undo plus re-place (blitzEngine.ts:70-82). This is ASSUMED.
- The clock is assumed to keep running during undo (checklist `undo-restores`, blitzRules.ts:156).

**Effect on information**
- Placing a card reveals the next one. After an Undo the next card is known and the undone card is back in hand.
- The dealt order is never rewound or reshuffled: the simulator's `order` array is fixed, and after a recovery the same card is "dealt again" (blitzPlanning.ts:276-284).

**Undo recovery planner**
- Trigger: every placement of the current card X busts, and the previous placement of card P was reversible.
- [V] `planUndoRecovery` (blitzPlanning.ts:61-73) evaluates every other root move for P, conditioned on X coming next. It recommends the best one if `value − 13 − acceptValue > 0`.
- [V] The re-placement may itself be a clear (blitzApp.test.ts:140).
- In the app it is advisory: `enterCard` shows an offer (session.ts:131-139), and the board changes only on `acceptRecovery` (session.ts:209-228; gameStore.ts:556-581, 591-602). This changed in commit c05f11a.
- Measured effect: considered 0.6–0.7 times per game, taken 0.01–0.04 times per game, −8 points (−38 … +22) vs base on the final 1,000 decks (HANDOFF.md:86-100).

**Triumph:** there is no in-game undo in its rules or engine.

## 4. Known next card / peek (Blitz)

**Is it a legitimate in-game action?**
- Only via the TRANSCRIBED Undo rule above, and the source page was never fetched (blitzRules.ts:6-10).
- The simulator models a peek as: place the card on a reversible lane (plain, not a bust, not a clear, not a wild; blitzPlanning.ts:104-114), see the next card, then undo and re-place only if the better move changes.
- **Cost:** 0 if the provisional move stands, 1.3 s (13 points) if it changes (blitzPlanning.ts:306-311). There is no peek without a reversible placement (:126).
- The "selective" policy peeks only when the value of information is greater than 13 × P(change) (:121-164). VOI is computed from remaining counts, not from the actual order.

**The one place the hidden deck is read**
- [V] blitzPlanning.ts:303: `known = order[i + 1]!; // THE ONE READ of a not-yet-dealt card`, guarded by `i + 1 < order.length` (:299).
- The only other read is the current card, `order[i]` (:255). Grep confirms only these two reads of `order[`.
- `known` is used only at the root's own chance node (strategyEngineV2.ts:827-838), set per call and reset (:942-950), and never put in any cache key.
- The test at blitzPlanning.test.ts:106-136 checks this: two decks with the same prefix give identical decisions without peeking, and with peeking the decisions match up to one card ahead.
- Triumph's equivalent leakage test is phase5Invariants.test.ts:142-206.

**Engines that do see the future (analysis only, not decision policies)**
- `clairvoyant.ts` (perfect-foresight upper bound for the Coach) and `foresight.ts` (best possible card usage).
- `replayOracle.ts` uses exact expected values with a random remaining order; it does not look at the future.

**In the app**
- The next card is user-entered information: key N, then its rank (session.ts:231-238; gameStore.ts:364-373, 508-522).
- It is consumed by the next card entry (session.ts:120-124, 164).
- The app does not suggest when to peek (HANDOFF.md:133-135).

## 5. Timers

**Triumph**
- [V] There is no time field in `GameRules`.
- RULE_ASSUMPTIONS `no-time-scoring` (ASSUMED, gameRules.ts:429-433): the clock only sets the pace; no bonus, no penalty, no early end. The 11,000 game reconciles with no time bonus.
- The real game is "timed (3 minutes, per the user's original spec)" (RULES.md:69-71).
- App: an optional 3-minute practice timer (gameStore.ts:691-732). When it runs out it is only noted; the game continues (historyService.ts:319-326).

**Blitz**
- 180 s, 10 points per second left (TRANSCRIBED).
- `blitzTimeAward` (blitzRules.ts:101-108):
  - Completed deck: `floor(10 × max(0, secondsLeft))`.
  - Early end: `floor(10 × secondsLeft × cardsPlayed/52)` (`deck-progress`, PROVISIONAL).
- Worked examples (blitzRules.test.ts:62-69): 60 s → 600; 60.9 s → 609; −3 s → 0; 100 s at 26/52 → 500.
- Time model `BLITZ_TIME_MODEL` (ASSUMED): 2.0 s per card, 0.5 s per undo, 0.8 s per re-place (blitzEngine.ts:70-77).
- Time is outside the search tree (DESIGN.md §2.7, §2.9a). Every card is charged 2.0 s (blitzPlanning.ts:318).
- Time-up ends a simulated game (:347-350): not completed, no terminal awards, time award 0 (clamped). "No awards on a time-up ending" is PROVISIONAL (HANDOFF.md:72-75).
- Real benchmark runs had 0 time-up endings and a time award of about 760 per game (52 × 2 s = 104 s used).
- **[V] The app computes no clock and no time award.** `features.timeAward` (presets.ts:36, :121) is declared but never read. No `TIME_UP` and no replay clock exist, though DESIGN.md §2.9a:160-162 planned them.

## 6. Terminal conditions

- **Triumph:** the third bust (checked first; no Perfect) or all 52 cards placed (Perfect iff 0 busts) — gameEngine.ts:155-176; compactGame.ts:254-261. No time ending.
- **Blitz:** the same two. A third bust on the final card counts as `OUT_OF_LIVES`, so no awards. In the simulator only, also time ≥ 180 s (blitzPlanning.ts:347-350). In the simulator, completed = all cards played, fewer than 3 busts, and no time-up (:355).

## 7. Evidence status of each rule

**Triumph** (RULE_ASSUMPTIONS, gameRules.ts:380-441; RULES.md:29-34, 88-96)

| Status | Rules |
|---|---|
| VERIFIED (owner's spec) | Card values; Ace rule / soft 21; 3 lives; 2 STAYs; 21 = 400; 7-7-7 = 600 (value); Perfect 1000; 7-7-7 shape (derived) |
| OBSERVED | Streak +250 / +500 / +1000 (the 4th on 2026-09-21, from the 11,000 game); five-card 21 = 1000 with no extra 400; a Hold scores 0, costs no life and keeps Perfect |
| ASSUMED | Streak definition (resets on non-scoring card and bust, not on Hold); stacking of 7-7-7 and the plain five-card hand; five-card hand 800 clears at once; bust empties the column; cards left on the board score nothing and the third bust ends the game at once; no time scoring |

**Blitz** (BLITZ_RULE_EVIDENCE, blitzRules.ts:121-143; checklist :149-161)

| Status | Rules |
|---|---|
| TRANSCRIBED | Deck; Ace; 4 columns / 3 lives; no Holds; 21 = 400; wild = 200; five cards = 600; additive stacking; streak table; no-bust 100; Perfect = empty board 1000; 180 s and 10 points/s; undo depth 1 and peek permitted; same shuffle for both opponents (not modelled) |
| INFERRED | A wild on an empty column clears |
| PROVISIONAL | Wild's numeric value counts toward 21 / five cards (default no); Perfect requires no busts (default no); bust clears the column; streak resets; early-end time scaling; undo after clear / bust / terminal (all false) |
| Implicit / unlisted | A wild never busts; time award rounds down; no awards on time-up; exact restore on undo |
| ASSUMED | Time model 2.0 / 0.5 / 0.8 s |

- All 11 checklist items are still open (DESIGN.md:202).
- No real Blitz game has been recorded, so every Blitz number is conditional on the PROVISIONAL rules and the ASSUMED time model.

## 8. Mapping "52 Card Bust" and "52 Card Undo"

**H1 — most defensible: "52 Card Undo" = 21 Blitz (r56d027b6), "52 Card Bust" = Triumph 21 (r130489e2)**
- For:
  - An in-game Undo exists only in Blitz (presets.ts:82 vs :121; gameUndoTarget returns null without `rules.blitz`, session.ts:245-246).
  - "Bust" then fits Triumph by elimination, plus Optimal's "never bust on purpose" headline.
- Against:
  - Both decks are 52 cards and both have 3-life busts, so neither "52 Card" nor "Bust" tells them apart.
  - Each mode's actual distinguishing mechanics appear in neither name. Triumph: 2 STAYs, 7-7-7 = 600, five-card = 800, streak to +1000, Perfect = no bust. Blitz: wilds, 180-s time award, +100 no-bust, Perfect = empty board, 6-step streak.

**H2: both product modes are Blitz-rule variants**
- "Bust" = no Undo/peek (benchmark arm `base`, blitzBenchmark.ts:38); "Undo" = arms `none` / `always` / `selective`.
- For: paired benchmarks already exist for exactly this split.
- Against: these are player policies within one game, not rule modes.

**H3: Triumph with or without an in-game Undo**
- No support exists. The undo configuration lives only inside `BlitzExtension` (gameRules.ts:206-215), which also brings wild and time semantics.
- It would need a new rules field, which means a new rules version, and the maze artifacts and models tagged r130489e2 would be refused.

**The owner must confirm, for each product mode:**
1. Deck: 16 tens, or 14 tens + 2 wilds.
2. Holds/STAYs: how many.
3. Undo: does it exist; depth/repeats; allowed after a clear, bust or last card; does the card return; does the clock keep running.
4. Can the player see the next card?
5. Award values: 21 / 7-7-7 / five-card / five-card 21, and the stacking rule.
6. Streak table and reset rules.
7. Perfect definition, and whether there is a no-bust award.
8. Bust behaviour and number of lives.
9. Timer, time award and early-end formula.
10. Whether the modes are exactly the Triumph and Blitz games, or the owner's own games.

**[V] Consequence for the tiers:** Blitz has only one engine, `blitz-optimal-8-v1` (blitzEngine.ts:91-97). It uses the Triumph model as a labelled fallback evaluator and lives only on this branch. A "Last Gen" Blitz engine does not exist.

## 9. Existing rules tests and checks

**Triumph**
- `scoring.test.ts` — worked examples:
  - T,A = 400; 9,5,7 = 400; A,A,9 = 400; 7,7,7 = 600; 7,7,4,3 = 400.
  - A,2,3,4,5 = 800; A,2,3,5,T = 1000; 3,3,5,5,5 = 1000.
  - T,T,2 busts; 2,3,4,5,T is a bust, not a five-card hand.
  - Additive / custom stacking variants and the streak table.
- `gameEngine.test.ts` — 52-card deck with 16 tens; 3 lives; 2 Holds; Perfect behaviour; third bust ends the game.
- `handEvaluator.test.ts` — the Ace rule.
- `compactGame.test.ts` — compact engine matches the game engine.
- `phase5Invariants.test.ts` — rules-version sensitivity; no future-card leakage; compact reward equals `applyCard` reward on 200 random cases.
- `session.test.ts` — the app undo.
- **Independent ground truth:** `safetyFirst.test.ts:41-79` replays `regressions/human/human-11000.json`:
  - 52 distinct cards; checkpoints {9:400, 13:1450, 22:2500, 26:4150, 33:5200, 37:5600, 41:6650, 50:10000, 52:10000}; final 11,000 with 1 STAY, 0 busts, Perfect, board [2,0,0,0].
  - The same moves score 10,500 under the old +500 4th-streak rule.
  - The five-card 21 pays 1000 + 250 streak.
  - The last four clears pay 400 / 650 / 900 / 1400.
- Other checks:
  - `regressions.test.ts`: mined positions graded by an exact oracle; tests strategy, not rules.
  - `scripts/reconcile.ts`: matches the observed finals 8,100 and 9,650.
  - `scripts/opponentReplay.ts`: replays transcribed games against on-screen scores.
  - `scripts/verifyReplays.ts` and `maze/scripts/verifyReplays.ts`: independent re-simulation through `applyCard`.
  - The maze Rust core reads the exported `maze/config/rules-r130489e2.json`; `parityRust.ts` compares it to the app solver; `maze/tests/maze.test.ts:127` checks a small ending worth 400 + 1000.

**Blitz** — 46 tests in total
- `blitzRules.test.ts` — the rule table, the time-award examples, the Triumph version pin, and evidence completeness.
- `blitzEngine.test.ts` — the wild on every column state; worked example T,5 + W = +200, and 6 then W on an empty column = 400 + 200 + 250; a third wild is rejected; terminal awards; 300 random games compact vs game engine; endgame solver vs brute force with wilds.
- `blitzKnownNext.test.ts` — conditional solver and search with a known next card.
- `blitzPlanning.test.ts` — undo eligibility, recovery, accounting (time = cards × 2 + undos × 1.3), the information boundary.
- `blitzApp.test.ts` — presets, keys, next card, game Undo, recovery offer, replay schema v2.
- **No Blitz test uses a real recorded game.** All Blitz expected values restate the transcribed configuration; nothing checks them independently.

## Stale or inconsistent docs and comments

- DESIGN.md §2.2:69-72 says `GAME_RULES` gains the new fields and its version changes. That is superseded by §2.9a:150 and the code.
- DESIGN.md §2.6 `GameState.undoable` and §2.9a clock / `TIME_UP` were never implemented.
- blitzEngine.ts:36 says "2-card 21 = 500", which does not match `score21: 400`. [I] Probably a stale comment.