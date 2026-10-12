# 21 Blitz – Undo reliability repair (2026-10-12)

The engine audit of 2026-10-07 (`product-audit/BENCHMARK_REPORT.md` §2 item 12; `product-audit/report/02-undo-results.md`
§5–§6; `04-regressions-stress.md` §3.4) found three defects in the 21 Blitz ("52 Card Undo") path. This report records
their repair. **No engine-strength claim is made from any check here**: these are regression and reliability checks on
the Undo path, not benchmarks. Engine identities, defaults, model weights, scoring, streak rules, safety behaviour and
the A / B / C search budgets are unchanged (verified by the existing test suite, see §5).

Machine for everything in this report: **Windows desktop, AMD Ryzen 5 5600X (6 cores / 12 threads), 48 GB, Windows 11
(10.0.26200), Node v24.15.0, npm 11.12.1**. This is **not** the Apple M1 the acceptance figures were written for (§4).

| | Before (audit finding) | After |
|---|---|---|
| Game Undo pressed twice in a row (UNDO-3) | second press allowed, rewinds two placements | **refused** until another placement is made (one-step model) |
| Remembered next card after two presses (UNDO-3k) | stale: the engine was told the wrong next card | cannot arise (second press refused); the kept observation is also validated against the restored deck |
| Undo guard across save / reload | nothing recorded | marker saved with the session; old saves load with Undo available |
| Simulator breakdown after a recovery (FIXES F5) | re-placement applied but not counted (`ptsHands`, `clears` short) | counted exactly once; the re-placement column is in the trace |
| Live recovery planner | infinite deadline, node and state budgets on the input path | 50 ms / 8,000 nodes / 40,000 states, one budget shared by everything; follow-up: the node and state caps are exact integer limits on what is used, and telemetry records every stop (see §3, §4) |

## 1. Game Undo state (`src/engine/session.ts`)

**One-step model, enforced.** `SessionState.undoSpentAt` records the history depth (`past.length`) at which the game's
Undo was last used. While the session is at that depth, `undoSpent()` is true: `gameUndoTarget` returns null, the Undo
button is disabled, `gameUndo` answers `UNDO ALREADY USED – place a card before undoing again (one step)` and changes
nothing, and `enterCard` offers no undo recovery (the client could not perform the Undo). Any new placement moves the
depth on and makes Undo available again.

**Exact restore.** `gameUndo` restores the snapshot taken before the undone placement: board, score, streak, lives,
deck counts and cards processed are the same objects as before (tested with a streak in progress and a deck count that
changed).

**Next-card information.** After one Undo the undone card is back in hand and an observed next card still describes the
card after it, so it is kept – but only if the restored deck can still deliver it after the card in hand (a second copy
when both have the same rank); otherwise it is dropped rather than advised on. The stale case of the audit (the second
press) is unreachable.

**Input correction stays separate.** The app's Backspace / U (`undo`) and column-tap correction (`correctLastCard`)
describe typing mistakes, not game actions. They move along the history without touching the marker, so correcting a
typo made after a game Undo lands back on a position that is still spent. The existing limits are unchanged: no Undo
after a clear, a bust, or the end of the game (`rules.blitz.undo.afterClear / afterBust / afterTerminal`, all false).

**Persistence.** `SerializedSession.undoSpentAt` is written with every save. On load it is accepted only as an integer
within the session's depth; anything else, and every session saved before this change, loads with `null` (Undo
available – the previous behaviour).

**Accepted undo recovery.** `acceptRecovery` rewrites the last two actions as the game saw them: the Undo of the previous
card, its re-placement, then the card. The position the Undo landed on is marked spent (`past.length − 2`), the new
placements on top of it are undoable as usual.

**PROVISIONAL.** Whether the real client refuses a second consecutive Undo is unverified (the transcribed rule – "Undo
is unlimited but reverses only the latest action" – is ambiguous). The app now enforces the written one-step model
(`BLITZ_RULES.blitz.undo.depth = 1`), recorded as calibration item `undo-consecutive` in
`BLITZ_CALIBRATION_CHECKLIST` (`src/config/blitzRules.ts`). If the client turns out to allow repeated presses,
supporting that is NOT just a matter of relaxing the guard (correction, follow-up of 2026-10-12): after a second rewind
the card that follows the card in hand is the first undone card, not the observed one, so the card-knowledge ordering
(what `knownNext` means after each rewind, when it must be invalidated or re-derived) would have to be implemented and
tested, and the planner's recovery would have to be re-examined for multi-step rewinds. None of that is implemented;
the one-step model stands until the client is observed.

## 2. Simulator accounting (`src/engine/blitzPlanning.ts`)

In `simulateBlitzGame`'s recovery branch the previous card is re-placed with `compactApply`; that step's hand points,
streak bonus, terminal award, clear and wild-clear are now added to the game record, and the longest streak is
updated. The undone placement was a plain, non-scoring one by construction (`placementReversible`), so nothing is
subtracted. New traces record the re-placement as `replaceMove` on the `recovered` step; the field is optional, so
every older trace still reads (its absence means "unknown", as the audit's verifier already treats it).

**Fixtures (the audit's two mis-recorded games), original simulator configuration** (`BLITZ_SIM_SEARCH`, arm `none`:
recovery on, no peeks; `scripts/blitzUndoFixtures.ts`; output `fixtures-verification.json` in this folder – the
historical audit files are untouched):

| Deck | Score | Displayed | Hand points | Clears | Recovery step | Re-placed on |
|---|---:|---:|---:|---:|---|---|
| `undo-final-0287` | 8,400 (unchanged) | 9,147 (unchanged) | **6,800** (was 6,400) | **15** (was 14) | 46 | column 1 |
| `undo-final-0985` | 7,750 (unchanged) | 8,497 (unchanged) | **6,400** (was 5,800) | **16** (was 15) | 41 | column 3 |

Both now equal the independent Python reference (`product-audit/reference/verify-final.csv` lines 4289 / 4987), and an
independent re-tally of each new trace through the rules engine alone (`retally` in the script) reproduces the same
numbers. The recorded columns agree with the audit's reconstruction notes. Before the fix the same script reproduced
the audit's short counters bit for bit (6,400 / 14 and 5,800 / 15) on this machine.

## 3. Bounded live recovery (`src/engine/strategyEngineV2.ts`, `strategyEngineV2Live.ts`, `config/blitzEngine.ts`)

`BLITZ_RECOVERY_BUDGET = { deadlineMs: 50, nodes: 8,000, states: 40,000 }`. `planUndoRecoveryLive` creates one
`SharedSearchBudget` per evaluation and passes it to `planUndoRecovery`, which values every alternative in a single
`SearchV2.rootValuesBounded` call:

- the exact endgame solver runs first inside its window (≤ 12 cards), with the **deadline** and the **remaining state
  budget** passed into `EndgameSolver.solve` in its *strict* mode (opt-in, used only here): the state budget is an
  **integer cap on states expanded** – the state that would exceed it is refused before it is expanded, at every level,
  small subtrees included – and the clock is checked every 8 expansions at every level;
- if the solve does not finish, the ordinary search takes what is left: the same deadline and the **remaining node
  budget as an integer cap on nodes used** (bounded mode: the node that would exceed the cap is refused before it is
  counted; no tactical ×1.75, late-game or close-decision boost; the clock is checked every 32 nodes);
- the budget object is debited in place, so nested work shares it; `exhausted` names the **first** limit that stopped
  further work, including a limit that ended the deepening after a depth had already completed.

**Contract, as enforced (follow-up of 2026-10-12).** Across one recovery call: search nodes used ≤ 8,000 and solver
states expanded ≤ 40,000, exactly (the first version checked the node count every 32 nodes with a greater-than test
and so recorded 8,032 for a budget of 8,000; the solver exempted subtrees with < 4 cards). The 50 ms deadline is shared
by the solve and the search and is **cooperative**: it is checked at the granularities above, so the wall-clock
overshoot is small (measured ≤ 0.4 ms) but not a hard real-time guarantee. The production solver and search
(simulations, benchmarks, the live recommendation) keep their previous behaviour: strict mode is a per-call opt-in of
the bounded recovery path only.

**Telemetry** (`RecoveryTelemetry`) distinguishes three facts that can all hold at once: `completed` – a value vector
exists (an exact solve, or at least one completed search depth; values from a completed depth are kept even when the
next depth was stopped); `exhausted` – the first limit that stopped further work (`deadline` / `nodes` / `states`, taken
from the solver's and the search's own stop reports, never inferred from a missing result); `offered` – a recovery plan
was returned. When no values exist the planner returns null: `enterCard` makes no offer and the recommendation it
already has – the legal forced bust – is what the player sees.

## 4. Latency of the bounded planner on this machine (not an M1 verification)

Corpus: `stress-corpus.json` – forced-bust positions with an undoable previous placement, generated deterministically by
`scripts/blitzRecoveryCorpus.ts` from the audit deck file `undo-final-1000` (simulator play, re-played through the app's
rules engine, so every item is a real `GameState`). Measurement: `scripts/blitzRecoveryLatency.ts`, 100 calls each with
cold caches (a new searcher with a private, empty solver memo per call) and warm caches (the live wrapper and the shared
memo after one pass), production budget, output `latency-<host>-2026-10-12.json`.

100 positions; in 70 of them the previous card has no other non-busting lane, so the planner answers at once without
searching ("evaluated" = the other 30, which search or solve; 18 of the 100 are inside the 12-card exact-endgame
window). Every table cell is in ms unless it says otherwise.

**Run 2 (follow-up, exact caps and honest stop reports) – file `latency-desktop-31tdcri-2026-10-12-2.json`:**

| Cache | Calls | p50 | p95 | max | Evaluated | p50 | p95 | max | First stop deadline / nodes / states | Values exist | Values AND a stop | No values | Offers (with a stop) | Max nodes | Max states |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|
| cold | 100 | 0.01 | 14.1 | 50.3 | 30 | 2.3 | 50.1 | 50.3 | 7 / 7 / 0 | 28 | 12 | 2 | 8 (4) | **8,000** | 20,956 |
| warm | 100 | 0.02 | 4.9 | 17.9 | 30 | 0.18 | 12.6 | 17.9 | 5 / 7 / 0 | 30 | 12 | 0 | 10 (4) | **8,000** | 13,533 |

Reading: nodes used never exceed 8,000 and the position that needs more than the budget now stops at exactly 8,000
with `nodes` recorded; the state cap (40,000) was not reached by any position. "First stop" counts every call whose
deepening a limit ended, whether or not values existed by then – which is why the counts rose from run 1: the same
stops happened there but went unrecorded whenever a completed depth supplied values. The `deadline` stops are mostly
the search's predictive cut-off (an iteration that would not fit before the deadline is not started); the two cold
calls without values are endgame positions whose exact solve starts from an empty memo (warm, after pondering has
filled the memo, they solve and make their offers). Maximum wall-clock overshoot of the 50 ms deadline: 0.25 ms
(cooperative checking). Nothing ran over 80 ms or 150 ms, cold or warm.

**Run 1 (first version, kept for the record) – file `latency-desktop-31tdcri-2026-10-12.json`:**

| Cache | Calls | p50 | p95 | max | Evaluated | p50 | p95 | max | Stops recorded deadline / nodes / states | No values | Offers | Max nodes | Max states |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|
| cold | 100 | 0.01 | 12.5 | 50.4 | 30 | 1.8 | 50.1 | 50.4 | 2 / 0 / 0 | 2 | 8 | 8,032 | 28,006 |
| warm | 100 | 0.01 | 3.9 | 14.2 | 30 | 0.06 | 11.2 | 14.2 | 0 / 0 / 0 | 0 | 10 | 8,032 | 12,771 |

Run 1's "8,032" and "0 node stops" are the two defects the follow-up fixed: the node check ran every 32 nodes with a
greater-than test, and a stop that followed a completed depth was not recorded.

**Acceptance (p95 ≤ 80 ms, max ≤ 150 ms) is defined for an idle Apple M1.** The numbers above are from the Ryzen
desktop and are reported as such; no M1 verification is claimed. The budget itself (50 ms deadline) bounds the
computation on any machine; what differs between machines is how often the deadline, rather than completion, ends it.

## 5. Checks

All on this machine, 2026-10-12, from a clean checkout of `b3f75f6` plus the changes listed in §6.

| Check | Result |
|---|---|
| `npm run typecheck` | passes |
| `npm test` (before the change) | 48 files, 645 passed, 1 expected fail, 1 skipped (647) – 612 s |
| `npm test` (after the repair, c01351a) | 49 files, 659 passed, 1 expected fail, 1 skipped (661) – 637 s |
| `npm test` (after the follow-up) | **49 files, 666 passed, 1 expected fail, 1 skipped (668)** – 656 s |
| `npm run build` | passes (tsc + vite build), both times |
| New tests (`blitzUndoReliability.test.ts`) | 21 passed: 7 Undo-state, 2 simulator accounting (incl. the two audit fixtures under the original configuration), 5 bounded-planner, 7 budget-contract (exact node and state caps, a stop after a completed depth, real stopping reasons, shared debiting, searcher usable after interruption, the whole corpus under both a long deadline and the production budget) |
| Fixture script (`scripts/blitzUndoFixtures.ts`) | ALL OK twice: `fixtures-verification.json` (repair) and `fixtures-verification-2026-10-12-followup.json` (after the shared solver / search changes: same counters, same scores) |
| Latency script | §4 (two runs, two files) |

The pre-existing **expected failure** is `strategy.test.ts` "KNOWN WEAKNESS: prefers a five-card 21 over an ordinary
21" (declared `it.fails`, unchanged). The pre-existing **skip** is a `skipIf` test whose optional input is absent on
this machine (`dreamDeck.test.ts` needs SciPy; there is no Python here). Neither is related to this work.

**Real app** (an isolated instance: port 5175, `TWENTYONE_HISTORY_DIR` pointing at a temporary folder, so the real
history was never touched; driven in the browser pane): 21 Blitz preset – two placements, Z undoes the last one
(board, deck count and score restored), a second Z shows `UNDO ALREADY USED – place a card before undoing again (one
step)` and changes nothing; "saw next = 9" then re-entering the undone 8 gives advice "conditioned on the next card: 9";
after that placement Z works again; a page reload restores the game with the guard still in force; a forced bust
(lanes 15 / 12 / 18 / 12 and a ten) shows the recovery offer (UNDO the 2 · 2 → C4 · 10 → C2) with the bust left on the
board, "I DID THE UNDO" rewrites the last two actions (lives back to 3), Z then undoes the ten and a second Z is refused;
switching the preset to Triumph 21 and back resumes the Blitz game unchanged with the guard intact; History lists the
in-progress game, the "Where your history is kept" panel names the (isolated) disk folder, the chip reads "Saved · on
disk", and the folder holds the game record (journal with `GAME_UNDO`, `OBSERVED_NEXT`, `RESTORED`, `CORRECTION`) and
the session snapshot with `undoSpentAt` equal to the current depth.

**Unchanged, by construction and by the unchanged tests:** A / Optimal-8 default, B / maze-lin-v1c selectable, C /
maze-lin-v2a not in the app; model weights, Triumph scoring, streak rules, the safety rule, the A / B / C search budgets
(the simulator path takes no budget object; only the live recovery planner does). No retraining, no new datasets, no
engine comparison.

## 6. Files

- `src/engine/session.ts` – `undoSpentAt`, `undoSpent()`, the refusal, the next-card validation, persistence.
- `src/engine/blitzPlanning.ts` – recovery accounting, `replaceMove` in traces, `budget` parameter of `planUndoRecovery`.
- `src/engine/strategyEngineV2.ts` – `SharedSearchBudget`, `createSharedBudget`, `SearchV2.rootValuesBounded`, bounded
  mode of `search` (exact node cap, `SearchTelemetry.stoppedBy`).
- `src/engine/endgameSolver.ts` – strict mode of `solve` (exact state cap, `EndgameTelemetry.stoppedBy`), opt-in per call.
- `src/engine/strategyEngineV2Live.ts` – bounded `planUndoRecoveryLive`, `RecoveryTelemetry` (completed / exhausted / offered).
- `src/config/blitzEngine.ts` – `BLITZ_RECOVERY_BUDGET`. `src/config/blitzRules.ts` – calibration item `undo-consecutive`.
- `src/tests/blitzUndoReliability.test.ts` – 21 tests (14 for the three repairs, 7 for the budget contract).
- `scripts/blitzUndoFixtures.ts`, `scripts/blitzRecoveryCorpus.ts`, `scripts/blitzRecoveryLatency.ts` (never overwrites
  an earlier measurement: a new dated file per run).
- This folder: `fixtures-verification.json`, `fixtures-verification-2026-10-12-followup.json`, `stress-corpus.json`,
  `latency-desktop-31tdcri-2026-10-12.json` (run 1), `latency-desktop-31tdcri-2026-10-12-2.json` (run 2).
