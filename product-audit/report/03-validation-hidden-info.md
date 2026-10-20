## Rules validation, integrity and hidden information

**In short.**

- The repository defines the rules of both modes. This audit wrote them down and checked 5,000 saved final replays (and 125 smoke replays) against them with a separate scorer.
- That scorer is a short Python program. According to its header, it was written from the rules documents and the repo's rule-settings files, not from the engine's game logic. It therefore shares the rule values with the engine (§2h).
- In those replays it found no illegal move, no repeated or missing card, no wrong ending and no wrong score.
- **Gaps in that check.**
  - The historical Last Gen run, which is the reported Last Gen result, saved no replays. 999 of its 1,000 games are covered only indirectly, through HEAD's copy of Last Gen, which gives the same recorded results on those decks. Deck 0153, where the copy plays differently, is covered directly: the historical engine's moves on that deck were re-played by the scorer and by the app's rules engine, with 0 mismatches (§2g).
  - 40 Undo games with an Undo recovery could only be checked by reconstruction, because the trace does not record where the card was moved (§2d-2e).
  - The predeclared second re-play through the app's own rules engine (`applyCard`) was run after the report draft, for the 3,000 final and 75 smoke Bust replays and both deck-0153 games: 0 mismatches. Undo traces cannot be re-played that way, so the Undo games rest on the Python scorer alone (§2a).
- Two Undo-mode games have a wrong points breakdown, but their score is right. This is a bookkeeping bug in the simulator.
- The evaluation decks are new. They were compared with 7,893,806 known deck orders from the repo's main seeded streams and deck files: 0 matches. Some smaller streams were not regenerated (§3b), so independence rests mainly on the new generator and its 256-bit seed. No audit deck was used for training or tuning, so the results are **validation** results, not exploratory ones.
- A hidden-information test found 0 cases where an engine reacted to cards it could not see: 300 engine-pair tests on 120 distinct deck pairs. Last Gen was tested through HEAD's copy.
- Every re-run with the same thread layout reproduced the original results exactly: identical moves where moves were saved, and identical game records for the untraced Undo run.
- None of the 16 entries in the fix log (F1–F16) changed an engine move. One re-run (F6) is a disclosed deviation from the predeclared "no re-runs" rule: its timings replaced sleep-affected ones. F5 and F6 did change headline scores (2 and 48 games no longer count as 0), so the results are labelled **benchmark revision 2** (FIXES.md header; `benchmark_revision` in BENCHMARK_RESULTS.csv; BENCHMARK_REPORT.md §5.2; §6 below).

**The main limit.** These checks show that the engines play by the *repository's* rules. They do not show that the repository's rules match the real games.

- For 52 Card Bust there is one real game recorded move by move (11,000 points), and the scorer reproduces it. The repo holds a little other real-game material that this audit did not use (§2b).
- For 52 Card Undo no real game has been recorded. Several rules are marked PROVISIONAL, and the clock model is ASSUMED.
- The link between the product names and the repo modes is an inference. Bust = Triumph 21, rules `r130489e2`. Undo = 21 Blitz, rules `r56d027b6`. **The owner must confirm it.**

*Where files are:* paths that start with `src/`, `docs/`, `maze/`, `sim-results/` or `regressions/human/` are in the repository root, and so are paths written as "repo `scripts/…`". All other paths, including plain `scripts/…`, are under `product-audit/`.

*Engine IDs used in this section:*

| Name | Engine ID | Script name |
|---|---|---|
| Last Gen | `optimal-6@6c036de` | |
| Last Gen (HEAD copy) | `optimal6@HEAD` | HEAD's frozen copy of Last Gen, used for replays |
| Latest | `optimal-8@a15df05` | `optimal` |
| Experimental | `optimal-8-maze-v1c@a15df05` | `optimal@m=maze-lin-v1c` |
| Undo engine | `blitz-optimal-8-v1@a15df05` | |

The Undo engine is the only engine for the Undo mode. Last Gen and Experimental do not support that mode (`ENGINE_MANIFEST.json`, `unsupported`).

### 1. The rules as found in the repository

**What the evidence labels mean** (from the repo's own labels; survey-rules.md §0 and §7):

- **52 Card Bust labels:**
  - **VERIFIED** means "stated in the owner's original spec". It was *not* checked against the live game.
  - **OBSERVED** means seen in a recorded real game.
  - **ASSUMED** means the developer's assumption.
- **52 Card Undo labels:**
  - **TRANSCRIBED** means copied from a published description of 21 Blitz. The repo notes that the source page itself was never fetched (blitzRules.ts:6-10, per survey-rules.md §4).
  - **INFERRED** means deduced from other rules.
  - **PROVISIONAL** means a placeholder until checked.
  - **ASSUMED** means assumed.
- **[V]** means this audit read the behaviour directly in the code.
- Where the Evidence column gives something that is not one of these labels, it says so.

#### 1a. 52 Card Bust (repo mode Triumph 21, rules `r130489e2`)

| Topic | Rule as implemented | Source in repo | Evidence |
|---|---|---|---|
| Deck and shuffle | 52 cards: Ace to 9, four of each, plus 16 ten-value cards (10, J, Q and K count the same). One pass through the deck, no reshuffle. | `src/config/gameRules.ts:241`; `maze/docs/RULES.md:13-17` | VERIFIED (card values) |
| Aces | An Ace counts 1 or 11. The best total is the hard total + 10 if the column holds an Ace and the result is 21 or less. A column busts only when its hard total is over 21. A soft 21 (A+10, A+A+9) clears. | `src/engine/handEvaluator.ts:25-32` | VERIFIED |
| Placement | Each card goes on one of 4 columns. Every column is always a legal target. | `src/engine/gameEngine.ts:230-310` | [V] |
| Clears and points | 21 = 400. Three 7s = 600. Five cards totalling 21 or less = 800. Five cards totalling exactly 21 = 1,000. Hands are checked after every card, and a clear empties the column. | `gameRules.ts:244-248`; `src/engine/scoringEngine.ts:39-97` | 21 and 7-7-7: VERIFIED. Five-card 21 = 1,000: OBSERVED. Plain five-card hand (800, clearing at once): ASSUMED |
| Stacking | Only the highest award counts. 7-7-7 pays 600, not 1,000. A five-card 21 pays 1,000, not 2,200. There is no blackjack bonus. | `gameRules.ts:249-254`; `RULES.md:36-38` | Five-card 21: OBSERVED. 7-7-7 and plain five-card: ASSUMED |
| Busts | Hard total over 21. No points. The column and the busting card are discarded, one life is lost and the streak resets. | `gameEngine.ts:261-271` | Discarding the column: ASSUMED |
| Lives | 3. The third bust ends the game at once, with no end-of-game award. | `gameEngine.ts:155-157` | 3 lives: VERIFIED. Ending at once: ASSUMED |
| Holds ("STAY") | 2 per game. A Hold empties a non-empty column, then the current card is placed. It scores no points, costs no life and uses no card. A Hold cannot target an empty column. It does not reset the streak and does not cancel Perfect. | `gameRules.ts:257-260`; `gameEngine.ts:245-252, 313-344` | 2 Holds: VERIFIED. No points, no life lost, Perfect kept: OBSERVED. No streak reset: ASSUMED |
| Undo | There is no Undo inside the game. The app's "UNDO" key only corrects a typing mistake by restoring the previous screen state. It has no game meaning. | `src/config/presets.ts:82` (`gameUndo: false`); `src/engine/session.ts:364-377` | [V] |
| Streak bonus | +0, +250, +500 and +1,000 for the 1st, 2nd, 3rd and 4th clear in a row. A card that does not clear resets the streak, and so does a bust. With 4 columns a 5th clear in a row is impossible. | `gameRules.ts:262-271`; `scoringEngine.ts:122-140` | Bonus values: OBSERVED (the +1,000 was seen in the 11,000 game). Reset rules: ASSUMED |
| End-of-game award | Perfect: +1,000 if all 52 cards are played with 0 busts. Holds are allowed. Cards may be left on the board, but they score nothing. | `src/engine/compactGame.ts:193-208`; `gameRules.ts:248, 260` | 1,000: VERIFIED. Perfect paid with cards left: seen in the 11,000 game (`safetyFirst.test.ts:66`, per survey-rules.md §2); not a repo label. Leftover cards scoring nothing: ASSUMED |
| Timer | The real game is timed (3 minutes, per the owner's spec), but the clock has no effect on the score in the repo. The app's optional 3-minute practice timer does not end the game. | `gameRules.ts:429-433`; `RULES.md:69-71` | ASSUMED (`no-time-scoring`) |
| End of game | The third bust, or after the 52nd card. There is no time-out ending. | `gameEngine.ts:155-176`; `compactGame.ts:254-261` | See "Lives" |

Source for the whole table: survey-rules.md §1, §2, §5-§7. The worked examples are in §2 below.

#### 1b. 52 Card Undo (repo mode 21 Blitz, rules `r56d027b6`)

| Topic | Rule as implemented | Source in repo | Evidence |
|---|---|---|---|
| Deck and shuffle | 52 cards: Ace to 9, four of each, 14 ordinary ten-value cards (10, Q, K and the two red Jacks) and 2 wild cards (the black Jacks). One pass through the deck. | `src/config/blitzRules.ts:39` | TRANSCRIBED |
| Aces | The same 1-or-11 rule as Bust. The source lists the Ace twice; the repo records this inconsistency. | `handEvaluator.ts:25-32`; `blitzRules.ts:12-13` | TRANSCRIBED |
| Placement | 4 columns. Every column is always legal. | `blitzRules.ts:40` | 4 columns: TRANSCRIBED. Every column always legal: [V] (survey-rules.md §2) |
| Clears and points | 21 = 400. Five cards totalling 21 or less = 600. There is no separate 7-7-7 award: three 7s pay as a 21, which is 400. | `blitzRules.ts:42-45` | TRANSCRIBED |
| Stacking | Awards are added together. A five-card 21 pays 400 + 600 = 1,000. | `blitzRules.ts:47` | TRANSCRIBED |
| Wild (black Jack) | A wild always clears the column it is placed on, even an empty one, for exactly 200. It never busts. Its own number does not count toward 21 or five cards. | `src/engine/wildScoring.ts:19-50`; `blitzRules.ts:26-28` | 200: TRANSCRIBED. Clearing an empty column: INFERRED. Never busting: not listed anywhere (implicit). Number not counting: PROVISIONAL |
| Busts | Hard total over 21. The column is cleared, no points are scored, one life is lost and the streak resets. | `blitzRules.ts:52` | Clearing the column and resetting the streak: PROVISIONAL |
| Lives | 3. The third bust ends the game, with no end-of-game awards. | `blitzRules.ts:50` | 3 lives: TRANSCRIBED. No awards after a third-bust ending: read in the code (survey-rules.md §6) |
| Holds | None. | `blitzRules.ts:51` | TRANSCRIBED |
| Undo | Transcribed wording: "Undo is unlimited but reverses only the latest action". The repo encodes this as one step (depth 1), allowed only after a plain placement: not after a clear, a bust or the last card. Score, streak, busts and deck counts are restored exactly. The undone card goes back into the player's hand. | `blitzRules.ts:33, 140`; `session.ts:244-277` | Wording: TRANSCRIBED. The repo labels "undo depth 1" TRANSCRIBED (survey-rules.md §3, §7), but the wording is ambiguous, so the one-step reading is the repo's interpretation (STRESS.md; see UNDO-3 in §1c). Not after a clear, bust or the last card: PROVISIONAL. Exact restore: implicit |
| Streak bonus | +0, +250, +500, +750, +1,000 and +1,250 for the 1st to 6th clear in a row. Six is the maximum: 4 columns plus 2 wilds. The streak resets as in Bust. | `blitzRules.ts:56-59` | Bonus table: TRANSCRIBED. Reset rules: PROVISIONAL |
| End-of-game awards | No-bust award: +100 if there were 0 busts. Perfect: +1,000 if all 4 columns are empty after the last card. Earlier busts do not cancel Perfect. | `blitzRules.ts:29-31, 46`; `compactGame.ts:193-208` | Values: TRANSCRIBED. Busts allowed with Perfect: PROVISIONAL |
| Timer | 180 s, and 10 points for every second left. If the game ends early, the time award is scaled by cards played ÷ 52. The simulator's clock model charges 2.0 s per card, 0.5 s per Undo and 0.8 s per re-placement. **The app itself keeps no clock and computes no time award.** | `blitzRules.ts:32, 101-108`; `src/config/blitzEngine.ts:70-77`; `presets.ts:36` | 180 s and 10 points per second: TRANSCRIBED. Early-end scaling: PROVISIONAL. Clock model: ASSUMED. Missing clock in the app: [V] |
| End of game | The third bust, or after the 52nd card. In the simulator only, the game also ends when the clock reaches 180 s. That never happened in the benchmark: `timeUpGames` = 0 in both arms (BENCHMARK_SUMMARY.json `modes.undo.engines`). | `src/engine/blitzPlanning.ts:347-355` | No awards after a time-up ending: PROVISIONAL |

Source for the whole table: survey-rules.md §1-§7. None of the 11 items on the repo's Blitz calibration checklist has been confirmed (survey-rules.md §7).

#### 1c. Undo and information: what the rules allow

- **Does Undo change what the player knows? Yes.** Placing a card reveals the next card. After an Undo, the player still knows that next card, and the undone card is back in hand. The repo's transcribed rule says *"seeing the next card before undoing is permitted"* (`blitzRules.ts:140`). Using this on purpose is a "peek": place a card, look at the next card, then undo.
- **Does Undo rewind the shuffle? Not in the repo's model.** There the deal order is fixed, nothing is reshuffled, and after an Undo the same next card comes again (`blitzPlanning.ts:276-284`; survey-rules.md §3). This fits the transcribed peek rule, but it has not been confirmed against the real game.
- **What the benchmarked Undo engine does.** The shipping behaviour is arm `none`. It never peeks. It uses Undo only to escape a *forced* bust, meaning a card that busts on every column.
  - In that case it takes back the previous card and puts it on another column. It knows the current card, which has already been revealed.
  - This happened in 40 of 1,000 games, once per game (BENCHMARK_RESULTS.csv: `recoveries` = 1 and `undos` = 1 in 40 rows; BENCHMARK_SUMMARY.json `modes.undo.engines.latest.undosPerGame` = 0.04).
  - Arms that peek are not shipping behaviour and were not part of the evaluation (BENCHMARK_METHOD.md §3).

**Undo-related defects found by the audit.** None of these was changed by the audit.

- **App game Undo, item UNDO-3.** Two Undo presses in a row are accepted, so two placements are rewound (stress/STRESS.md:25, 96).
  - The repo's own rule model says one step only.
  - Whether the real game allows a second press is not known.
- **App game Undo, item UNDO-3k.** This is a bug in either case. After the second press the app still tells the engine the old "next card". It told the engine 9 when the next card was actually 8, so the advice is based on the wrong next card (STRESS.md:26, 97).
- **Simulator bookkeeping (FIXES F5).** After an Undo recovery, the hand-points and clears counters miss the re-placed card's clear. The score itself is correct. See §2e.
- **Minor display issue.** In Blitz a 7-7-7 still adds to the "three sevens" tally although it pays nothing extra (survey-rules.md §2).

**The owner must confirm the following for each product mode** (full list in survey-rules.md §8):

- the deck (16 tens, or 14 tens + 2 wilds)
- the number of Holds
- the Undo rules: depth, repeats, and whether Undo is allowed after a clear, a bust or the last card
- whether the next card may be seen
- the award values and stacking
- the streak table and its resets
- the definition of Perfect and of the no-bust award
- the bust rules and number of lives
- the timer and time award
- whether the modes are exactly Triumph 21 and 21 Blitz, or the owner's own games

### 2. How scoring was validated

#### 2a. One authoritative rules implementation

The authoritative rules implementation is the app's own rules engine, `applyCard` (`src/engine/gameEngine.ts:230-310`).

- The simulators use a faster copy of it, `compactApply` (`src/engine/compactGame.ts:216-265`).
- The repo's tests compare the two:
  - `compactGame.test.ts:74-93`
  - `blitzEngine.test.ts:207-220`: 300 random Blitz games
  - `phase5Invariants.test.ts:484`: 200 random cases

  (Catalogue in survey-rules.md §2 and §9.) After the report draft the audit re-ran these three test files at 5376bd5, whose engine files equal a15df05, and saved the log: 3 files, 34 tests passed (`reference/repo-crosscheck-tests.log`; the log shows only the totals, and the files are named in the COMMANDS.md §4 command; FIXES.md F15).
- The audit's stress run compared the two on every legal move in 29 curated positions and found no disagreement (`stress/STRESS.md:11`, `compactMismatches` empty).
- **Done after the report draft (FIXES.md F15).** BENCHMARK_METHOD.md §4 and §6 promised that every game would be re-played through `applyCard` as well as through the independent scorer. That step had not been run when this section was first written. The repo's own `scripts/verifyReplays.ts` checks the dealt cards against the repo's own seeded deck streams, so it cannot read the audit decks. The new `scripts/appReplay.ts` makes the same checks against the audit's deck files, and also checks that each game ends exactly where its replay ends.
  - It re-played all 3,000 final Bust replays (Latest, Experimental, Last Gen's HEAD copy) and the 75 smoke Bust replays through `applyCard`.
  - Result: 0 score mismatches, 0 deck mismatches, 0 illegal moves, 0 end mismatches and 0 avoidable busts. Every bust in the final replays was locally forced: 315 (Latest), 320 (HEAD copy) and 297 (Experimental), equal to the benchmark's bust totals. Sources: `reference/appReplay-final.json`, `reference/appReplay-smoke.json`; BENCHMARK_SUMMARY.json `appRulesEngineReplay`.
  - It compares the final score, not the full breakdown. The breakdown is checked by the Python scorer (§2c).
  - The historical Last Gen game on deck 0153 was re-played the same way (§2g).
  - **Undo games are not covered.** The app has no batch re-player for Blitz traces, so the per-game check in Undo mode is the Python scorer alone.

Shared code is not proof that the scoring is right. That is why the audit added an independent check.

#### 2b. An independent reference scorer (Python)

The scorer is `reference/rules_ref.py`: 540 lines, standard-library Python only (run with Python 3.9.6, `ENVIRONMENT.txt`).

- **What it was written from**, according to its header:
  - the rules documents: `maze/docs/RULES.md` and `docs/blitz/DESIGN.md`
  - the rule settings and their written explanations in `src/config/gameRules.ts` and `src/config/blitzRules.ts`
  - the recorded human game `regressions/human/human-11000.json`
- **What it did not read:** "No file of the TypeScript engine (src/engine, src/hooks, src/components, scripts, maze/src) was read" (`rules_ref.py:11`).
  - This is the file's own statement. The same audit had read engine code in its earlier surveys (survey-rules.md), so this independence is a declaration that cannot be checked from the files.
  - The scorer shares the rule *values* with the engine, because both take them from `gameRules.ts` and `blitzRules.ts` (§2h).
- **Evidence that the rule values were copied correctly.** The scorer recomputes the repo's own rules fingerprint (a 32-bit FNV-1a hash, `rules_ref.py:110-111`) over its copy of the rule values. It gets `r130489e2` and `r56d027b6`, the same versions recorded in every result file (tests `test_rules_version_triumph` and `test_rules_version_blitz`).
  - A wrongly copied rule constant would almost certainly change the fingerprint. Because it is a 32-bit hash, an accidental match is about a 1-in-4.3-billion (2³²) chance.
  - The fingerprint covers only the rule constants. It does not cover the ASSUMED time model (`TIME_MODEL_TENTHS`, `rules_ref.py:107`, kept outside the rules object), or the rule logic in the Python code (streak resets, Perfect, wilds). Those are checked by the hand-worked tests and the replays.
  - The rules version in every final result file was re-read while writing this section. Bust files have `r130489e2`. Undo files have `r56d027b6`.

**33 hand-worked tests** are in `reference/test_rules_ref.py`. According to the file's header, every expected number was worked out by hand from the rules, not taken from engine output. They are run with `python3 -m unittest -v test_rules_ref` (COMMANDS.md §4). The saved run, made after the report draft, passed: "Ran 33 tests", "OK" (`reference/unittest.log`, Python 3.9.6; FIXES.md F15). The replay results in §2c (`verify-final.csv`, `verify-smoke.csv`) show that the scorer itself ran.

| Group | Tests | Hand-worked examples |
|---|---:|---|
| Copying the rules | 3 | The rules fingerprints for both modes; both decks hold 52 cards of the right kinds |
| Aces | 3 | A+9 = 20. A+A+9 = 21. A+9+5 stays at a hard 15, and a 7 then busts. 10+A clears for 400 |
| Hands and stacking | 7 | 7-7-7 = 600 in Bust and 400 in Undo. 2+3+4+5+7 = 1,000 in both modes. A plain five-card hand = 800 in Bust and 600 in Undo. 5+5+5+5+2 is a bust, not a five-card hand |
| Busts, Holds, end of game | 3 | The third bust ends the game with no awards. A Hold is only allowed on a non-empty column, at most 2 per game, and never in Undo mode. Move codes decode correctly and invalid codes are rejected |
| Streaks | 5 | Four clears in a row pay 400, 650, 900 and 1,400. A non-scoring card or a bust resets the streak; a Hold does not. The Undo table runs up to +1,250 |
| Bust end-of-game award | 2 | Perfect with cards left on the board = 7,800. No Perfect after one bust = 6,800 |
| Undo wilds and awards | 5 | A wild on an empty column = 200. Perfect + no-bust = 1,100. Perfect despite a bust = 8,050 |
| Undo time award | 4 | 104 s used → 760. One Undo (105.3 s) → 747. Early ends → 455, 778, 763. Over 180 s → 0 |
| Real recorded game | 1 | The human 11,000 game (below) |

**The recorded human game** is the only real game in the repo recorded move by move, and the only one this scorer replays (`regressions/human/human-11000.json`, owner-provided, 2026-09-21). The scorer re-plays all 52 cards and reproduces:

- every recorded checkpoint: 400 after card 9, 1,450 after card 13, … and 10,000 after card 52
- the final 11,000, with 1 Hold, 0 busts and Perfect
- one five-card 21
- a run of 4 clears in a row
- the K+4 left in column 1 at the end

Source: `test_rules_ref.py:300-322`.

Other real-world material exists for 52 Card Bust, but the audit's scorer did not use it (survey-rules.md §9; survey-tooling.md §5):

- two observed final scores, 8,100 and 9,650, which repo `scripts/reconcile.ts` reconciles with the scoring rules
- a tool that replays transcribed opponent games against the scores shown on screen (repo `scripts/opponentReplay.ts`)
- 6 real deck orders (`user-real-2026-09-28`)

For 52 Card Undo there is no real-world evidence.

#### 2c. Every saved benchmark replay re-played by the reference

`reference/verify_replays.py` re-plays each saved replay through the Python scorer and checks the following.

- **The deck.**
  - Each deck has exactly the right cards for its mode.
  - Its fingerprint (SHA-256) matches its cards.
  - Deck IDs and fingerprints are unique, and the set fingerprint matches.
  - The cards in the replay equal the deck file card by card, up to the point where the game ended.
- **Legal moves.**
  - Every move names a real column.
  - A Hold is used only when one is left, and only on a non-empty column. Undo mode has no Holds.
  - An Undo recovery may only take back a plain placement of the previous card.
  - No move is made after the game has ended.
- **The ending.** The game stops exactly at the third bust or after the 52nd card.
- **The recorded result.**
  - Bust mode: score, busts, Holds, completion and Perfect, plus the hand tallies, streak and card-flow counters.
  - Undo mode: score and its breakdown (hand points, streak points, end awards), busts, completion, Perfect, no-bust award, wild clears, clears, longest streak, time award and displayed score. The time award is computed under the ASSUMED clock model.

Source: `verify_replays.py:6-23`.

**Results.** Sources: `reference/verify-final.csv` (5,000 rows), `reference/verify-smoke.csv` (125 rows), and BENCHMARK_RESULTS.csv `reference_check`.

The final benchmark has 6,000 game rows (BENCHMARK_RESULTS.csv). The 5,000 replays checked here are those of Latest, Experimental, HEAD's copy of Last Gen and both Undo arms. The other 1,000 rows are the historical Last Gen run, the reported Last Gen result. It saved no replays, so it is not in this table; see §2g.

| Set | Mode | Engine / arm | Games | OK | OK by reconstruction | Score right, breakdown wrong | Illegal, ending or deck errors |
|---|---|---|---:|---:|---:|---:|---:|
| final | bust | Latest | 1,000 | 1,000 | 0 | 0 | 0 |
| final | bust | Experimental | 1,000 | 1,000 | 0 | 0 | 0 |
| final | bust | Last Gen (HEAD copy) | 1,000 | 1,000 | 0 | 0 | 0 |
| final | undo | Undo engine, arm `none` (shipping) | 1,000 | 960 | 38 | 2 | 0 |
| final | undo | Undo engine, arm `base` (extra reference arm) | 1,000 | 1,000 | 0 | 0 | 0 |
| **final** | | **Total** | **5,000** | **4,960** | **38** | **2** | **0** |
| smoke | bust | the same 3 engines | 75 | 75 | 0 | 0 | 0 |
| smoke | undo | arm `base` / arm `none` | 25 / 25 | 25 / 23 | 0 / 2 | 0 | 0 |

The other benchmark failure types are also zero in every 1,000-game run: 0 crashes, 0 timeouts and 0 invalid actions (BENCHMARK_SUMMARY.json `modes.*.engines.*.failures`).

- The Latest timeout count is 0 using the re-timed run; the original timings would have produced 48 false timeouts. See F6 in §6.
- No engine ever busted when a non-busting placement (or, in Bust, a Hold then a placement) existed for that card: `avoidableBustsPerGame` = 0.0 for every engine and arm (BENCHMARK_SUMMARY.json; the Python verifier re-counted this field for the 5,000 saved replays, and the `applyCard` re-play found 0 avoidable busts in the 3,000 final Bust replays, §2a). This is a card-by-card measure. It does not say whether earlier play could have avoided the situation (`src/engine/simulator.ts:158-161, 460`).

#### 2d. Why 38 Undo games were checked "by reconstruction"

- When the Undo engine recovers from a forced bust, its saved trace marks the step as "recovered". It does **not** record which column the previous card was moved to.
- The verifier therefore tries every legal column for that card (3 per recovery here). It accepts the game only if one choice reproduces **every** recorded field.
- In 34 games exactly 1 of the 3 choices matches. In 3 games 2 of 3 match, and in 1 game all 3 match (the choices are equivalent for the record). Source: `verify-final.csv`, `notes` column.
- These 38 games are therefore proven to have *a* legal replay that gives exactly the recorded result. That is slightly weaker than a full move-by-move replay.
- Saving the re-placement column in the trace would remove the gap.
- The 40 recovery games are exactly these 38 plus the 2 in §2e.

#### 2e. The 2 games with a wrong points breakdown (FIXES F5)

The games are decks `undo-final-0287` and `undo-final-0985` in arm `none`. The verifier's raw status for them is MISMATCH.

- **What agrees:** score, busts, end-of-game awards, time and legality. The scores are 8,400 and 7,750, and the displayed scores 9,147 and 8,497.
- **What differs:** only the hand-points and clears counters. The record shows 6,400 hand points and 14 clears, where the reference gets 6,800 and 15. For the other game it shows 5,800 and 15, where the reference gets 6,400 and 16.
- **How they were checked.** Like the 38 games in §2d, both are recovery games, and the trace does not record where the card was re-placed. No candidate column reproduces every recorded field ("0 of 3 alternatives reproduce the record", `verify-final.csv` notes). The verifier's chosen column reproduces the score, busts, end-of-game awards and time, and differs only in the two counters. Their legality, and the cause below, therefore rest on that reconstructed column.
- **Cause (identified in the code; a fresh re-run reproduced the same records).** `simulateBlitzGame`, in the recovery branch of `src/engine/blitzPlanning.ts` (about lines 275-283), applies the re-placement of the previous card with `compactApply` but does not add that step's hand points and clear to the counters; those counters are updated only after the main placement (about lines 336-343). When the re-placement completes a hand, the score is right and the breakdown is one clear short.
- **Treatment.** The analysis labels these games `OK_SCORE_BREAKDOWN_MISRECORDED` and keeps their verified scores. They are not counted as invalid actions.
  - This label was added after the final run, once the verifier had returned MISMATCH (FIXES.md F5, "after final"). Without it, the summary's failure rule would count them as invalid-action failures with score 0 (BENCHMARK_SUMMARY.json `failureRules.invalid`). The reclassification follows BENCHMARK_METHOD.md §6, which requires score, busts, awards and end state to match, and those all match.
  - The engine bug is reported, not fixed, because engine code is outside the audit's scope.
  - Effect: in 1,000 Undo games (arm `none`), the recorded breakdown is short by 2 clears and 1,000 hand points (400 + 600). Scores and headline results are not affected.

#### 2f. Integrity checks re-confirmed for this section

The following was re-checked from the files while writing this section.

- All 2,050 audit decks have the exact composition for their mode, matching fingerprints and no duplicates across all four sets, and all 4 set fingerprints match.
- The engine files were fingerprinted before and after the final run: 14 files, identical (`results/final/engine-files-before.sha256` = `engine-files-after.sha256`; `run.out`: "engine files unchanged during the run").
  - The 14 files are the search, endgame solver, features, value model, both simulators, the rule and engine settings, the two generated strategy models, and repo `scripts/engines.ts` and `scripts/pairedBenchmark.ts`.
  - They do not include the rest of the rules code: `compactGame.ts`, `gameEngine.ts`, `scoringEngine.ts`, `handEvaluator.ts`, `wildScoring.ts` and `cards.ts`.
  - `git diff a15df05 5376bd5 -- src` shows no change under `src/` (run while editing this section).
  - HEAD moved once during the audit. The smoke results record `85c682a+dirty` and the final HEAD results `5376bd5+dirty` (result-file headers). Commit 5376bd5 changes only files under `maze/`.
  - Uncommitted UI edits that predate the audit were present throughout. They touch no engine, rules or model file (ENGINE_MANIFEST.json `note`).

#### 2g. Last Gen: how its games were verified

- **Last Gen saved no replays.** The historical Last Gen revision (`6c036de`) has no replay option.
  - Its games were therefore verified indirectly, through HEAD's frozen copy of Last Gen (`optimal6@HEAD`). That copy is a different code revision. It was run on the same decks with replays saved.
  - All 1,000 of its replays passed the Python verifier and the `applyCard` re-play (§2a).
- **The copy matches the original on 999 of 1,000 decks.** The parity check compared 28 recorded fields per game (score, busts, Holds, every hand tally, streak and card-flow counter). They are identical on 999 of 1,000 decks (BENCHMARK_SUMMARY.json `modes.bust.parityLastGenHistoricalVsHeadCopy`).
  - For those 999 decks, the historical game is treated as verified. This is strong but indirect evidence: the historical run saved no move lists to compare. Move lists were recorded afterwards only for decks 143–153 (identical on 143–152; below).
- **The one exception is `bust-final-0153`** (FIXES F7). There the historical Last Gen scored 11,400 and the HEAD copy 10,400.
  - **It is not randomness.** Decks 143-153 were re-played in one worker, twice in each revision. 6c036de gave 11,400 both times, and the HEAD copy gave 10,400 both times. Decks 143-152 have identical moves in both revisions. Source: `results/parity153/lastgen-run{1,2}.json`, `headcopy-run{1,2}.json`, `*-moves.jsonl`.
  - **First different move.** At card 43 (a 3, with 9 cards still to come), the historical engine put it on column 2 (total 11). The HEAD copy put it on column 3 (total 13).
  - **Which move was better.** An exact solve from that position, with expected-score-maximising play afterwards, values the HEAD copy's move at 10,776.4 and the historical move at 10,352.8. The historical move is worse by 423.6 points in expectation. Its higher realised score on this deck is mostly the luck of the later card order, plus later decisions that differ once the boards differ. One deck is not evidence. Source: `results/parity153/REGRESS-0153.md` (Verdict).
  - **Why the two revisions differ (hypothesis, not confirmed).** The historical revision's exact endgame solve probably ran out of its budget at that card (REGRESS-0153.md: "most likely did not finish").
  - **How the 11,400 game was verified.** It was reproduced twice in the 6c036de worktree. The audit's TypeScript investigation tool, which uses `compactApply`, re-played it legally and got the same score (REGRESS-0153.md, "Integrity").
  - **Independent check, added after the report draft (FIXES.md F14).** The historical engine's moves on this deck, printed by `scripts/blockMoves.ts` in the 6c036de worktree (`results/parity153/lastgen-moves.jsonl`) and converted to replay format (`results/parity153/replays/lastgen-6c036de.jsonl`, same moves; COMMANDS.md §6), were re-played by the independent Python scorer. It reproduces the benchmark record: score 11,400, 27 fields compared, 0 mismatches (`reference/verify_parity153.py`; log `reference/verify-parity153.log`). The app's rules engine re-played the same moves with 0 mismatches (`reference/appReplay-parity153.json`).
  - **CSV label.** This row first carried the same label as the other 999 Last Gen rows, "OK (replay of parity copy optimal6@HEAD)", which was wrong for this deck. It now reads "OK (historical moves re-played independently)" and cites both files (BENCHMARK_RESULTS.csv `reference_check`, `reference_detail`; FIXES.md F14).
- **Coverage.** All 1,000 reported Last Gen games are therefore covered by the independent scorer and the app's rules engine: 999 indirectly through the HEAD copy's replays and 1 directly (BENCHMARK_SUMMARY.json `modes.bust.engines.lastgen.referenceChecked` = 1,000).
- **Reported result.** As decided before the runs, the historical run is the reported Last Gen result.

#### 2h. What this validation does not prove

- **It does not prove the repo's rules are the real games' rules.**
  - The Python scorer and the engine use the same rule values (`gameRules.ts`, `blitzRules.ts`). A wrong value there would be wrong in both. The fingerprint shows only that the rule constants were copied faithfully.
  - Bust has one real game recorded move by move as ground truth. Undo has none.
- **Undo-mode displayed scores (board score + time award) are checked only under the ASSUMED clock model** of 2.0 s per card.
- **The product names are mapped to the repo modes by inference.**

### 3. Deck generation and independence

#### 3a. How the decks were made

The generator is `scripts/genDecks.ts` (header lines 1-20 and 62-70; BENCHMARK_METHOD.md §2).

- **Shuffle.** Each deck is a Fisher-Yates shuffle of the 52 real cards (rank and suit).
  - Each random position is drawn from SHA-256 in counter mode, with rejection sampling so there is no bias.
  - The generator shares no code with the repo's own 32-bit deck streams.
- **Card to rank.**
  - Bust: 10, J, Q and K become a ten.
  - Undo: the two black Jacks become wilds, and the other 10s, Jacks, Queens and Kings become tens.
- **Master seed.** One 256-bit secret from the operating system's cryptographic random generator, created 2026-10-07T16:16:56Z (`decks/MASTER_SEED.json`).
  - Its SHA-256 fingerprint ("commitment") `05a3eb78…1b89` was written into every deck file and into BENCHMARK_METHOD.md, whose header says it was written before any benchmark game.
  - Re-checked for this section: the SHA-256 of the stored seed equals the commitment.
  - The commitment was recorded locally, not published: `product-audit/` is not committed to git (git status: untracked). The seed and the commitment were created by the same process and are stored side by side in `decks/MASTER_SEED.json`. The match shows that the decks follow from the stored seed. It is not an external timestamp proving the decks were fixed before the results.
- **Separate streams.** The mode, the set name and the deck number are part of the hashed input. Bust decks, Undo decks, smoke decks and final decks are therefore independent of each other.
  - This is unlike the repo's own streams, where a Blitz deck is the Triumph deck from the same seed with two tens turned into wilds (survey-tooling.md §0.1).

| Deck set | Decks | Set fingerprint (SHA-256, first 12 characters) |
|---|---:|---|
| `bust-final-1000` | 1,000 | `826b7688da0c` |
| `undo-final-1000` | 1,000 | `348d5cb7d096` |
| `bust-smoke-25` | 25 | `8b0c5ce7ac59` |
| `undo-smoke-25` | 25 | `33c2c7f5de07` |

Source: deck files and ENGINE_MANIFEST.json `decks.sets`. Smoke decks were used for the smoke run, and decks 0 and 4 of each smoke set also served as fresh-worker anchors in the hidden-information test (§4b). Smoke results are not part of the reported benchmark.

- **Where the deck data is kept.** The master seed and the deck files are kept under `product-audit/decks/`. Replays and result files also contain the dealt cards or deck fingerprints (for example `deck_sha256` in BENCHMARK_RESULTS.csv). Engines are never given these files (see the next point). That no engine reads them is a design statement (`scripts/genDecks.ts` header; BENCHMARK_METHOD.md §2), not something checked directly. The behavioural evidence is the hidden-information test (§4), which found no leak.
- **What engines receive.** The benchmark runners pass the engines one card at a time. Every engine of a mode plays the identical deck file, deck *i* against deck *i* (BENCHMARK_METHOD.md §2).
- **Run headers.** Every final result file records the deck set fingerprint and a 7-thread layout.

#### 3b. Independence from training, tuning and earlier evaluation

`scripts/checkDecks.ts` regenerated the repo's main seeded deck streams in both deck types (Bust and Undo makeups). Undo decks were also compared with their wilds turned back into tens. The script also read the saved deck files listed below.

Result: **2,050 audit decks compared with 7,893,806 known deck orders: 0 matches** (`decks/INDEPENDENCE.txt`, which calls the figure "comparisons"). The figure is 3,940,000 stream positions, each checked in both makeups (7,880,000), plus 13,806 decks read from files.

The known decks covered:

- **Seeded streams:**
  - VALIDATION 0-999,999
  - TEST 0-299,999
  - TRAIN 0-999,999
  - maze training stream 0-299,999
  - six maze deck streams, 0-9,999 each
  - the training script's per-thread streams for iterations 1-4, threads 0-15 and games 0-19,999
- **Deck files:**
  - all six `maze/decks` files (12,800 decks)
  - `sim-results/winrate-study/real-decks.json` (6 decks)
  - `sim-results/safe1000/decks-final-1000.json` (1,000 decks). This file was missed at first because of a wrong path; that was fix F1.

Some streams were **not** regenerated:

- `trainExact`, `genReturns` and `tune.ts`
- the training script's streams beyond iteration 4 or thread 15
- card prefixes inside old replays
- the deck of the recorded human game (listed as a deck source in survey-tooling.md §5, absent from INDEPENDENCE.txt)

The first three items are on the wider list recommended in survey-tooling.md §5b. The independence claim therefore rests mainly on how the decks were built: a different generator and a 256-bit seed. The survey estimates the chance of an accidental match against fewer than 10⁷ known decks at under 10⁻³⁴ (survey-tooling.md §5b; an estimate, not a measurement). The 0-match check is a backstop.

**Conclusion.**

- No audit deck was used for training or tuning.
- Engines and settings were frozen before the final run, and the engine-file fingerprints did not change (14 files; §2f).
- Nothing was tuned on these results.
- The final results are therefore **validation** results, not exploratory ones (BENCHMARK_METHOD.md §2).

### 4. Hidden information

#### 4a. What an engine can and cannot see

| An engine is given | An engine is not given |
|---|---|
| The board (all 4 columns) and the current card | The order of the cards not yet dealt |
| How many cards of each rank are still unseen. This is the summary of all observed cards. | The deck files, master seed, deck fingerprints or simulator random state |
| Holds left, busts used, current streak, banked score, game-over flag, whether Perfect is still possible | Simulator internals that hold the future deck |
| Undo mode only: the next card, when the player has legitimately seen it (after a place-look-undo peek) | Benchmark answers or future outcomes |

Source: survey-exposure.md:116 (`compactGame.ts:124-145`), BENCHMARK_METHOD.md §2 and §7.

- **Where the simulator reads ahead in the deck.** In the Undo simulator this happens in exactly one place. On a peek it reads the next card (`blitzPlanning.ts:303`), which the rules permit. The value is used only for that one decision and never stored in a cache (survey-rules.md §4). The shipping arm `none` never peeks.
- **Engine randomness.** The engines are deterministic. They have no random generator of their own, so there is no engine seed to keep apart from the deck generator (BENCHMARK_METHOD.md §1 and §7). The Bust simulator does create a per-game random stream, but by the code's own comment only the random baseline uses it (and mistake policies, which were not benchmarked); see §4c. The only randomness that affects the benchmarked games is the deck order, and that is fixed in the deck files.
- **Searching over possible future cards.** This is allowed, and the engines do it using the counts of unseen cards. They never read the actual order.

#### 4b. The prefix-sharing test

The test is `scripts/hiddenInfo.ts`; results are in `hidden-info/results.json`.

- **Method.**
  - Deck A is a fresh deck from its own hash stream.
  - Deck B copies A's first *k* cards. The rest of B is reshuffled until card *k*+1 differs.
  - The cuts were *k* = 10, 25, 40, 44, 48 and 50, with 10 deck pairs per cut: 60 distinct deck pairs per mode. Every engine or arm of a mode played the same 60 pairs (`hiddenInfo.ts` makes each pair once per mode, cut and pair number, then runs it for every engine).
  - That gives 300 engine-pair tests (3 Bust engines × 60 + 2 Undo arms × 60) on 120 distinct deck pairs.
  - Every game ran in its **own fresh worker**, so no cache carried over. It used the same code path as the benchmark, with the full deck order handed to the simulator. A leak anywhere in that path would show up as a different decision on the shared cards.
  - In total there were 608 fresh-worker games, run on 7 threads in 605 s.
- **Pass rule.** An engine that does not peek must make identical decisions on cards 1 to *k*. The peeking arm must match on cards 1 to *k*−1. When it peeks at card *k*, it legitimately sees card *k*+1, which differs between the two decks.

| Mode | Engine / arm | Pairs | Violations | Diverged only after the shared cards | Same moves all game | Diverged at the last shared card (peek, allowed) |
|---|---|---:|---:|---:|---:|---:|
| bust | Latest | 60 | **0** | 58 | 2 | 0 |
| bust | Experimental | 60 | **0** | 55 | 5 | 0 |
| bust | Last Gen (HEAD copy `optimal6`) | 60 | **0** | 58 | 2 | 0 |
| undo | Undo engine, arm `none` (shipping) | 60 | **0** | 55 | 5 | 0 |
| undo | Undo engine, arm `always` (peeks; not shipping) | 60 | **0** | 47 | 2 | 11 |

- **Anchors.** Smoke decks 0 and 4 were re-played in fresh workers for each of the 3 bust engines and Undo arm `none`. All **8 of 8** reproduced the smoke benchmark's moves exactly. Both decks were first in their benchmark thread block, so the benchmark also started them with empty caches.
- **Skipped base decks.** 4 base decks were skipped and replaced by the next deck: bust *k*=50 deck 9, and undo *k*=50 decks 5, 6 and 7. In each, the last two cards had the same rank, so no partner deck could differ at card 51. Every cut still has 10 pairs.
- **New ground covered.** The cuts at 44, 48 and 50 put the last shared decisions (from card 41 on) inside the 12-card exact-endgame window. The Bust path also includes the between-card pre-solve. Neither area was reached by the repo's own leakage tests (survey-tooling.md §6).
  - In some low-card endings the exact solve does not finish within its budget and the search decides instead (stress/STRESS.md, "Latency"). So these cuts do not always exercise the exact solver.

#### 4c. Limits of the test

- **Sample size.** There were 10 deck pairs per cut. Zero violations in 300 engine-pair tests on 120 distinct deck pairs is strong evidence, but a leak that shows up only rarely could be missed.
- **Last Gen was tested through its HEAD copy** (`optimal6`), not the 6c036de worktree (`hiddenInfo.ts`, `BUST_ENGINES`). The two differ on 1 of 1,000 benchmark decks (§2g).
- **Not tested:**
  - the extra Undo arm `base`
  - the "selective" peek policy
  - the live app path (time-limited search, pondering, browser worker)
  - any future server API

  In real play the app has no deck at all, because the player types in each card. Even so, a server API needs its own boundary test (see the privacy and API section).
- **Same engine seed.** The brief asks for the unseen deck order to be changed while the engine seed stays the same.
  - The benchmarked engines use no randomness (BENCHMARK_METHOD.md §1).
  - The Bust simulator creates a per-game policy random stream from the run seed and the game number (`src/engine/simulator.ts:977-999`). In this test both decks of every pair ran with seed 0 as game 0 (`hiddenInfo.ts`, `runJob`), so that stream was the same for both.
  - The Undo simulator has no random stream (`blitzPlanning.ts` draws no random numbers).
  - The brief's condition was therefore met.

### 5. Determinism and repeatability

| Check | Scope | Result | Source |
|---|---|---|---|
| Latest full re-run (after the laptop slept; F6) | 1,000 bust decks, same 7-thread layout | Identical moves and identical non-timing fields on **1,000 of 1,000** decks | BENCHMARK_SUMMARY.json `modes.bust.latestRetime` (`decisionIdentical` true; no deck with a move or record difference) |
| Undo run with traces vs without traces | 1,000 undo decks, arm `none` | Identical game records on all 1,000 decks (the untraced run saves no moves); mean score 8,398.05 in both | `results/final-notrace/undo-none-notrace.json` vs `results/final/undo.json` (re-compared for this section across all non-timing fields) |
| Deck 0153 block (decks 143-153, one worker) | 2 runs in each revision | 6c036de: 11,400 twice. HEAD copy: 10,400 twice. Decks 143-152 have the same moves in both revisions | `results/parity153/` |
| Fresh-worker anchors | Smoke decks 0 and 4 for 4 engines or arms | 8 of 8 reproduced | `hidden-info/results.json` `anchors` |
| Engine files | 14 files | Fingerprints identical before and after the final run | `results/final/engine-files-*.sha256` |

**A decision can depend on what the same worker solved earlier.**

- **The mechanism.**
  - Each benchmark worker keeps one searcher for its whole block of decks.
  - The exact-endgame memory (a 32 MiB cache) carries over from game to game, and the per-decision solver budget counts only work not already in that cache.
  - The cached values are exact, so the cache never changes a value. It can change *whether* an exact solve finishes within budget, and so it can change the move.
  - Sources: survey-tooling.md §0.3; survey-exposure.md "Stateless or not".
- **Consequences for the benchmark.**
  - Results reproduce exactly only with the same thread layout. That layout is recorded: 7 contiguous blocks of up to 143 decks, one searcher per worker (BENCHMARK_METHOD.md §3; result headers `threads` = 7).
  - How often a different layout or a cold cache would change a move was **not measured**. Only the fresh-worker anchors show that a cold cache reproduces the benchmark when the benchmark itself also started cold.
- **Consequence for a server (inference, not measured).**
  - The repeatability shown here holds for the benchmark's simulation settings, whose budgets are node and state counts with no clock limit (FIXES.md F6).
  - The app's live search is time-limited: 28 ms, ×1.75 in tactical positions (survey-exposure.md, "Stateless or not"). On a server its moves could therefore also vary with CPU speed and load.
  - With a shared warm cache, two users in the same position could also get different moves depending on earlier traffic.
  - The moves stay legal, but their quality may differ. Whether this happens, and how often, was not measured; survey-exposure.md marks these server consequences [I]. The server section discusses the options.

### 6. Fix log summary (FIXES.md F1–F16)

| # | Type | What happened | Changed an engine decision? |
|---|---|---|---|
| F1 | Integration (audit tool) | The independence check pointed at a wrong path, so it silently skipped the safe-1000 deck file. After the fix it re-ran: 0 matches in 7,893,806. | No (deck check only) |
| F2 | Integration (audit tool) | The Undo runner called a function with an argument it does not take. | No (header field only) |
| F3 | Integration (audit type-check settings) | Type definitions used by `src/` were hidden. | No (type-check only) |
| F4 | Measurement | The per-game CPU field inside a worker thread measures the whole process, not the game. The field is kept but not reported. Per-move CPU comes from the single-threaded server profile instead. | No |
| F5 | Verification classification (added after the final run) | Two Undo games have a wrong breakdown but a correct score (§2e). They are labelled, not failed. The engine bug is reported, not fixed. | No |
| F6 | Measurement incident | The laptop went into sleep on battery 23 s into Latest's run. 48 games recorded "decisions" of 10-910 s. Latest was re-run on the same decks while awake. Moves were identical, and only the timings were replaced. | No (verified identical, 1,000 of 1,000) |
| F7 | Disclosure (not a fix) | HEAD's copy of Last Gen differs from the historical Last Gen on deck 0153. This is a code difference between revisions, not randomness (§2g). The historical run stays the reported result. | No |
| F8 | Integration (audit tool) | The hidden-information partner-deck generator looped when the undealt cards held one rank. Such base decks are skipped and recorded (1 bust, 3 undo; §4b). | No |
| F9 | Analysis | The timer-sensitivity formula first gave early-ending games a time award of 0; corrected to the repo's deck-progress scaling. | No |
| F10 | Analysis | Paired yes/no tests (exact McNemar) added after the final runs, labelled as secondary analyses. | No |
| F11 | Measurement | The untraced Undo run was restarted with the original 7 threads before any result was used. | No |
| F12 | Integration (audit tool) | The regression tool aliases the historical engine name to `optimal6` for the objective description only. | No |
| F13 | Analysis | `regressions/investigate.ts`: regression lists widened, `--rollouts 300` and a fixed continuation policy chosen in the tool. First proposed in BENCHMARK_REPORT.md §7.3, now logged in FIXES.md. | No |
| F14 (after the report draft) | Verification/classification | The Last Gen row for deck 0153 carried the parity-copy label. The historical moves were re-played by the Python scorer and the app's rules engine, and the label was corrected (§2g). A `benchmark_revision` column and a `benchmarkRevision` field were added. | No |
| F15 (after the report draft) | Verification/classification | The predeclared `applyCard` re-play was run for the 3,000 final and 75 smoke Bust replays and both deck-0153 games, and the unit-test and repo-test logs were saved (§2a, §2b). | No |
| F16 (after the report draft) | Disclosure | ENGINE_MANIFEST.json addenda (manifestVersion 2): the Undo engine's search object and hash, the time model, the recovery rule, an `optimal6@HEAD` entry, the auxiliary models, corrected optimal-7 wording. | No |

FIXES.md now has a type legend (I, M, V, A, D) and marks F13–F16 with it. The types of F1–F12 above are this section's classification. Strategy changes: none.

**What the fix log shows.**

- FIXES.md states that no engine, rules, model or app file was changed during the audit, and that all fixes are in the audit's own tools under `product-audit/`. The engine-file fingerprints support this for the 14 files they cover (§2f).
- No fix changed an engine move.
- **F6 is a disclosed deviation from the predeclared method.** BENCHMARK_METHOD.md §4 says "No re-runs, no best-of", and its preamble says that a change after that point gets a new benchmark revision.
  - Latest was re-run. Every move and every non-timing field was identical, so the re-run's timings replaced the sleep-affected ones.
  - Under the original timings, the predeclared timeout rule would have turned 48 Latest games into 0-score failures (BENCHMARK_SUMMARY.json `modes.bust.latestRetime.originalTimingTimeouts` = 48).
  - FIXES.md at first kept **benchmark revision 1** on that basis. The original result file is kept.
  - **Superseded:** the brief's trigger is a fix that changes decisions *or scoring*. F6 (48 Latest games) and F5 (2 Undo games) changed headline scores from 0 to the verified score, so the reported results are **benchmark revision 2**. FIXES.md now states this in its header. BENCHMARK_RESULTS.csv (`benchmark_revision` = 2 on every row) and BENCHMARK_SUMMARY.json (`benchmarkRevision` = 2) carry it (F14). The revision-1 comparisons are in BENCHMARK_REPORT.md §5.2. The statistics did not change.
- The F5 label for 2 Undo games was also added after the final run (§2e). FIXES F5 says the re-placement completed "a 21"; that fits deck 0287 only. On deck 0985 the 600-point gap matches the five-card award (inference; report section 02, §5).
- The other re-runs were checks only and replaced no reported number: the F5 fresh re-run, the deck-0153 block (twice in each revision), the untraced Undo run and the hidden-information anchors.

Source: FIXES.md; `results/final/run.out`.

**Open items from this section.** These are inputs to "what must be fixed before selling".

1. **Owner:** confirm the mode mapping and the rule list in §1c. Record at least one real 52 Card Undo game as ground truth.
2. **App game Undo:** block a second consecutive Undo (or confirm the real rule). Clear or correct the remembered next card after an Undo (UNDO-3 and UNDO-3k).
3. **Undo simulator:** count the re-placement's clear in the breakdown (F5). Save the re-placement column in traces so recovery games can be replayed without reconstruction (§2d).
4. **Last Gen deck 0153: done** after the report draft. Its move list (`results/parity153/replays/lastgen-6c036de.jsonl`) passed the Python verifier and the `applyCard` re-play, and the CSV label is corrected (§2g; FIXES.md F14).
5. **Hidden-information test:** widen it to more pairs, the historical Last Gen worktree and the server API before launch (§4c).
6. **Predeclared `applyCard` re-play: done for Bust** after the report draft (FIXES.md F15; §2a). Undo games are not covered, because the app has no Blitz batch re-player; they rest on the Python scorer.
7. **Deck commitment:** publish or commit future commitments before the runs, so they work as an external timestamp (§3a).
8. **Saved test logs: done** after the report draft. `reference/unittest.log`: 33 tests, OK. `reference/repo-crosscheck-tests.log`: 3 files, 34 tests passed (§2a, §2b; FIXES.md F15).
9. **Repeatability across layouts:** a bounded test on a separate deck subset, with one fresh worker per deck and its size stated, to measure how much cache state moves the headline means (§5). Not run.
