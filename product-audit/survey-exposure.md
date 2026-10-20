I made no edits, builds, tests or simulations. One note: a `product-audit/` directory appeared in the repo root at 2026-10-07 12:02 while I was working. I did not create it.

Labels: **[V]** = checked directly (file:line, commit, grep or byte count). **[I]** = my inference.

## 1. What the browser gets today (`dist/`)

**The build is stale [V].**
- Every `dist/` file has the timestamp 2026-09-28 10:37:41 -0400. `dist/` is in `.gitignore` (line 3) and has never been committed (`git ls-files dist` returns 0).
- The reflog shows HEAD sat at `33c3913` from 09-28 09:52:50 -0400 until 10-05. So the build came from `33c3913` (Phase 14, optimal-8). I can't tell whether uncommitted edits were included.
- It does not match `origin/main` = `991da58` either (10:51 -0400, 14 minutes later). The built ponder worker has `maxCards:10` but no `maxCards:12`. That matches 33c3913's `OPTIMAL_PONDER_SEARCH` (endgame undefined), not the phase-13 `OPTIMAL_WORKER_SEARCH` from `8917cd7`, which is in 991da58. The reranker from `46da9dc` (also in 991da58) is absent too.
- 17 commits since the build touch `src/`, `index.html`, `vite`, `public` or `package.json`. They include `811917a` (merge of phases 13–15), the Blitz work (`2f36ee6` through `c05f11a`), `0be8246` (maze engine selectable), `c7e2195` (maze-lin-v1c) and up to `03a9630`.

**Files [V]:** 4 under `dist/` (`index.html` 927 B, `sw.js` 1,279 B, `manifest.webmanifest` 399 B, `icon.svg` 560 B) and 4 under `dist/assets/`:

| Asset | Bytes (gzip -9) | Contents (grep-verified) |
|---|---|---|
| `index-BCSe-lhG.css` | 31,694 | styles only |
| `index-DD-_zJ5q.js` | 492,030 (155,851) | React app **plus the full engine** (details below) |
| `ponder.worker-DkNnZoat.js` | 62,983 (25,121) | Almost pure engine (details below) |
| `simulation.worker-D75cXenC.js` | 109,885 (41,718) | Simulator, V1/expectimax, endgame solver, `solveForesight`, Coach challenger configs (details below) |

What each JS asset contains:
- **`index-DD-_zJ5q.js`:**
  - The `streak-full-v2` model as plain text: all 618 weights (103 features × 6 phases), a 6,961-byte literal, with provenance (training set, `ee82208`, R² note) and validation numbers.
  - The perfect-run logistic model (`engine:'p4s'`, 5,446-byte literal).
  - `FEATURE_NAMES` (e.g. `busts0_x_n`, `holds1plus_x_n`, `streak_x_n`), so each weight can be mapped to a named feature.
  - The V1 heuristic weights (`confidenceScale`).
  - `EndgameSolver` and the search.
  - The search settings in readable form: `nodeBudget:8e3`, `maxExpanded:4e4`, `ponderExpanded:2e6`, `maxCards:10/12`, `bonus:1500`, `ttSizeLog2:17`, `rootPruneMargin:1200/300`, `tacticalBudgetFactor:1.75`, `timeBudgetMs:28`.
  - "Simulation Lab" (3 hits), "Developer / debug panel" (1), Coach.
  - No maze, Blitz or reranker code.
- **`ponder.worker-DkNnZoat.js`:** SearchV2, EndgameSolver, the same `streak-full-v2` literal, the perfect model and feature names.
- **`simulation.worker-D75cXenC.js`:** simulator, V1/expectimax, endgame solver, `solveForesight`, `streak-full-v2`, the perfect model, and Coach challenger configs (`maxCards:13`, `nodeBudget*2`).

- **Source maps [V]:** none. There are no `.map` files and no `sourceMappingURL`. `vite.config.ts` has no `build` key, so Vite's default `sourcemap:false` applies.
- **Minification [V]:** identifiers are shortened, but object keys, string literals, reason texts, error messages and model provenance survive.
- **Duplication [V]:** the engine core and production weights ship three times.
- **Offline cache [V]:** `sw.js` caches every same-origin asset (registered at `src/main.tsx:13-18`).
- **[I]** Once loaded, the engine keeps working offline indefinitely. Any client-side gating is cosmetic.

## 2. What the current source would put in the bundle (reasoning from the source; nothing built)

**Import graph [V]** (static walk; tree-shaking may shrink it):
- `src/main.tsx` pulls in 89 files, 1,037,850 B of source. That includes all of `engine/*` (simulator, clairvoyant, laneRules, rolloutTieBreak, reranker, mlp/valueNet code), `SimulationLab`, `DebugPanel`, `CoachView` and `workers/workerPool`.
- `ponder.worker.ts`: 34 files, 412,063 B.
- `simulation.worker.ts`: 44 files, 569,337 B.
- There are no dynamic `import()` calls, so there is no code splitting and nothing is lazy-loaded.
- Workers are created only at `src/hooks/ponderClient.ts:51` and `src/workers/workerPool.ts:20`.
- Uncommitted edits (ResultsTracker/realResults) add no engine imports.

**Value models bundled [V]:**
- `streak-full-v2`: imported at `config/optimalEngine.ts:24` (the comment at 21-23 says only one model is bundled) and again at `config/blitzEngine.ts:16`. Blitz uses it as a labelled fallback (46-52); `blitz-lin-v1` is not bundled.
- `maze-lin-v1c`: `config/mazeEngine.ts:14`. `presets.ts:63` evaluates it at module load.
- `reranker-v1`: `engine/strategyEngineV2.ts:31`, referenced inside SearchV2 methods (763, 1195). **[I]** It will be bundled even though production has it switched off.
- `perfectModel`: `engine/perfectModel.ts:13` and `replay/recorder.ts:22`.

**Per chunk [I, from the graph]:**
- Main: streak-full-v2, maze-lin-v1c, reranker-v1, perfectModel.
- Ponder worker: the same four. It now imports `PRESETS` (`ponder.worker.ts:15`) and so pulls in maze and Blitz.
- Simulation worker: streak-full-v2, reranker-v1, perfectModel (no maze).

**Is the whole registry bundled? [V] No.** `src/strategies/index.ts` / `generated/index.ts` (30 models; 311,636 B across the 33 generated files) is imported only by `scripts/*` and `maze/tests/maze.test.ts:153`. No non-test file under `src/` imports it.

**Older engine configs are bundled too [V]:**
- `config/challengers.ts` (`FROZEN_OPTIMAL7_SIM_SEARCH`, search2x, endgame13, perfectGuard) is imported by `CoachView.tsx:22` and by the simulation worker.
- **[I]** A "Last Gen" engine can't be held back from a client tier that already gets the current one.

**Debug and developer tooling [V]:**
- The Simulation Lab is gated only by the localStorage setting `debug` (`App.tsx:36-37`). That setting is a user-facing switch, "Developer / debug panel" (`MenuSheet.tsx:135`). There is no build-time gate; the only `import.meta.env` use is for the service worker.
- `DebugPanel.tsx:79-94` shows: engine label, depth, exact flag, nodes, cache hit rate, leaf evals, time, source, tactical, extensions, and the expected value of each alternative with term breakdowns (111-129). It also shows the exact-endgame plan (158-160) and can run 4,000-sample rollouts (`:40`).
- Simulation Lab: runs the production engine (`SimulationLab.tsx:52`, `:224` worker pool; `:324-331` full games on the main thread with `OPTIMAL_LIVE_SEARCH`) and benchmarks (`:350-354`).
- The engine label "Optimal · maze knowledge (experimental)" is switched on in `MenuSheet.tsx:123-125`.

**Decision traces in replay exports [V]:**
- Each `ReplayDecision` (`replay/schema.ts:90-131`) records: engine, engineLabel, action, recommended and applied move, actionSource, value, valueUnits, confidence, depth, retrievalMs, computeMs, computeWasBackground, searchSource (ponder/search/endgame/instant), exact, nodes, nodesMeaning, ttHitRate, leafEvals, extensions, tacticalBudget, timedOut, searchIncomplete, engineThrew, bustClass, knownNext, and `endgame{expectedRemaining, planRows}`.
- It also records `alternatives[]` (move, label, **value**, busts, clears, hold, points, streakBonus; `:74-83`), `reasons[]`, and `risk` (perfect probability, chain probabilities).
- `ReplayEnvironment` (`:151-165`, filled at `recorder.ts:42-58`) adds engineId, modelName, search config name, time budget, rulesVersion and the full rules JSON.
- Export is available to every user: one game at `App.tsx:28` and `HistoryView.tsx:158`; ZIP of all games at `HistoryView.tsx:170-171`.
- **[I]** Exported replays amount to labelled (state → value of every move) data that could be used to copy the engine.

## 3. Backend

**[V] There is none.**
- Dependencies are only `react` and `react-dom` (`package.json`).
- `node_modules` contains only build and test tools (vite, rolldown, esbuild, vitest, tsx, typescript, fake-indexeddb).
- Grepping every tracked file for express, createServer, fastify, koa, hono, `.listen(`, supabase, firebase, prisma, sqlite, pg, jsonwebtoken, bcrypt, passport and serverless finds nothing. The one hit is "striped" in `CHAT-README.md`.
- There is no `fetch`, XHR, WebSocket or beacon in `src/`.
- There are no deploy configs (Dockerfile, vercel, netlify or CI). `.claude/launch.json` only runs vite dev and preview.
- There is no auth, membership or entitlement code. Persistence is local only (localStorage plus IndexedDB in `replay/replayDb.ts`).
- `README.md:7` states: "No server, no API, no LLM, no network".
- The only non-browser program is `maze/rust/maze-core` (`maze-solve.rs`): an offline research tool that reads JSONL on stdin and writes JSONL to stdout (contract `maze-state/1`). It is not a network server.

## 4. What a server API would need

**Entry points [V]:**
- `createOptimalRecommender(deps)` (`engine/optimalRecommender.ts:93-128`) returns a `Recommender = (state: GameState, card: Rank, context?: {knownNext}) => Recommendation`.
  - It falls back to the V1 fast heuristic on any engine error.
  - It applies `enforceNoAvoidableBust` (57-73).
  - Inputs: `model`, `rules`, `search`, `timeBudgetMs`, `engineLabel`, `precomputed`.
- `recommendMove(state, card, opts)` (`engine/strategyEngine.ts:207`) dispatches engine `'v2'` to `recommendMoveV2(state, card, {model, rules, timeBudgetMs, search, engineLabel, precomputed, knownNext})` (`engine/strategyEngineV2Live.ts:221`).
- Lower level: `createSearchV2(loadValueModel(m), getCompactRules(rules), cfg)` (`strategyEngineV2.ts:1409`). Its methods are `rootMoveList` (1141), `search(s, r, moves, deadlineMs, nodeBudget, ceilingMs, known)` (942), `solveEndgame(s, r, moves, deadlineMs, maxExpanded, known)` (1275), `pickBest` (1180), `endgamePlan` (1303) and `ponderSlice` (1293).
- Background pre-search: `ponderSteps(searcher, state)` (`engine/ponderCore.ts:121-160`) yields one `PrecomputedSearch {moves, values, depth, nodes, timeMs, exact?}` per rank (type at `strategyEngineV2Live.ts:184-193`). Also `ponderEndgame(state, opts, sliceMs)` (`strategyEngineV2Live.ts:167`).
- Blitz undo recovery: `planUndoRecoveryLive(prevState, prevCard, prevMove, card, acceptValue, costPoints, opts)` (`strategyEngineV2Live.ts:136`).
- Engine identity = model + rules + SearchConfig. The three presets are in `config/presets.ts:65-124`:

| Preset | engineId | Model | Search |
|---|---|---|---|
| `triumph` | `optimal-8` | streak-full-v2 | `OPTIMAL_LIVE_SEARCH` / `OPTIMAL_WORKER_SEARCH` |
| `triumph-maze` | `optimal-8-maze:maze-lin-v1c` | maze-lin-v1c | same searches as `triumph` |
| `blitz` | `blitz-optimal-8-v1` | streak-full-v2 (fallback) | `BLITZ_*_SEARCH` |

**Output [V]:** `Recommendation` (`types/game.ts:218-249`): action, move, value, confidence, alternatives (with terms and chain info), reasons, outcome, depth, decisionMs, fellBack, `search` telemetry (`strategyEngineV2Live.ts:464-494`), the `endgame` plan, bustClass and knownNext.
- **[I]** About 2–6 KB as JSON. Triumph has at most about 20 moves.

**Size of a game state:**
- **[V]** The engine reads only: `columns`, `remainingDeck`, `holdsRemaining`, `bustsUsed`, `currentStreak`, `currentScore`, `gameOver`, `perfectRunStillPossible`, plus the card (and `knownNext` for Blitz). Sources: `compactGame.ts:124-145`, and grep of `strategyEngineV2Live.ts`.
- **[V]** The compact form `PonderState` (`ponderCore.ts:43-52`: cols[4], deck[11], n, holds, holdsUsed, busts, streak, score) is 119 B as JSON for a sample position. A minimal GameState subset plus card is 214 B.
- **[I]** A full `GameState` (`types/game.ts:113-130`) carries `actionHistory`, roughly 15–25 KB by game end. The engine doesn't need it.
- **[V]** `maze-state/1` (`maze/src/contract.ts`) leaves out the banked score. But production's endgame objective depends on it: the 9,000 target, `PRODUCTION_ENDGAME_TARGET` at `strategyEngineV2.ts:474`, used through `needFor(banked)` in the solver. So a server contract must include `score`.

**Stateless or not:**
- **[V]** Per-process caches:
  - `searchers` Map (`strategyEngineV2Live.ts:22-45`), keyed on model, rules and config.
  - The endgame solver is shared process-wide per (rules, bust penalty, safeOnly, target) (`endgameSolver.ts:949-980`). Its memo is 32 MiB: 2^20×3×8 + 2×2^20 + 2^18×3×8 B (lines 299-302 and 316-320). Entries persist across decisions and games, and a new epoch starts whenever the number of cards remaining goes up (829-836).
  - Transposition table: 2^17 entries × 28 B = 3,670,016 B per searcher. It is **cleared every decision** in production (`strategyEngineV2.ts:959`); `persistentTable` is only set in the research config at line 545.
  - The ponder worker keeps one searcher per preset (`ponder.worker.ts:25-37`). The main thread keeps a `PonderCache` (16 entries; `ponderClient.ts:58`, class at `ponderCore.ts:81-104`) and runs main-thread endgame slices (`gameStore.ts:120-123`: 8 ms slices, 2,500 ms cap; 277-300) plus `warmEngine` (537-547).
- **[V]** Values are exact, so the memo never changes a value. It only changes *whether* a solve finishes inside its budget. The live path is clock-bound: 28 ms, ×1.75 when tactical, with 0.6 of the budget for the endgame (`strategyEngineV2Live.ts:158, 248-262`). Measured live p99 is 29.6 ms (`optimalEngine.ts:99`).
- **[I]** A server would need either:
  - per-game session affinity (warm memo, plus server-side pre-search of the next card for every rank: up to 2.5M endgame states per position, `strategyEngineV2.ts:498-512`), or
  - deterministic node-budget configs (`OPTIMAL_SIM_SEARCH`, `:526`) computed fresh per request.
- **[I]** Network latency would replace the current "instant" pre-searched answers; recorded player pace is 1.3–2.5 s per card (`strategyEngineV2.ts:503`).
- **[I]** SearchV2 keeps mutable scratch state (`strategyEngineV2.ts:600-690`) and is not re-entrant: one search at a time per instance. Each worker thread needs its own instances and its own 32 MiB memo. Many users' games interleaved on one solver would keep starting new epochs.

**Client features that call the engine [V]:**
- Live recommendation: `gameStore.ts:187-202`, `:377`.
- Blitz undo recovery: `:592-603`.
- Ponder worker: `ponder.worker.ts:57-69`.
- Main-thread endgame pondering and warm-up.
- Explanations: the reasons shown in `Recommendation.tsx:238`.
- DebugPanel rollouts.
- Coach: engine replay of a deck, `runForesight` (perfect-foresight DP), `oracleCheck`, paired practice, challengers (`CoachView.tsx:237-243, 284, 309, 331`).
- Replay oracle: `ReplayView.tsx:136` → `oracleCheck` (`engine/replayOracle.ts:56`, exact endgame solver).
- Simulation Lab: sim, bench, autoplay.
- Simulation-worker job types (`workers/protocol.ts:34-52`; `simulation.worker.ts:35-79`): `sim`, `rollout`, `bench`, `deck-replay`, `foresight`, `practice`.
- Replay recorder: perfect probability (`recorder.ts:60-70`).