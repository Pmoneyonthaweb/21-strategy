# HANDOFF – Blackjack Arena mode (2026-10-18)

Branch `blackjack-arena` (from `claude/affectionate-lovelace-nph8by`). A separate, manually operated blackjack
analysis / practice game inside the app: menu → **Blackjack Arena**. Exact expected-value engine on the remaining
single deck (bet 200 / 350 / 500, HIT / STAND / DOUBLE / SPLIT), event-sourced match with undo, settlement, saved
matches, import / export, replay, counter reconciliation, editable rule profile with observed / assumed status. The
four-column game, its engines, store, session and history are unchanged. Full write-up, assumptions, validation,
benchmark and the how-to-add-a-rule handoff: `docs/blackjack-arena/README.md`.

```
npm run app                       # the app (menu → Blackjack Arena)
npm run bj:test                   # 37 engine + reducer + budget tests
npm run bj:latency                # engine latency on this machine
npm run bj:bench -- --games 1000 --start 710000 --shards 6 --chunk 25 --out sim-results/blackjack/final-1000.json
```

## Finishing checklist (what is NOT done yet, in order)

1. **Held-out benchmark – re-run required.** The only 1,000-shoe run was made before a bug fix (an aborted split
   enumeration corrupted the evaluator's pool; fixed in `engine.ts` with `snapshot()` / `restore()`, regression test
   `src/tests/blackjackBudget.test.ts`). Its results were discarded. Run, then paste the printed table into
   `docs/blackjack-arena/README.md` → "Benchmark" and commit the JSON:
   ```
   npm run bj:bench -- --games 100 --start 700000 --shards 4 --chunk 25 --out sim-results/blackjack/smoke-100.json
   npm run bj:bench -- --games 1000 --start 710000 --shards 6 --chunk 25 --out sim-results/blackjack/final-1000.json
   ```
   (≈ 30 min with 6 processes; 8 processes crashed on this PC; a run resumes from finished chunk files.)
2. **Full test suite** – `npx vitest run` was started but never finished in the session (the heavy four-column suites
   take a long time and were competing with the benchmark). Verified so far: `npm run bj:test` (37 pass),
   `npx tsc --noEmit -p .` clean, `npx vite build` OK, the existing Triumph game renders and plays. Run the full suite
   once with nothing else running; the only timing-sensitive files are the four-column latency benchmarks.
3. **Rules to confirm from a few more recorded matches** (each is one edit in `src/blackjack/rules.ts`): natural
   payout, dealer check for blackjack, which two-card hands may double, resplit, splitting unlike tens, the cut-card
   rule (when "last hand" appears), the clock length, what happens to a hand in progress when the clock ends.
4. **Optional:** match-aware betting once (3) is known – hook described in the docs; faster exact splits on a full
   deck (flat typed-array transposition table).

Open items: natural payout, dealer check (peek), double rule, resplit, ten splits, cut-card rule, clock length and
incomplete-hand settlement are unconfirmed (editable under Rules; the engine flags where they change a
recommendation). Exact joint split enumeration on a nearly full deck exceeds the interactive budget and is replaced by
a labelled independent-hands approximation. Match-aware betting (lookahead over the rest of the match) is not enabled
until the cut / clock rules are known.

---

# HANDOFF – game history survives every launch (2026-10-08)

**Bug fixed:** "every time I launch the app, my previous game history disappears". **Cause (evidenced):** history
lived only in the browser storage of one origin. The Claude desktop app's built-in browser pane, where the app was
usually opened at `localhost:5173`, keeps localhost storage in memory only, so it was gone whenever the Claude app
restarted. Other launches on another port (Vite silently moved to 5174+ when 5173 was busy), host or browser also
started empty. **Fix:** a durable disk copy kept by the app's own local server in
`~/Library/Application Support/21-strategy/history/` (Windows `%APPDATA%\21-strategy\history`), restored into the browser
before the app starts; fixed-address launcher `npm run app`; import / restore; visible save status; load failures never
read as an empty history. **13 games recovered** (exports from 25 Sep and 5 Oct + today's 7). Engines and scoring
unchanged (A default, B selectable, C experimental). Full write-up, evidence and verification:
`docs/history-persistence/README.md` (30/30 real-browser restart checks, `docs/history-persistence/e2e-*.json`).

```
npm run app                                                   # THE way to launch: http://localhost:5173, history on disk
npx vitest run src/tests/historyPersistence.test.ts           # history regression tests (10)
npm install --no-save playwright && npx tsx scripts/historyE2E.ts   # real-browser restart / recovery checks (30)
```

---

# HANDOFF – 21 Blitz preset of Optimal 8 (phase 16, 2026-10-04)

Branch `claude/affectionate-lovelace-nph8by` (from `main` = 991da58, which ships Triumph `optimal-8`). Every phase
below is its own commit; the final commit of this work is the branch head.

## What changed (by layer)

**Rules** – `src/config/blitzRules.ts`: `BLITZ_RULES` (GameRules + `blitz` extension), `BLITZ_RULE_EVIDENCE` (21
records, TRANSCRIBED / INFERRED / PROVISIONAL, source tetherstudios.com/game-rules/21-blitz checked 2026-10-04; the
URL was not reachable from the build environment, so the transcription in the brief is the evidence), the 11-item
`BLITZ_CALIBRATION_CHECKLIST`, `blitzTimeAward`, `withBlitzRules`. `GameRules` gained the optional `blitz` key;
`GAME_RULES` does not carry it and its version `r130489e2` is pinned by tests.

**Engine generalisation** (Triumph bit-for-bit) – rank alphabet `RANKS` has 11 entries (`W` = wild black Jack);
every per-(code, rank) table uses a fixed stride `RANK_STRIDE = 11` and loops run to the rules' rank count
(`ColumnTable.nr` / `CompactRules.nr`). Out-of-alphabet rows are loud busts. `F_WILD` flag; the wild row is generated
by `resolveWildPlacement` (`engine/wildScoring.ts`) on every code incl. the empty column. `terminalAwards`
(`engine/compactGame.ts`) is the one definition of what the last card pays (Triumph: perfect iff clean; Blitz: no-bust
100 iff clean + perfect 1,000 iff the board is empty), used by `compactApply`, the exact solver and
`gameEngine.commit`. The solver's lane partitions never merge an empty lane with a loaded one when the perfect needs an
empty board. `evaluatePlacement` dispatches wilds in the game engine; `tally.wildClears`; `NO_BUST_BONUS` event.

**Planning with information** – `strategyEngineV2.search(..., known)` and `EndgameSolver.solve(..., known)`: the
root's own chance node branches deterministically on the observed next card; never cached under it; deeper nodes are
ordinary. `engine/blitzPlanning.ts`: `placementReversible`, `planUndoRecovery` (undo the previous card when every
placement of the current card busts, conditioned on it, net of the time cost), `decidePeek` (none / always /
selective VOI vs expected undo + re-place cost), `simulateBlitzGame` (whole games with peeks, recovery and the time
clock; the hidden suffix is read in exactly one place – on a peek – and nothing is hashed on it), per-card trace.
Live: `RecommendContext.knownNext` (session → Recommender → `recommendMoveV2`; a pre-search is ignored when the next
card is known), `planUndoRecoveryLive`.

**Evaluator** – `src/config/blitzEngine.ts`: `BLITZ_SIM/LIVE/WORKER_SEARCH` (Optimal 8 without the Triumph 9,000
target), `BLITZ_TIME_MODEL` (ASSUMED), `blitzEvaluator()`. `scripts/train.ts --rules blitz` trains under the Blitz
rules and records `rulesVersion` in the model; `blitz-lin-v1` was trained and measured (below) and **not promoted**;
the Triumph production model is the labelled fallback.

**App** – `src/config/presets.ts` (two presets; Triumph keeps its rules object, version, session key, recorded games),
`hooks/presetStore.ts` (persisted key `twentyone.preset.v1`), `hooks/gameStore.ts` (per-preset rules / recommender /
history / ponder; next-card mode, game Undo, undo recovery), `hooks/useKeyboard.ts` (`B` wild, `J` red Jack, `N` next
card, `Z` game Undo – Blitz only), ponder worker per preset, components (stats, card pad, controls, recommendation,
menu with preset switch + Blitz evidence, game-over sheet), replay schema **v2** (`environment.preset`, journal
`GAME_UNDO` / `OBSERVED_NEXT`, `decision.knownNext`, `summary.wildClears` / `noBustBonusAwarded`; v1 files read
unchanged; `EXPORT_SCHEMA_VERSION` 2). Results tracker and Coach stay Triumph-only and say so under Blitz.

**Benchmark** – `scripts/blitzBenchmark.ts` (arms `base` / `none` / `always` / `selective`, identical seeded Blitz
decks from the VALIDATION stream, paired differences with 95 % intervals, board / terminal / time split, latency,
`--replays` traces, `--model` override, `--out` JSON with per-game records).

## Commands

```
npm ci && npx tsc --noEmit -p . && npx vitest run                         # typecheck + full suite
npx vitest run src/tests/blitzRules.test.ts src/tests/blitzEngine.test.ts src/tests/blitzKnownNext.test.ts \
               src/tests/blitzPlanning.test.ts src/tests/blitzApp.test.ts  # the Blitz tests (46)
npx tsx scripts/blitzBenchmark.ts --arms base,none,always,selective --start 600000 --games 400 \
    --out sim-results/blitz/dev-400.json --replays sim-results/blitz/replays-dev          # dev run (reproduces the table below)
npx tsx scripts/blitzBenchmark.ts --arms base,none,always,selective --start 610000 --games 1000 \
    --out sim-results/blitz/final-1000.json --replays sim-results/blitz/replays-final      # final (held-out) run
npx tsx scripts/blitzBenchmark.ts --arms base --model blitz-lin-v1 --start 600000 --games 400 \
    --out sim-results/blitz/dev-400-blitz-lin-v1-base.json                                # evaluator comparison
npx tsx scripts/train.ts --name blitz-lin-v1 --rules blitz --games 3000 --rollouts 32 --validate 4000   # retrain
npx tsx scripts/pairedBenchmark.ts --engines optimal,optimal7,optimal6 --set validation --start 490000 --games 40 \
    --out <file>                                                                            # Triumph bit-for-bit check
npm run app                                                                                 # the app (menu → Game → 21 Blitz)
```

Seeds: Blitz decks are the VALIDATION seed stream (`training/seeds.ts`, deck i = `deriveSeed(2,000,001, i)`) shuffled
with the Blitz composition. Dev 600,000–600,399; final 610,000–610,999 (never tuned on).

## Results

All Blitz numbers are **conditional on** the ASSUMED time model (2.0 s/card, 0.5 s undo, 0.8 s re-place, 180 s at
10 pts/s) and the PROVISIONAL rule fields (wild on an empty column clears; a wild pays exactly 200; perfect = empty
board regardless of busts; time award scaled by deck progress on an early ending; no awards on a time-up ending). The
leaf evaluator is the Triumph model (fallback). "Displayed" = board points + time award.

**Dev run – 400 decks (600,000–600,399), `sim-results/blitz/dev-400.json`:**

| arm | displayed mean ± 95 % | median | board | time | no-bust | perfect | peeks/game (changed) | undos | paired vs base |
|---|---|---|---|---|---|---|---|---|---|
| base (no peek, no recovery) | 9,193 ± 153 | 9,410 | 8,436 | 757 | 48.0 % | 24.8 % | 0 | 0 | – |
| none (recovery only) | 9,199 ± 153 | 9,410 | 8,443 | 757 | 49.0 % | 24.3 % | 0 | 0.04 | +6 (95 % −11 … +24) |
| always | 9,235 ± 151 | 9,326 | 8,707 | 528 | 56.0 % | 26.3 % | 41.95 (17.65) | 17.66 | +42 (−109 … +193); board +271, time −229 |
| selective (VOI) | 9,377 ± 153 | 9,421 | 8,690 | 686 | 56.0 % | 28.2 % | 14.84 (5.46) | 5.47 | **+184 (+41 … +327)**; board +254, time −71 |

Busts/game 0.69 / 0.67 / 0.58 / 0.60, all forced (0 avoidable in every arm). Decision time (mean µs / p99 of the
per-game max): 16k / 170k · 16k / 171k · 26k / 238k · 43k / 815k – the selective arm's VOI evaluation is a research
budget, not a live one. Undo recovery: considered 0.6–0.7×/game (every forced bust with a reversible previous card),
taken 0.01–0.04×/game – most forced busts are a ten with no other home for the previous card.

**Evaluator comparison (base arm, same 400 decks):** `blitz-lin-v1` 9,083 ± 159 vs fallback 9,193 ± 153; paired
−110 ± 152, 158 wins / 185 losses → fallback kept.

**Final run – 1,000 held-out decks (610,000–610,999), touched once, `sim-results/blitz/final-1000.json`:**

| arm | displayed mean ± 95 % | median | board | time | no-bust | perfect | busts/game | peeks/game (changed) | paired vs base (95 %) |
|---|---|---|---|---|---|---|---|---|---|
| base | 9,237 ± 93 | 9,310 | 8,479 | 758 | 50.1 % | 22.0 % | 0.67 | 0 | – |
| none (recovery) | 9,229 ± 95 | 9,310 | 8,471 | 758 | 51.2 % | 21.9 % | 0.66 | 0 | −8 (−38 … +22); recovery taken 0.04×/game |
| always | 9,305 ± 90 | 9,341 | 8,777 | 528 | 60.7 % | 24.9 % | 0.51 | 42.3 (17.8) | +67 (−39 … +173); board +298, time −231 |
| selective (VOI) | **9,355 ± 94** | 9,419 | 8,665 | 689 | 60.4 % | 24.2 % | 0.52 | 14.9 (5.3) | **+117 (+8 … +227)**, 52.8 % wins / 46.9 % losses; board +186, time −69 |

Reading: under the assumed time model, looking at the next card is worth about +300 board points per game but
costs about 23 s of clock when done every time; peeking only when the value of information beats the expected
undo + re-place cost keeps most of the board gain for a third of the time cost and is the only arm that beats the
baseline at the 95 % level (+117, interval +8 … +227 – real but modest, and entirely conditional on 2.0 s per card /
1.3 s per undo + re-place). Undo recovery of forced busts hardly ever fires (most forced busts are a ten with no other
home for the previous card) and does not move the mean. 0 avoidable busts in every arm; 0 time-up endings.

**Live-path latency** (`npx tsx scripts/blitzLatency.ts --games 30`, 1,534 decisions, budget 28 ms, Node 22, this
container, no background pre-search): first recommendation of the process 26 ms; plain decisions mean 14.8 ms, p50
6.6, p90 48.8, p99 49.3, max 50.0; with an observed next card mean 11.6 ms, p50 1.1, p99 49.3 (the ceiling is the
budget × tactical factor). 15 % of decisions came from the exact endgame, 73 % from the search.

**Triumph regression:** `pairedBenchmark optimal,optimal7,optimal6 × 40 decks` before / after the generalisation:
IDENTICAL (3 engines, 3,360 / 3,600 record cells compared, timing excluded). Full suite green at every commit.

## Evidence gaps (what a few observed Blitz games would settle)

In order of impact on the engine: (1) wild on an empty column – clear for 200 and streak +1, or a dead card
(`blitz.wildClearsEmptyColumn`; `false` is refused by the compact engine, it would need a wild bit); (2) does a wild
that completes 21 / is the fifth card also pay 400 / 600 (`wildCountsTowardsTotal`); (3) perfect = empty board –
with or without busts (`perfectRequiresNoBusts`); (4) the time award on a third-bust ending (`time.earlyEndScaling`),
and whether the no-bust award / perfect are paid on a time-up ending; (5) undo availability after a clear / bust and
whether the undone card returns with the clock still running; (6) the real seconds per card / undo – the time model is
assumed; (7) the single Ace rule (the source lists Ace twice; normal Ace handling is used). The menu lists the same
items; `BLITZ_CALIBRATION_CHECKLIST` is the machine-readable version.

## Not done / next steps

- A Blitz value model that beats the fallback: targets from the search policy (the phase-5 `training-data/` pipeline)
  under `BLITZ_RULES`, Blitz-specific features (wild density, empty-lane count for the perfect) appended after index 113.
- Live peek advice in the app: the planner (`decidePeek`) exists and is benchmarked; the UI only consumes an observed
  next card – it does not yet *suggest* when to look (the selective VOI needs up to 11 conditional searches, ~40 ms
  mean / 0.8 s p99 at simulation budgets; a live version needs a smaller budget and a latency gate).
- Coach and Results tracker for Blitz games (they are Triumph-only and say so).
- Calibrate the rules with real traces (import observed games, resolve the checklist), then re-run the final benchmark.
