## Backend privacy and access control

**Scope.** This section covers brief §11. It summarizes [PA] and adds new checks on a fresh build. For full detail
see [PA] (`../PRIVACY_AND_API.md`) and [SE] (`../survey-exposure.md`).

**Engines.** Last Gen = `optimal-6@6c036de`, Latest = `optimal-8@a15df05` (`optimal`), Experimental =
`optimal-8-maze-v1c@a15df05` (`optimal@m=maze-lin-v1c`), Undo engine = `blitz-optimal-8-v1@a15df05` (`blitz`).
Modes: `bust` = "52 Card Bust" (repo Triumph 21, `r130489e2`); `undo` = "52 Card Undo" (repo 21 Blitz, `r56d027b6`).
The mode mapping is **INFERRED; the owner must confirm it** ([M] `modes.*.mappingStatus`).

**Source key** (all paths under `product-audit/`):
[PA] = `PRIVACY_AND_API.md`; [SE] = `survey-exposure.md`; [BC] = the fresh build in `build-check/dist/`, made
2026-10-07 at 14:41 (file times) with `npx vite build --outDir product-audit/build-check/dist --emptyOutDir`
(COMMANDS.md §13) from HEAD `5376bd5` plus the pre-existing uncommitted edits listed in `ENVIRONMENT.txt`. The commit
is inferred from file times: no file records it, and `5376bd5` (committed 13:44) was HEAD then. It differs from
`a15df05` only in `maze/` files, so the app source is identical (`git diff a15df05 5376bd5 -- src` is empty; [M]
`frozenAt.finalRuns`). [API] = `server/api.ts`; [G] = `server/lib/game.ts`;
[SRV] = `server/README.md`; [FB] = `server/results/lt-expfallback-burst-w2.json`; [PX] =
`server/results/profile-bust-experimental.json`; [LT] = the 10 load-test files `server/results/lt-*.json` (the
`validation-*` files are tool checks, not measurements); [S] = `BENCHMARK_SUMMARY.json`; [M] = `ENGINE_MANIFEST.json`;
[R1] = `report/01-bust-results.md`; [R2] = `report/02-undo-results.md`; [R5] = `report/05-server-concurrency.md`.
**[V]** = checked by me in a file, the build or a recorded run. **[I]** = inference. "Auditor arithmetic" = a number I
computed from the cited files.

### In brief

- **There is no backend [V].** The app runs every engine in the visitor's browser. No membership or tier control
  exists, so none could be tested.
- **Any build of the current source ships the proprietary engines [V, fresh build].** If such a build is deployed,
  every visitor downloads them. Where the app is deployed, and from which build, was not checked: [SE] §3 found no
  deploy configuration. The older local `dist/` (built from `33c3913`) already contains Latest's model and an older
  version of its search, but no Experimental model ([SE] §1).
  - In the fresh build, the main bundle and the background ("ponder") Web Worker each contain the complete weight
    arrays of **both** the Latest model and the Experimental model. Each array has 618 weights, and every value
    matches the source exactly.
  - The search, the exact endgame solver, the search settings and the Undo engine are also included. The main bundle
    also contains the developer tooling.
- **Paid tiers cannot be enforced in this design.** Hiding a menu item does not help. Minification, obfuscation,
  WebAssembly, hidden URLs and disabled right-click do not protect code that the browser must download in order to
  run it.
- **What must move to the server:** all engines and models, the pre-solve between cards, the Coach and replay-oracle
  engine features, the developer tooling, and every engine value in replay exports.
- **Recommended API:** the server keeps the game state. The client sends only the card it sees. The server returns
  the move and one short sentence. The audit built a **prototype** of this API (`server/api.ts`). It has **no
  authentication**. Its tier check reads an `X-Tier` header that the client itself sends, so it demonstrates the
  tier rules, not access control.
- **All seven backend checks the brief lists are NOT TESTABLE, because no backend exists.** Section 4 lists what the
  prototype shows for each check and what the real implementation must do.
- **Experimental fallback.** The benchmark measured Experimental **alone**: 1,000 games, 0 crashes, 0 timeouts,
  0 invalid actions. A separate load-test arm, "Experimental with Latest fallback" (2,000 ms deadline), measured
  latency and fallback counts only, not score.
  - The deadline fired on 1.3 % to 1.9 % of answered decisions. Latest's answer was recorded for 1.1 % to 1.9 % (at
    10 users, 6 fallbacks fired and 5 answers were recorded). Every fallback was caused by the deadline and none by an
    error.
  - The fallback answers took 4.2 s to 12.7 s: the 2 s deadline, plus queue waits, plus Latest's own compute. How
    long Experimental alone would have taken on those decisions was not recorded. At 1 user it was probably about
    2.2 s, so that answer came about 2 s later than without the fallback [I] (§5).
  - The arm saturated at 10 users. No Experimental-only arm without fallback was run for comparison.
  - **Recommendation: fall back only on errors, and log and label every fallback. Do not use a deadline fallback.**

---

### 1. What a visitor's browser receives today

**No backend [V].**
- `package.json` has two runtime dependencies: `react` and `react-dom`.
- `src/` contains no `fetch`, XHR, WebSocket, beacon or EventSource call.
- `README.md:7` says "No server, no API, no LLM, no network".
- There is no auth, membership or entitlement code, and no deploy configuration ([SE] §3).

**Fresh-build check [V].** The existing local `dist/` is stale: it was built 2026-09-28 from `33c3913` ([SE] §1).
I therefore inspected the 2026-10-07 build [BC]. Method:
- For model weights, I parsed each `weights:[…]` array in the bundle and compared it number by number with the
  model source file in `src/strategies/generated/`.
- For everything else, I counted literal strings with `grep -oF`.

| What is in the file | main `index-T8SaSTf5.js` | `ponder.worker-LB2Taq8L.js` | `simulation.worker-DC3mlVYL.js` |
|---|---|---|---|
| Size, bytes (gzip -9) | 554,107 (177,075) | 99,450 (39,677) | 136,046 (51,124) |
| **Latest model `streak-full-v2`**: full array, 618 / 618 weights equal to source. Last Gen and the Undo engine use the same model | **yes** | **yes** | **yes** |
| **Experimental model `maze-lin-v1c`**: full array, 618 / 618 weights equal to source | **yes** | **yes** | no |
| Names of the features each weight belongs to (e.g. `busts0_x_n`, `holds1plus_x_n`) | yes | yes | yes |
| Model provenance text (training commit `ee82208`, the R² note) | yes | yes | yes |
| Re-ranker model `reranker-v1` (switched off in production): a 40-number weight array plus its provenance | yes | yes | yes |
| Perfect-run model (`engine:'p4s'`) | yes | yes | yes |
| Search and exact endgame solver (`EndgameSolver`, `ponderExpanded`, `maxExpanded`) | yes | yes | yes |
| Search settings in readable form: `nodeBudget:8e3`, `maxExpanded:4e4`, `ponderExpanded:2e6`, `maxCards:12`, `bonus:1500`, `score:9e3` | yes | yes | yes |
| Live time budget `timeBudgetMs:28` | yes | yes | no |
| Engine ids `optimal-8`, `optimal-8-maze`, `blitz-optimal-8-v1` (the Undo engine) | yes | yes | no |
| Coach challenger configs, including `optimal6` and `optimal7` ¹ | yes | no | yes |
| Developer tooling strings "Simulation Lab" and "Developer / debug panel" | yes | no | no |
| A developer's local Windows file paths inside provenance strings (`C:\\Users…`) | 9 | 9 | 9 |
| Source maps (`.map` files or `sourceMappingURL`) | none | none | none |

¹ The challenger `optimal6` is built exactly the way the audit's HEAD copy of Last Gen is built. Compare
`src/config/challengers.ts:64-67` with `scripts/engines.ts:477-481`. In the 1,000-deck parity check, that HEAD copy
matched the historical Last Gen on 999 of 1,000 decks ([M] Last Gen `headEquivalent`). The app no longer offers
`optimal6` as a choice (it is in `LEGACY_CHALLENGERS`), but the code ships. **[V] by reading the code. I did not run
it in the browser.**

**Notes on the table.**
- *Lookup tables.* None exist as shipped files ([M] `engines[].lookupTables` = "none"). The rules table is computed
  when the engine starts.
- *Network calls.* The only `fetch(` in the JS assets is Vite's module-preload helper, which I checked in context.
  The service worker `sw.js` keeps a copy of every same-origin file it serves (stale-while-revalidate), so a copy of
  the engine stays in the browser cache [V, read `sw.js`]. Once loaded, the engine keeps working offline [I].

**Web Workers expose code [V].** The two workers are separate JavaScript files (table above). The browser downloads
them like any other file. Anyone can open them in the developer tools or save them. Running engine code in a worker
keeps the page responsive. It hides nothing.

**Developer tooling ships in the main bundle [V].**
- The Simulation Lab and the debug panel are behind one user-facing switch, "Developer / debug panel"
  (`src/components/MenuSheet.tsx:135`). The setting is stored in the browser's localStorage ([SE] §2). The Simulation
  Lab opens only when it is on (`App.tsx:37`).
- The debug panel shows the value of every alternative move and the exact-endgame plan. It can also run 4,000-sample
  rollouts (`DebugPanel.tsx:40`) ([SE] §2).
- The Experimental engine is a toggle anyone can switch on: "Maze knowledge engine (experimental)"
  (`MenuSheet.tsx:121-126`).

**Replay exports carry engine values [V].**
- Every exported decision records the engine id and model name, the chosen move with its value and confidence, every
  alternative with its value, the search telemetry and the endgame plan (`src/replay/schema.ts:74-131, 151-165`).
- Every user can export one game or a ZIP of all games (`HistoryView.tsx`).
- A few hundred exported games would form a labelled dataset (position → value of every move) from which the engine
  could be copied [I] ([PA] §1).

**Obfuscation and similar measures do not protect the engine [I, general reasoning; nothing to test].**
- To run the engine, the browser must receive it in runnable form. This build already renames identifiers, yet the
  weights, the settings and the feature names are plain text (table above).
- *Obfuscation* makes code harder to read. It does not stop anyone from copying the file and running it.
- *WebAssembly* is also downloaded and can be run unchanged. The weights inside it are still data.
- *Hidden URLs* still show up in the browser's network log and are kept by the service worker's cache.
- *Disabled right-click* does not affect the developer tools or "save page".
- No protection claim of this kind should be made to customers.

**Live-play note [V].** In the browser, the engine runs on a 28 ms clock budget (×1.75 on tactical positions), plus
background pre-search ([SE] §4). Its moves therefore depend on how fast the device is. The repo's repeat probe found
that the move changed on re-search in 1 of 320 calls for `streak-full-v2` (Latest's model) and 0 of 320 for
`maze-lin-v1c` (Experimental). Under node budgets it changed 0 times
(`maze/results/desktop/undo-probe-Alexis-MacBook-Air_local.txt`, lines 3-8). The benchmark measured the deterministic
node-budget configuration, not this clock-budgeted browser path.

**Consequence.** In the current architecture, any engine in the bundle is free to anyone who loads the app. Last
Gen, Latest and Experimental cannot be sold as separate tiers until the engines leave the browser.

---

### 2. What must move to the server

| Must move to the server | Why |
|---|---|
| Search, exact endgame solver, value models `streak-full-v2` and `maze-lin-v1c`, the Undo engine (including its recovery planner), and all search configurations | These are the product. Anything in the bundle is free to copy. |
| Unused models and configs that ship today: `reranker-v1` (switched off) and the legacy Coach challengers `optimal6` (the Last-Gen equivalent) and `p4open`. The app no longer offers these challengers; the code keeps them for labelling saved practice results (`src/config/challengers.ts:83-86`). Whether any feature still runs them was not checked. | They expose engine variants and their weights. Remove them from the client build. If saved results need them, run them on the server. |
| Used by features that must move to the server: the perfect-run model (live engine, `src/engine/strategyEngineV2Live.ts:14, 402`; replay recorder, `src/replay/recorder.ts:21-22, 67`) and the active Coach challengers `optimal7`, `search2x`, `endgame13`, `perfectGuard` (`CHALLENGERS`, `src/config/challengers.ts:30`) | They are engine inputs or engine variants. They move with the engine. |
| Pre-solve between cards ("ponder") | It needs the engine. On a server it runs per session (§3). |
| Coach engine features (deck replay, foresight DP, oracle check, challengers), the replay oracle | Each one runs the engine ([SE] §4). |
| Simulation Lab and debug panel | Development tooling. Remove it from the production build with a build-time flag. Hiding it is not enough. |
| Engine values in replay exports (values, alternatives, confidence, telemetry, endgame plan) | They are training labels. Exports should carry only the game record: cards, moves, score. |
| Provenance strings with local file paths | They serve no purpose in the product and disclose details of the developer's machine. |
| Tier, membership, quota and fallback decisions | Only the server can enforce them. |

**The client keeps:** the board, card input, the results tracker, game history without engine values, and the
display of the server's answer. The server returns a display-ready `state` (column totals, score, lives, streak,
cards left), so the client needs no engine code [V, `summary()` in [G]].

**Release gate.** Add an automated check that parses the built bundle and fails if any model weight array or engine
symbol is found. The table in §1 shows the kind of check needed.

---

### 3. Recommended API: what the audit prototype shows

> **AUDIT PROTOTYPE, NOT A PRODUCT BACKEND.** `server/api.ts` was built to measure latency and session isolation.
> It has **no authentication and no accounts**. It listens only on `127.0.0.1`. It was never deployed. Its tier
> check trusts a client-supplied header.

**Endpoints** [V, read [API]]

| Endpoint | Request | Success | Refusals |
|---|---|---|---|
| `POST /session` | `{mode, engine}` plus header `X-Tier` | 201 `{sessionId, mode, engine, tier, state}` | **403** if the tier header is missing or unknown, or the tier may not use that engine; 400 for an unknown engine or a mode that does not match the engine |
| `POST /session/:id/card` | `{card}` (A, 2-9, T/10/J/Q/K; W = wild in Undo mode) | 200 `{move:{column, holdColumn}, recovery, explanation, state, timing}` | 400 bad card; 409 game over; 409 that card is not left in the deck; 409 another request for this session is still running; 413 body larger than 64 KiB; 403 tier; 404 unknown session |
| `POST /session/:id/undo` | none | 200 `{ok, cardInHand, state}` | **409** `{ok:false, reason}` (see Undo below); 400 in bust mode |
| `GET /session/:id` | none | full history and internal game state | Audit-only. It exists for the load test's isolation check. |
| `GET /health`, `GET /metrics` | none | status; counters, latency and memory | No access control |

**Tier rules in the prototype** [V, `TIER_ENGINES` in [API]]
- `lastgen` → `optimal6` (the HEAD copy of Last Gen; bust only, because Last Gen does not support Undo mode
  [M] `unsupported[0]`).
- `latest` → `optimal` and `blitz`.
- `experimental` → `optimal`, `optimal@m=maze-lin-v1c`, `blitz` and `experimental-with-fallback`.
- Any other combination gets **403**. The tier is checked when a session is created **and** on every later request
  to that session (`sessionFor` → `requireTier`). [V code; only session creation was probed, see §4.]

**The answer is the move plus one sentence** [V, `explain()` in [G]].
- The sentence is built only from the outcome of the chosen move, never from the values of other moves. The code
  comment says so, and the function reads no search values.
- Templates: "Play the {card} on column {c} (now {total})." / "Column {c} makes {hand} (+{points}), streak {n}." /
  "Play the {card} on column {c}: it busts, {n} lives left."
- **In Undo mode the answer can be a two-step instruction.** The prototype applies the forced-bust recovery itself and
  prefixes the sentence with "Undo the previous {card} and put it on column {c} instead…, then" ([G] `explain()`,
  lines 388-390). The app only *offers* this recovery for the player to accept ([SRV] "Differences", item 3). The
  owner must choose which behaviour the product uses (§6).
- For a production API:
  - Drop the prototype's `timing` block (queue, compute, CPU and ponder milliseconds; worker index; cold-engine
    flag). It is measurement instrumentation.
  - Keep the label of the engine that answered, and add `engineId@revision` and `rulesVersion`.
  - Never return alternatives, values, confidence, search telemetry or the endgame plan.

**Server-side sessions** [V, [G]]
- The server holds the board, the **counts** of each rank left in the deck (not the deck order), holds, busts,
  streak, score and a one-step Undo snapshot.
- The client reports the card it sees. The server checks that the card is still in the deck (409 otherwise).
- In Undo mode the server is never told the next card: arms that peek are refused in code (`decideBlitz`).
- Limit [I]: this keeps each request consistent with one real game. A client can still open many sessions and feed
  chosen card sequences to explore positions. Only per-account quotas and rate limits bound that.
- **Undo allows probing one position [I, code reading; not exercised].** `gameUndo` puts the card back into the deck
  counts, and the next `/card` accepts any rank still in the deck ([SRV] "Differences", item 2). So in Undo mode a
  client can press Undo and send a different card at the same position, again and again, and collect the engine's
  move for every rank.
- **No input correction.** The app allows unlimited "FIX INPUT" corrections back to an empty game, and the engine
  uses a typed next card (key N) ([R2] §6). The prototype has no correction path. How a customer fixes a typing
  mistake on the server is an owner decision (§6). Unlimited corrections would be another probing route.

**Search effort is bounded on the server** [V, `server/lib/engines.ts`: `spec.search ?? DEFAULT_SIM_SEARCH` for the
bust engines, `BLITZ_SIM_SEARCH` for the Undo engine; budget values as in [M] `search`]
- The prototype uses the benchmark's deterministic node budgets: 8,000 search nodes, 40,000 endgame states per
  decision, and a 2,000,000-state pre-solve.
- The pre-solve applies to the bust engines only. The Undo engine never pre-solves ([SRV] §1).
- Budgets are per search. An Undo-mode request that considers a recovery can run several bounded searches
  (`decideBlitz` in [G]: `rootValuesForSimulation`, `planUndoRecovery`, then the decision search). So the effort per
  request is bounded, but it is not one fixed amount.
- No request field can change the budgets.
- On one M1 thread, the slowest Experimental decision took 4,491 ms ([PX] `decisions.all.wallMs.max`) and the
  slowest Undo-engine decision 121 ms (`server/results/profile-undo-latest.json`, same key). The machine was only
  approximately idle: at the start of the Experimental profile the 1-minute load average was 2.7, the 5- and
  15-minute averages of 15.2 and 19.2 show that heavy work had just run, and free memory was 0.12 GB ([PX]
  `machine.atStart`; [R5] §1.4).
- In the 1,000-game benchmark, run under benchmark load (7 games at once), Experimental's slowest decision took
  8,464 ms ([S] `modes.bust.engines.experimental.maxSingleDecisionMs`).
- There is **no** per-request wall-clock limit, except the deadline in the fallback arm (§5).

**Undo semantics in the prototype** [V code; the second-Undo case was **not exercised** in any recorded run]
- Undo rewinds the latest placement only. The undone card goes back to the hand (`cardInHand`). Score, streak,
  busts and deck counts are restored ([G] `gameUndo`).
- **A second Undo in a row is refused with 409:** "refused: the game undoes one step only (the latest action was an
  undo)" ([G] line 306).
- Undo is also refused with 409 when there is nothing to undo, or when the latest placement cleared a column,
  busted or was the game-ending last card ([G] `gameUndo`; `placementReversible` in `src/engine/blitzPlanning.ts`).
- **Edge case found by code reading, never run:** `gameUndo` does not check whether the game is over. If a plain
  placement ends the game through the assumed time limit (`timeUp`, [G] lines 278-281), the Undo snapshot stays valid,
  so an Undo would be accepted on a finished game ([G] lines 303-322). The state sent to the client says
  `undoAvailable: false` ([G] line 368), but `/undo` does not check it. Fix this in production.
- **This differs from the app.** The app's `session.ts` allows a second Undo in a row (stress case UNDO-3, [R2] §6).
  The transcribed rule ("Undo is unlimited but reverses only the latest action") does not settle it. **The owner
  must confirm the real rule** before the API copies either behaviour.
- **Not enforced:** after an Undo, the next card sent does not have to be the card returned to the hand ([SRV]
  "Differences", item 2). This is what allows the per-rank probing described under "Server-side sessions".
- **Recovery:** the prototype applies the forced-bust recovery immediately; the app only offers it ([SRV]
  "Differences", item 3). The owner must decide which one the product does (§6).
- **What was tested:** the load tests pressed Undo once at placements 6, 18 and 30, never twice in a row. At each
  25-user level, 18 or 19 presses gave 13 or 14 accepted and 5 refused with 409 ([LT] `levels[].undo`). The files do not record
  why those 5 were refused. No result file contains the second-Undo refusal message.

**Other gaps in the prototype** [V code]
- No authentication or accounts.
- A session is not bound to any user. Anyone who has a session id and sends an allowed `X-Tier` value can play it or
  read its full history through `GET /session/:id`.
- `/metrics` is open to anyone.
- No rate limits or quotas.
- Sessions never expire. They stay in memory until the process ends.

---

### 4. Backend checks required by the brief

**Status of every row: NOT TESTABLE – no backend exists.** The middle column says what the audit prototype shows. It
is not evidence that a product backend meets the check. The one check that *could* be tested, "no engine code or
weights in browser assets", **fails today** (§1).

| Check (brief §11) | Status | What the audit prototype shows | Implementation checklist item |
|---|---|---|---|
| Authentication and active membership on every engine request | **NOT TESTABLE – no backend exists** | Nothing. The `X-Tier` header is **not authentication**: the client sets it. | Use an identity provider; store no passwords in this app. Verify the session token on **every** request, including `/card` and `/undo`. Check membership status on each request, cached for minutes, not days. |
| Server-side engine-tier authorization | **NOT TESTABLE – no backend exists** | The tier-to-engine table is enforced on the server [V code]: at session creation, and through `sessionFor` → `requireTier` on every later request (403). **99 of 99** tier probes returned 403, but they were the same 3 session-creation cases (`POST /session`) repeated in each of the 33 levels of the 10 [LT] files (`levels[].tierProbes`; `loadtest.ts` lines 358-363; auditor sum): lastgen→`optimal`, latest→`optimal@m=maze-lin-v1c` and an empty tier→`blitz`. The re-check on later requests (`/card`, `/undo`, `GET`) is verified by code reading only and was never exercised. No probe asked for `experimental-with-fallback` from a lower tier. The tier itself still comes from the request. | Read the tier from the account's entitlement record on the server, never from the request. Keep an explicit allowlist like `TIER_ENGINES`. Log every 403. |
| Experimental cannot be selected by editing a request | **NOT TESTABLE – no backend exists** | **The prototype does not meet this, by design.** Sending `X-Tier: experimental` gives access to Experimental [V code]. The probes show only that a request labelled with another tier is refused. | Covered by the item above. Test: an account on the Latest tier asks for `optimal@m=maze-lin-v1c` and `experimental-with-fallback` and gets 403. An account downgraded mid-game gets 403 on its next request. |
| No access to another account's history | **NOT TESTABLE – no backend exists** | Nothing; there are no accounts. Anyone with a session id can read that session's history. The load tests checked something different: *state isolation*. 0 of 271 non-abandoned sessions had game state mixed with another session. The 96 sessions abandoned on client timeouts were excluded from that count. 75 of them show the expected timeout artefact: the server history has one more event than the client's answered requests, so the final state differs [I: the server applied the card the client had given up on]. The other 21 show no problem (`levels[].isolation.contamination`; `loadtest.ts` lines 414-415, 473; auditor sums). | Store an account id on every session and game record. Check ownership on every read and write. Answer 404 for other accounts' ids. Offer no endpoint that lists across accounts. Test with two accounts. Remove `GET /session/:id` in its prototype form. |
| Input size, search effort and request rate are bounded | **NOT TESTABLE – no backend exists** | **Partly, in code only; never tested with hostile input:** body capped at 64 KiB (413); card checked against the deck (409); one request per session at a time (409); search budgets fixed on the server. **Missing:** rate limits, per-account quotas, a cap on sessions, session expiry, a per-request time limit. | Quotas per tier: games per day, 1 concurrent game, a cap on decisions per minute. A queue-length cap that answers 503 "busy, retry". Session expiry. A body cap. Bound the Undo recovery planner: the app's live planner has no node or time limit ([R2] §6); the prototype uses the benchmark's node budgets. Anti-probing: after an Undo, accept only the card returned to the hand; make input corrections limited and logged (§3, §6). |
| Expired or suspended users cannot continue through direct API requests | **NOT TESTABLE – no backend exists** | Nothing. | Check entitlement on every request, not only at login. Billing webhooks revoke access. Use short-lived tokens. Test: suspend an account mid-game; the next `/card` must get 403. |
| Experimental fallback to Latest is logged and labelled | **NOT TESTABLE – no backend exists** | `experimental-with-fallback` labels each answer (`timing.answeredBy`, `timing.fallback` = `error` / `timeout` / none). It records the answering engine in the session history and counts fallbacks in `/metrics`, but only in memory. Exercised in [FB]: 11 fallbacks counted, all `timeout`; 10 Latest answers recorded (§5). | Fall back on errors only (§5). Keep a persistent log of each fallback with time, account, session, `engineId@revision` and reason. Tell the customer which engine answered. Alert on any fallback. |

**Also required, though not in the brief's list of seven** ([PA] §4 items 5 and 9). On a backend, game histories
become account data. The checklist must also cover:
- data minimisation (account, entitlements, game records only);
- a stated retention period, and deletion on request (the deletion item is my addition);
- no third-party analytics in the play path;
- detection of automated play.

---

### 5. Experimental fallback

**The benchmark measured Experimental alone [V].**
- 1,000 bust games: 0 exceptions, 0 timeouts, 0 invalid actions ([S] `modes.bust.engines.experimental.failures`).
- The benchmark path had no fallback to Latest ([M] Experimental `fallback`; [R1] "Experimental was benchmarked
  alone").
- The headline Experimental score in [R1] is therefore the engine's own result.
- That report's "search fallbacks" counter is a different, internal event (a search that could not finish one ply).
  It is 0 for all bust engines ([S] `searchFallbacksTotal`).
- [R1] says no "Experimental with Latest fallback" result exists or is needed. That statement refers to the
  benchmark path. The separate API arm below is not a benchmark: it measured latency and fallback counts only, with no
  score.

**Separate arm: "Experimental with Latest fallback" ([FB])** [V]
- **Setup:** load test `lt-expfallback-burst-w2`. Every user plays bust with `experimental-with-fallback`, in burst
  cadence (no think time), on 2 workers, with `--fallback-ms 2000`.
- **Deadline rule (basis `compute`):** if Experimental has not answered 2,000 ms after a worker *started* it, a
  Latest job is queued for the next free worker. It goes to the back of the one shared first-in-first-out queue, behind
  every job already waiting (`decideFor` → `submit()` → `queue.push`; `pump()` takes the first queued job; [API]). The
  late Experimental answer is thrown away, but its search keeps its worker busy until it finishes.
- **Load:** 1, 5 and 10 users, 1 game each, on the bust smoke decks. The client gives up after 10 s.
- **Machine:** the same 8-core M1 laptop also ran the load generator and the reference replays. Free memory at the
  start was 0.468 GB ([FB] `machine.atStart`).

| Users | Decisions the server answered (`card:200`) | Fallbacks fired: deadline / error | Deadline fired, share of answered decisions | Latest answers recorded, share | Latest's answers: total latency min – p50 – max | Experimental's answers: p50, max | Client timeouts; stop rule |
|---:|---:|---|---:|---:|---|---|---|
| 1 | 52 | 1 / 0 | 1 / 52 = 1.9 % | 1 / 52 = 1.9 % | 4,209 ms (2,206 ms of it Latest's own compute) | 3.9 ms, 662 ms | 0; not saturated |
| 5 | 260 | 4 / 0 | 4 / 260 = 1.5 % | 4 / 260 = 1.5 % | 4,539 – 4,625 – 6,528 ms | 17.1 ms, 2,380 ms | 0; not saturated |
| 10 | 459 | 6 / 0 | 6 / 459 = 1.3 % | 5 / 459 = 1.1 % | 9,387 – 10,385 – 12,663 ms | 38.4 ms, 7,363 ms ² | 5 games abandoned; error rate 1.06 % > 1 % → **SATURATED**; 25 users not run |

Sources: `levels[].serverMetrics.counters` (`fallbackTimeout`, `fallbackError`, `requests`) and
`levels[].serverMetrics.latency.cardByAnsweredEngine` (`optimal` = Latest; its `n` is the number of answers
recorded). Shares are auditor arithmetic.
- **The sixth fallback at 10 users.** 6 fallbacks fired, but only 5 Latest answers were recorded when the metrics
  were read. At that moment the queue was empty, one job was still in flight and worker 0 was busy
  (`serverMetrics.queue` = 0, `inFlight` = 1, `workers[0].busy` = true). All 6 late Experimental searches had already
  finished (`fallbackLateDiscarded` = 6). So the job still in flight was probably the sixth Latest fallback [I].
- **Answers after the client gave up.** 4 of the 5 recorded Latest answers at 10 users arrived after the client's
  10 s timeout. Auditor arithmetic: the server sent 459 `card:200` answers, but the client recorded 455 decisions
  (`levels[2].decisions`). The client's slowest recorded answer, 9,387.4 ms (`cardLatency.latencyMs.max`), matches the
  fastest Latest answer, 9,387.0 ms server-side (`totalMs.min`). With the sixth fallback still in flight, this
  accounts for all 5 client timeouts [I]. Four of the 5 abandoned sessions show the late card applied on the server
  ("history has 40 events, the user made 39 answered requests", `isolation.contamination.problems`).
- Every timed-out Experimental search finished later and was discarded: `fallbackLateDiscarded` = 1, 4 and 6. The
  file counts these searches but does not record how long they ran.
- The arm measured latency and fallback counts only. **The score of "Experimental with Latest fallback" was not
  measured** (16 smoke games, 5 of them abandoned).
- This arm is not a controlled comparison with the mixed-engine load tests. Those tests also served Latest and the
  Undo engine. The Undo engine does no pre-solve.

² At 10 users the Experimental answers waited in the queue for up to 6,934 ms. Under the `compute` basis, queue time
does not count toward the 2,000 ms deadline.

**Why the deadline fired.**
- Experimental's slow decisions are its planned endgame pre-solve: up to 2,000,000 states, run inside the decision
  ([SRV] §1). All 10 of the slowest profiled decisions were at 12 or 13 cards left, counting the card being decided
  ([PX] `slowest[].cardsRemaining`).
- On one M1 thread, approximately idle (1-minute load average 2.7 at the start, after heavy work; see §3),
  Experimental's p99 decision took 3,623 ms and its slowest took 4,491 ms. Almost all of that slowest decision was
  pre-solve (4,472 ms). Without the pre-solve, the slowest decision took 129 ms ([PX] `decisions.all`: `wallMs.p99`,
  `wallMs.max`, `ponderMs.max`, `wallMinusPonderMs.max`).
- So at least about 1 in 100 Experimental decisions crosses a 2 s deadline even with no other requests running: between about 1.1 %
  and 5 % (auditor arithmetic with the interpolating `pct()` in `server/lib/util.ts`, n = 1,300). The p99 of
  3,623 ms means at least 14 of 1,300 decisions took about 3.6 s or more. The p95 of 51 ms means at most 65 of 1,300
  took more than 51 ms. The exact share above 2 s was not recorded: `slowest[]` keeps only the top 10.
- In the 2-worker run, all 11 fallbacks were deadline fallbacks and none were errors. The deadline fired on 1.3 % to
  1.9 % of answered decisions per level, and on 11 / 771 = 1.4 % overall (auditor arithmetic: 1 + 4 + 6 over
  52 + 260 + 459).

**Recommendation: fall back only on errors, and log every fallback. Do not use a deadline fallback.** Reasons:
1. **A deadline does not make slow answers fast.** The fallback answers took 4.2 s to 12.7 s ([FB]
   `cardByAnsweredEngine.optimal.totalMs`). That total is the wait before Experimental started, the 2 s deadline,
   the fallback's own queue wait and Latest's own compute.
   - Latest usually re-runs a pre-solve. In 8 of the 10 recorded fallback answers, Latest spent about 1.2 to 2.6 s of
     its own compute, almost all of it pre-solve (`computeMs` p50 1.9 to 2.4 s per level). The other 2 (one at 5 users,
     one at 10 users) needed about 3 ms (`computeMs.min` 3.4 and 2.8 ms; `ponderMs.min` near 0). Auditor arithmetic
     from `n`, `sum`, `min`, `p50` and `max`: at 5 users the other 3 values are each at least 1,173 ms; at 10 users
     the other 4 are each at least 1,401 ms. Why those 2 needed no pre-solve was not recorded.
   - Under load the fallback also queues behind earlier work: `queueMs` median 0.6 s (max 2.5 s) at 5 users, and
     5.3 s (max 5.7 s) at 10 users. At 10 users that wait was longer than Latest's compute.
   - How long Experimental alone would have taken on those decisions was not recorded (the file counts discarded
     searches, not their duration). At 1 user only, worker busy time gives an estimate. Worker 1 did nothing but the
     fallback (`busyMs` 2,206 ms = Latest's compute). Worker 0's `busyMs` of 3,230.1 ms minus 1,055.7 ms on the 51
     answered Experimental decisions leaves 2,174 ms for the abandoned search (auditor arithmetic; [R5] §4.7). So
     that user waited 4.2 s for Latest instead of about 2.2 s for Experimental: **slower** [I].
   - Without a deadline, the tail must still be covered. Experimental's slowest decision took 4,491 ms in the
     25-game profile ([PX]) and 8,464 ms in the 1,000-game benchmark, run under benchmark load ([S]
     `maxSingleDecisionMs`). Capacity and queue caps must cover that tail.
2. **A deadline doubles the work under load.** The abandoned Experimental search keeps its worker busy until it
   finishes ([SRV] §3). Each fallback therefore occupies two workers for one decision, just when the server is
   already behind. The arm saturated at 10 users, and all 5 timeouts there fell on fallback decisions [I] (see the
   table notes). **Caveat:** no Experimental-only arm without fallback was run at this load, and this arm (100 % bust
   sessions) differs from the main mix. So how much of the saturation the deadline itself caused is not measured
   ([R5] §4.7 makes the same caveat).
3. **A deadline swaps engines on the hardest positions, in proportions that depend on load.** It fires on the
   expensive endgame decisions, where the exact pre-solve matters most. How many decisions get Latest's answer
   depends on server load. That mixture was never benchmarked [I].
   - Even without a fallback, served decisions depend on what else ran on the worker, through the shared endgame
     cache ([SRV] "Cache dependence of decisions"). In the load tests, 37 of 271 sessions had a decision that
     differed from the same session replayed alone (first divergence counted; 37 of 13,616 decisions compared; all
     37 in bust sessions, 0 of 68 Undo sessions; [LT] `isolation.cacheDecisionDifferences`, auditor sums). So the
     benchmark describes the engine, not every served answer. A deadline fallback widens that gap [I].
4. **An error-only fallback would not have fired in the measured runs.** The benchmark recorded 0 exceptions in
   1,000 Experimental games, and the load test recorded `fallbackError` = 0. It still protects customers if
   Experimental fails, and its rate is a direct health signal.
5. **A paid Experimental answer should not be silently replaced.** Every fallback answer must say which engine
   answered and why. It must be counted in a persistent log and shown in the game record.

**How to handle slowness instead:**
- Size capacity for the pre-solve.
- Cap the queue and answer "busy, retry" (503) rather than switching engines.
- Optionally, run the pre-solve right after the previous answer, per session, as [PA] §3 proposes. Decisions stay
  identical to the benchmark only if that pre-solve finishes before the next card arrives ([SRV] §1).
- Shared per-worker caches also change some decisions: 37 of 271 load-test sessions diverged from a solo replay
  (first divergence counted; see reason 3). Decisions identical to the benchmark need per-session caches or a pinned
  memo [I]. Neither was built or tested.

**Fail closed if the Experimental model cannot be used.** The app falls back to Latest's model when the Experimental
model is untagged, tagged for other rules, or cannot be loaded (`src/config/mazeEngine.ts:7-9, 24-32`, status
`fallback`). A missing model file would instead break the build, because the model is a static import [I, code
reading]. The fallback is not silent, but it is easy to miss: the only signs are a small menu note ("Leaf
evaluator: …", `src/components/MenuSheet.tsx:119`, from `evaluatorNote` in `src/config/presets.ts:98`) and the engine
id, which then names Latest's model (`optimal-8-maze:<model name>`, `presets.ts:93`). The app's recommender also
falls back to a V1 heuristic on any engine error (`fellBack: true`, `src/engine/optimalRecommender.ts`). A paid backend
must not inherit either path: refuse to start Experimental, or answer with an explicit label. The audit prototype
builds engines by explicit model name (`server/lib/engines.ts`), so it does not use this model fallback [V code].

---

### 6. What the owner must decide or confirm

1. **Undo rule:** can Undo be pressed twice in a row, and must the card returned to the hand be played next? The
   API should follow the confirmed rule ([R2] §7).
2. **Tier contents:** confirm the prototype's mapping. Last Gen gets bust mode only, because Last Gen does not
   support Undo mode. Latest gets Latest and the Undo engine. Experimental gets everything Latest gets plus
   Experimental (bust only, because Experimental does not support Undo mode; [M] `unsupported`).
3. **Platform terms:** the repo's own notes record that section 8.1(b) of the Triumph platform's terms bans AI
   assistance software (`CHAT-README.md:596`). This audit did not check the live terms or connect to any platform
   ([PA] §4 item 8).
4. **Input correction:** how does a customer fix a typing mistake once the game state lives on the server? The app
   allows unlimited corrections ([R2] §6). On a server they should be limited and logged, because each correction
   lets a client ask about another card at the same position (§3).
5. **Undo recovery:** should the server apply the forced-bust recovery automatically and answer with a two-step
   instruction (the prototype), or only offer it for the player to accept (the app)? ([SRV] "Differences", item 3.)

### 7. Corrections to `PRIVACY_AND_API.md`

That file was not edited. Read it with these corrections:
- **§1a, "The checked-in `dist/`".** `dist/` is not checked in. It is git-ignored (`.gitignore:3`), and
  `git ls-files dist` lists 0 files. It is the existing local build.
- **§1a weight counts ("546 / 569", "431 / 451").** These are string-match counts limited to weights written with
  at least 7 digit characters, counting a leading 0. Auditor reproduction: that rule gives exactly 569
  (`streak-full-v2`) and 451 (`maze-lin-v1c` weights that differ from `streak-full-v2`). Counting only significant
  digits gives 546 and 431 instead. The counts understate the exposure. A direct parse finds the **complete**
  618-weight arrays, equal to the source (§1). "The 451 not shared with streak-full-v2" is not the number of weights
  that differ: 460 of the 618 `maze-lin-v1c` weights differ from `streak-full-v2` (auditor arithmetic).
- **§1a, "trailing zeros dropped".** The minifier drops *leading* zeros, not trailing ones. All 23 unmatched
  `streak-full-v2` weights and all 20 unmatched `maze-lin-v1c` weights are values below 1, written `0.xxxxxx` or
  `-0.xxxxxx` in the source. The bundle writes them without the leading 0, for example `,.125956,` and `-.949931`.
  With the leading 0 removed, all 43 are found; none ends in 0 (auditor check against `index-T8SaSTf5.js`).
- **§1a, "engine symbols" column.** The workers do not contain the same symbols as the main bundle. In
  `grep -oF` counts (main / ponder / simulation): "Simulation Lab" 3 / 0 / 0, "Developer / debug panel" 1 / 0 / 0,
  `optimal-6` 1 / 0 / 0, `optimal-7` 2 / 0 / 0, `timeBudgetMs:28` 2 / 2 / 0, `optimal-8` 3 / 3 / 0. Use the per-file
  table in §1.
- **§1, "1 in 320 repeat calls changed the move".** This holds for `streak-full-v2` (and the research model
  `maze-lin-v2a`). For the Experimental model `maze-lin-v1c`, the same probe found 0 in 320.
- **§3, "see SERVER_PROFILE in the report".** No section of that name exists. The data is in
  `server/results/profile-*.json`.
- **§3, endpoint returns.** The prototype also returns `recovery` and a `timing` block, and it exposes
  `GET /session/:id` and `/metrics` without access control. As built, it returns more than "move + one short
  sentence".
- **§1a, "comment-derived string".** The `blitz-lin-v1` name sits in a runtime `note` string of the Undo engine's
  evaluator status, not in a comment.
- **§1, list of bundled items.** It omits `reranker-v1`, the perfect-run model, the Last-Gen-equivalent Coach
  config `optimal6`, and the local file paths in provenance strings (all in §1 above).
- **§3, values "are what makes the engine cloneable" [I].** Values make copying much easier, but they are not the
  only route. Move-only answers can still be imitated if a client collects enough of them. Per-account quotas are
  required either way.
- **§3, server-side sessions "prevent … position-probing", and §4 item 5 "block position-probing (only accept cards
  consistent with the session's remaining deck)".** These only limit probing to card sequences the client chooses.
  A client can open many sessions. In Undo mode it can also press Undo and send a different card at the same
  position, collecting the engine's move for every rank (§3; [SRV] "Differences", item 2). Per-account quotas, rate
  limits and enforcement of the card in hand after an Undo are still needed.
- **§3, node budgets give "the benchmarked quality regardless of server load, and decisions are reproducible".**
  Node budgets make a decision reproducible only given the same cache contents. In the load tests, 37 of 271
  sessions had a decision that differed from the same session replayed alone (§5, reason 3). [PA]'s own "Isolation"
  bullet notes this dependence; the quoted sentence overstates it.
- **§4 item 2, tier contents.** It lists the experimental tier as `optimal`, `optimal@m=maze-lin-v1c` and the Undo
  engine. The prototype also allows `experimental-with-fallback` for that tier (`TIER_ENGINES` in [API], line 53).
