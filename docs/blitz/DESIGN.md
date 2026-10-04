# 21 Blitz preset for Optimal 8 — design (2026-10-04)

Brief: `Claude_Optimal8_21Blitz_Prompt.md` (user upload). Base: `main` at 991da58 (optimal-8). Branch:
`claude/affectionate-lovelace-nph8by`, restarted from `main`.

Sources: the brief transcribes https://tetherstudios.com/game-rules/21-blitz (checked by the author on 2026-10-04). Neither
that page nor the App Store / Skillz pages could be fetched from this environment (network egress blocked), so every
rule below has evidence status **TRANSCRIBED** (from the brief), **INFERRED** (derived from transcribed facts) or
**PROVISIONAL** (not specified; conservative default; see the calibration checklist). Nothing is independently verified
against the live game.

## 1. What exists (audit, 2026-10-04)

Measured facts about Optimal 8 that constrain the adaptation (file:line in the audit transcripts):

- Ranks are a 10-entry alphabet `RANKS = ['A'..'9','T']`; `NUM_RANKS = 10` is a module constant used in 40+ files for
  loop bounds, array sizes and the column-table stride `code * NUM_RANKS + r`.
- A column is a 10-bit code (count 3 bits, hard total 5, hasAce, allSevens); the transition table is generated from the
  canonical scoring engine (`scoringEngine.resolveColumnSummary`) for every reachable code × rank.
- The search's transposition key packs the deck in base 17 into `k1 = deckKey*2048 + misc` (max 0.44 × 2^53 for
  Triumph). An 11th rank with 2 copies at base-17 position 10 pushes `k1` to 1.30 × 2^53: distinct positions would
  alias silently (Float64 equality). The exact endgame solver packs the deck in base 8 with only the LAST rank allowed
  more than 7 copies; with 14 ordinary tens and a trailing wild the 3-bit fields overlap, `supports()` returns false and
  `endgameSolverFor` returns null, so Blitz would run with no exact endgame and no error.
- Any change to Triumph's key packing or table stride changes hash distribution → eviction → node counts under the
  budgets → decisions. Triumph must keep its exact packing (base-17 k1, base-8 solver key, 10-rank loops).
- Terminal awards live in three places that must agree: `compactApply` (compactGame.ts), the solver's `place()`
  (endgameSolver.ts) and `gameEngine.applyCard`; the brute-force reference (`src/tests/endgameReference.ts`) derives its
  ground truth from `compactApply`.
- Features: append-only layout (NF_V1 86 → NF_V2 103 → NF_V3 113); the loader zero-pads shorter models and
  `extractFeatures(..., needed)` computes only the leading features a model uses. The 10 deck-density features are a
  fixed block (`dens_A..dens_T`, then `dens_low`).
- The known next card has exactly one in-tree entry point in the search (`SearchV2.chance` at ply 1 after the root
  move) and one in the solver (`rootMove` → must bypass `chance()` so a conditional value is never memoised under an
  unconditional key).
- The ponder worker and client hard-code `GAME_RULES`, `optimalModel()` and `OPTIMAL_WORKER_SEARCH`; the protocol has no
  preset field.
- Keyboard map: A, 2–9, 0/T cards; Q W E R columns; H hold mode; U/Backspace input correction; Esc; Space/Enter practice.

## 2. Decisions

### 2.1 Rank alphabet: one stride, per-rules loop bound
- `RANKS = ['A','2',…,'9','T','W']` (11 entries). `RANK_STRIDE = 11` sizes every rank-indexed array and the column-table
  stride. `cr.nr = rules.deckComposition.length` (10 for Triumph, 11 for Blitz) is the loop bound everywhere.
- The exported `NUM_RANKS` constant is REMOVED so the compiler lists every use site; each becomes `RANK_STRIDE` (sizing /
  index math) or `cr.nr` / `T.nr` (loop bounds). Triumph loops never touch index 10, so every Triumph value, key,
  probability and feature is unchanged. Memory +10 %.
- W = black Jack (wild). Red Jacks are T (ten-value) for the engine; their identity is kept in the input/replay record.

### 2.2 Blitz rules (`src/config/blitzRules.ts`, `BLITZ_RULES: GameRules`, own `rulesVersion`)
| field | value | evidence |
|---|---|---|
| deckComposition | [4×9, 14, 2] (A..9, ten-value, wild) | TRANSCRIBED (14 = 4 T + 4 Q + 4 K + 2 red J) |
| columnCount / maxLives / maxHolds | 4 / 3 / 0 | TRANSCRIBED (third bust ends play; no Hold in Blitz) |
| score21 / scoreFiveCard / scoreFiveCard21 / scoreThreeSevens | 400 / 600 / 0 / 0 | TRANSCRIBED; a five-card 21 = 400 + 600 by additive stacking; no 7-7-7 award |
| stacking.mode | ADDITIVE | TRANSCRIBED ("qualifying clear awards combine") |
| wild (new) `wildRank: 10`, `scoreWildClear: 200` | wild always clears the column it is placed on | TRANSCRIBED |
| `wildClearsEmptyColumn: true` | | INFERRED: the streak table pays a 5th and 6th consecutive clear; with 4 columns a 5th clear is only possible by a wild on an empty column |
| `wildCountsTowardsTotal: false` | the wild adds 200 only, never also 400 for making 21 or 600 as a fifth card | PROVISIONAL (conservative: fewer points) |
| streakBonusTable / beyond | [0,250,500,750,1000,1250] / REPEAT_LAST | TRANSCRIBED (7+ unreachable: 4 columns + 2 wilds) |
| streak resets | non-scoring placement: yes; bust: yes; hold: n/a | PROVISIONAL (as Triumph) |
| `noBustBonus: 100` (new) | at deck completion with 0 busts | TRANSCRIBED |
| perfectDeckBonus 1000 + `perfectRequiresEmptyBoard: true` + `perfectRequiresNoBusts: false` (new) | all 4 columns empty after the last card | TRANSCRIBED ("all cards cleared from board"); bust-eligibility PROVISIONAL |
| bustClearsColumn | true | PROVISIONAL (as Triumph) |
| time (new) `timeLimitSec: 180`, `pointsPerSecond: 10`, `earlyEndTimeScaling: 'deck-progress'` | time award = 10 × seconds left × (cards played / 52) when the game ends early; × 1 at deck completion | TRANSCRIBED value; PROVISIONAL formula |
| undo (new) `undo: { depth: 1, afterClear: false, afterBust: false, afterTerminal: false }` | the planner relies on Undo only after a plain non-scoring, non-busting placement | TRANSCRIBED depth 1; PROVISIONAL restrictions (conservative) |
| Ace 1/11, Q/K/T = 10 | | TRANSCRIBED; the source sentence that mentions the Ace twice is recorded as a source inconsistency; normal Ace handling is used |

Triumph's `GAME_RULES` gains the same new fields with Triumph values (`scoreWildClear 0`, `noBustBonus 0`,
`perfectRequiresEmptyBoard false`, `perfectRequiresNoBusts true`, no time, no undo) → `rulesVersion(GAME_RULES)`
CHANGES (the hash covers the key set). Models tagged with the old hash are re-tagged by a one-line alias table so that
`SearchV2`'s rules-version check keeps passing for the Triumph model; a test pins both hashes.

### 2.3 Scoring/transition semantics for the wild
- In `resolveColumnSummary`/`buildColumnTable`: a W placement on any code (including 0 when `wildClearsEmptyColumn`)
  → `F_CLEARS | F_SCORED | F_WILD`, points `scoreWildClear` (+ nothing else while `wildCountsTowardsTotal` is false),
  next = 0. A W never busts, never stays in a column, so the 10-bit code needs no wild bit.
- `gameEngine.applyCard` mirrors this through the same scoring function (`evaluatePlacement(column, card, rules)`).
- `ScoreType` gains `'WILD'`; `F_WILD = 128` flag.

### 2.4 Terminal awards (one function, three callers)
`terminalAwards(cr, cols, busts, holdsUsed)` → `{ perfect, noBust }` used by `compactApply`, solver `place()` (with the
target lane's `T.next[i]` since `cols[t]` is updated after the terminal branch) and `gameEngine`. Triumph: perfect iff
busts 0 (board ignored), noBust 0. Blitz: noBust 100 iff busts 0; perfect 1000 iff every column empty.
Time points are NOT in the tree (no clock in any key; constant across the moves of one decision). They enter (a) the
simulator's final score, (b) the peek/undo decision as the cost of seconds, (c) nowhere else.

### 2.5 Keys
- Search TT (Blitz only): `k1` keeps base-17 over ranks 0..9; `k2 = k2 * 3 + deck[W]`. Triumph path byte-identical.
- Solver (Blitz only): mixed-radix deck key `radix_r = comp_r + 1` (max 5^9·15·3 ≈ 8.8e7 < 2^27 → key b < 2^46);
  Triumph keeps base 8. `supports()` accepts any composition the chosen packing can hold; `buildMsRep` decodes per
  packing. Startup assertion: max packed key < 2^53 for both.
- Target mode (`endgameTarget`) is OFF for Blitz (its 50-point unit does not fit 10-pt time awards; the 9,000 target is
  Triumph-scale).

### 2.6 Known next card and game Undo (information vs physical state)
- `CompactState.known: number` (rank index of the next card when the player has seen it, else −1) — part of the
  position for the live/sim planner only; never part of a memo/TT key because it is consumed at the root:
  - search: in `chance()` at ply 1 with `known ≥ 0`, branch deterministically (deck[k]--, n--, maxNode), bypass TT get/set
    for that node; deeper nodes ordinary.
  - solver: `rootMove` with `known ≥ 0` → `deck[k]--; best(k, nAfter-1, …)` directly (never through `chance()`).
  - ponder: a pre-search is never consumed while a next card is known (the live path searches with the known branch,
    which is ~1/nr of the work).
- Game Undo (Blitz): `GameState.undoable: { stateBefore, card, move } | null` — set after a plain non-scoring non-busting
  placement, cleared after a clear / bust / terminal / second action (one step only). `undoLast()` restores the physical
  state and keeps `knownNext` (the revealed card). Input correction (U/Backspace) stays what it is (fix a typo; also
  resets `known`).
- Recovery: when every placement of the current card X busts and `undoable` is set, evaluate "undo P, re-place P, then X":
  root search on P with `known = X` over P's legal moves; value − time cost (undo + re-place seconds × 10). Recommend it
  when it beats accepting the bust. Never for a terminal/clear/bust previous action. Label `bustClass:
  'locally_forced_bust'` only after this fails.

### 2.7 Peek policies (benchmark harness; `SimConfig.blitz`)
Time model (ASSUMED, labelled): `secondsPerCard 2.0` (think + enter + place), `secondsPerUndo 0.5`, `secondsPerReplace
0.8`. Peek = provisional reversible placement (best non-bust non-clear move) → reveal Y → decide X with `known = Y` → if
the decision differs, undo + re-place (cost 1.3 s = 13 pts); if it is the provisional move, no extra cost.
- `none`: never peek; recovery still allowed.
- `always`: peek whenever a reversible placement exists and a next card exists.
- `selective`: plain root search → if the gap between the best two moves > `voiSkipGap` skip; else conditional values
  per possible next rank y (search with `known = y`, reduced budget) → VOI = Σ_y p(y)·max_m V(m|y) − max_m Σ_y p(y)·V(m|y);
  peek iff VOI > 10 × P(change) × 1.3 s.
Simulator owns the deck; the policy receives the current card, the known next card when revealed, counts and the board.

### 2.8 Evaluator
Append Blitz features after NF_V3 (computed only when `needed > NF_V3`): `dens_W`, `wilds_left`, `wild_on_empty_value`,
`p_wild_next`, `board_empty`, `cols_empty_x_n`. Train `blitz-lin-v1` with the existing pipeline under `BLITZ_RULES`
(`scripts/train.ts --rules blitz`), V1 heuristic behaviour + rollouts, then one policy-iteration step with the search as
behaviour. Until a trained model exists the preset uses `blitz-fallback-v0` = V1 heuristic leaf (labelled in the UI as
"fallback evaluator, untrained"). Models carry `rulesVersion(BLITZ_RULES)`.

### 2.9 App
- Preset switch (menu): `triumph` | `blitz`; stored in settings; the active preset's rules/model/configs flow through
  `presets.ts` (`activePreset()`); the ponder protocol carries the preset id; one searcher per preset in the worker.
- Keys (Blitz): `B` = black Jack (wild), `J` = Jack prompt (B black / R red), `N` = enter the observed NEXT card (sets
  `known`), `Z` = the game's Undo. Unchanged: A 2–9 0/T, Q W E R, U/Backspace (input correction), Esc.
- Recommendation shows the column, one reason, and "UNDO → …" / "peek worth it" when applicable; the next-card badge
  shows "next: 7 (seen)" or "next: unknown".
- History/replay: schema v2 adds `preset`, `rulesVersion`, card faces (`JB`/`JR`), `UNDO` actions, `knownNext`
  observations, `timeSec`; v1 records load unchanged (preset defaults to triumph).

### 2.9a Audit refinements (readers 3–6, 2026-10-04)
- `perfectModel.ts` returns 1 / null whenever `PERFECT_MODEL.featureCount !== NF`; appending Blitz features must leave
  that gate on 113 (`NF_V3`) and compute its features with `needed = 113`, or Triumph's bust-hazard and Perfect display
  silently switch off. Under Blitz rules the Perfect probability is `null` (model is Triumph-trained), never 0.
- Time stays out of `CompactState`, every key and the value model. Argument: within one decision the clock is the same
  for every move, so it cannot change the argmax; it differs only through (a) peeks/undos (charged at the decision layer
  as seconds × 10) and (b) the early-end scaling after a third bust, which the policy already avoids as "game over,
  no future points". The simulator keeps the clock and pays the time award in the final ledger. Documented
  simplification; the benchmark is labelled conditional on the ASSUMED timing model.
- `rulesVersion(GAME_RULES)` stays `r130489e2` (asserted by `blitzRules.test.ts`); untagged Triumph models are refused
  under Blitz rules by the preset layer (not by the loader, which is unchanged).
- Persistence: settings are boolean-only (`twentyone.settings.v2` whitelist) → the preset gets its own key
  `twentyone.preset.v1`; the serialized session gets `preset` beside `v: 1` and is deserialised with that preset's rules;
  the history recorder's ACTIVE_KEY meta gets `preset`; `RealGame` gets `preset` and Blitz results are tagged with the
  Blitz engine id and compared against the Blitz benchmark distribution, never against `OPTIMAL_ENGINE.sim`.
- Coach: `deckOfReplay`, `DeckReplayJob`, foresight/oracle/practice messages and the simulation worker carry the preset
  and resolve rules per record; `CoachAnalysis` gets `preset`; `ENGINE_IDS` gains the Blitz ids. Foresight (hindsight
  bound) under Blitz is supported only if `foresight.ts`/`clairvoyant.ts` generalise cleanly; otherwise labelled
  "Triumph only" in the Coach view rather than computed wrongly.
- Replay schema v2: `preset` (default 'triumph' on read), `faces` per CARD (`JR`/`JB`/`10`/`Q`/`K`/null), journal
  `GAME_UNDO` and `OBSERVED_NEXT`, `clock {limitSec, elapsedSec}`, summary `{wildClears, noBustBonus, timeAwardPoints,
  secondsLeft, perfectBoard, gameUndos, peeks}`, `GameOverReason` gains `TIME_UP`; `startingDeck` indexes by `rankIndex`
  (W counted); `EXPORT_SCHEMA_VERSION` 2 with preset/wild/time CSV columns; `humanReplay.parseToken` accepts `JB`/`JR`
  for Blitz traces (a bare `J` is rejected for Blitz fixtures, folded into T for Triumph as today).
- Hold-specific UI (hold button, hold dots, "I didn't hold", hold alert, Overlays' holds/three-7s lines) and the
  unverified-streak prompt (`LONGEST_VERIFIED_STREAK` 4) are gated per preset (Blitz: no holds; streak 6 is in the rules).
- ScoreType `'WILD'` is in; `F_WILD = 128` is the last free flag bit; `compactGame.getCompactRules` must include it in
  the scoreTypes mask; `gameEngine.applyCard`'s tally catch-all (`else fiveCard21s++`) must get an explicit WILD branch
  (tally gains `wildClears`).

### 2.10 Seeds
Blitz decks come from the same deck-set streams (different composition → different decks). Development: VALIDATION
600,000–600,399. Final test: VALIDATION 610,000–610,999 (touched once). Training: TRAIN set. Never used before.

## 3. Calibration checklist (unresolved; each maps to a rule field; import observed traces to resolve)
1. Wild on an EMPTY column: clears for 200 and extends the streak? (field `wildClearsEmptyColumn`, INFERRED true)
2. Wild numerical contribution: does W + column total 21 pay 400 + 200? W as the fifth card: 600 + 200? (`wildCountsTowardsTotal`, PROVISIONAL false)
3. Does a bust empty its column? Any explicit deduction? Effect on no-bust / perfect eligibility? (`bustClearsColumn`, `perfectRequiresNoBusts`)
4. Does Perfect require deck completion? Can a previously busted game be perfect? (`perfectRequiresEmptyBoard`, `perfectRequiresNoBusts`)
5. Undo after a clear / an ordinary bust / the final card / the third bust: available? (`undo.afterClear/afterBust/afterTerminal`)
6. Does Undo restore score, streak, bust count and bonus eligibility exactly? Does the clock keep running? (`undo.restoresExactly`, `undo.clockRuns`)
7. Early-finish and bust-out time award: exact formula, fractional seconds, rounding, timeout behaviour. (`earlyEndTimeScaling`)
8. The action boundary: one Undo = exactly the latest placement (never a multi-move rewind). (`undo.depth`)
9. Streak: does a bust reset it? a non-scoring placement? (`streak.resetOnBust/NonScoring`)
10. Time per card / undo / re-placement of a real player with this app (replaces the ASSUMED time model).

## 4. Out of scope / refused
No game-client automation, screen reading, input injection or concealment. Standalone simulator / trainer only.

## 5. Implementation status and deviations (2026-10-04, end of the campaign)

| Design item | Status |
|---|---|
| §2.1 rank alphabet, stride 11, per-rules `nr` | done (commit f34b65c) – Triumph bit-for-bit, 40-deck paired check IDENTICAL |
| §2.2–2.4 Blitz rules, wild row, shared terminal awards | done (624600c) – solver partitions keep empty lanes distinct; brute-force agreement with wilds |
| §2.6 known next card | done, as an explicit `known` parameter of `search()` / `solve()` (not a `CompactState` field: nothing on the hot copy path, nothing in any key) |
| §2.6 game Undo and recovery | done – session `gameUndo` / `gameUndoTarget`, `enterCard({ recovery })`, `planUndoRecovery(Live)` |
| §2.7 peek policies and time model | done – `simulateBlitzGame`, `decidePeek`; time stays outside the tree; `BLITZ_TIME_MODEL` ASSUMED |
| §2.8 evaluator | `blitz-lin-v1` trained (`train.ts --rules blitz`) and measured: −110 ± 152 vs the Triumph model inside the search → Triumph model kept as the labelled fallback (`blitzEvaluator()`); Blitz-specific features not added (no model to use them yet) |
| §2.9 app | done – presets, keys B/J/N/Z, NEXT indicator, game Undo, recovery steps, replay schema v2, per-preset session + history keys; Coach / Results stay Triumph-only and say so |
| §2.10 seeds | dev 600,000–600,399 and final 610,000–610,999 of the VALIDATION stream (Blitz composition) |
| §3 calibration | all 11 items still open – see HANDOFF.md "Evidence gaps" |
