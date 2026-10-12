# Engine privacy, server API and membership checks

Written 2026-10-07 from a read-only survey of the repository (`survey-exposure.md`) and the audit's own server prototype
(`server/`). **[V]** = checked in code, a build or a run; **[I]** = inference. §1 is confirmed against a fresh build
in §1a.

## 1. What a browser user receives today

There is **no backend [V]**: the dependencies are `react` and `react-dom`; there is no fetch/XHR/WebSocket in `src/`,
no auth, membership or entitlement code, no deploy config. `README.md` says "No server, no API, no LLM, no network".

So **every engine the app can run is shipped to every visitor [V]**:
- The main bundle and both Web Workers (ponder and simulation) contain the full search (`SearchV2`), the exact endgame
  solver and the production value model `streak-full-v2` as a plain literal (all 618 weights, the provenance text and
  the feature names that label each weight). The engine core and weights ship **three times** (main, ponder worker,
  simulation worker).
- The search settings are readable in the bundle (`nodeBudget:8e3`, `maxExpanded:4e4`, `ponderExpanded:2e6`,
  `endgame maxCards 12`, the 9,000 target and 1,500 bonus, `timeBudgetMs:28`).
- The current source also bundles the **Experimental** model `maze-lin-v1c` (imported by `config/mazeEngine.ts` and
  evaluated at module load in `presets.ts`) and older engine configs, including frozen optimal-7, through
  `config/challengers.ts` (Coach, simulation worker).
- **Web Workers do not hide code**: a worker is a separate JavaScript file downloaded by the browser; anyone can open
  it in the developer tools or save it. Minification shortens identifiers only; object keys, strings, the model
  literal and the settings survive. There are no source maps.
- The service worker caches every asset, so the engine keeps working **offline, indefinitely** once loaded **[V/I]**.
- **Developer tooling is one tap away [V]**: the Simulation Lab and the debug panel are gated only by the user-facing
  setting "Developer / debug panel" (`MenuSheet.tsx:135`, stored in localStorage). The debug panel shows the value
  of every alternative move with its term breakdown, the exact-endgame plan, and can run 4,000-sample rollouts.
- **Replay exports leak training data [V]**: each exported decision carries the engine id and model name, the
  chosen move, its value and confidence, every alternative with its value, the search telemetry and the endgame plan
  (`replay/schema.ts`). Export is available to every user (single game and a ZIP of all games). A few hundred exported
  games are a labelled (position → value of every move) dataset from which the engine can be cloned **[I]**.
- The live engine in the browser is **time-budgeted** (28 ms, ×1.75 in tactical positions, plus background
  pre-search in the ponder worker). Its moves therefore depend on device speed and can differ between two runs of
  the same position (the repo's own probe: 1 in 320 repeat calls changed the move under the live budget, 0 under node
  budgets; `maze/results/desktop/undo-probe-*.txt`). The audit's benchmark measured the deterministic node-budget
  configuration (BENCHMARK_METHOD.md), not the live browser path.

**Consequence.** Tiers cannot be enforced in this architecture. Any paid tier whose engine is in the bundle is
available to every visitor; hiding a menu entry is cosmetic. No claim of protection by minification or obfuscation
should be made.

## 1a. Fresh-build confirmation [V]

The checked-in `dist/` is stale (built 2026-09-28 from 33c3913), so the current working tree was built on 2026-10-07
with `npx vite build --outDir product-audit/build-check/dist` (the existing `dist/` untouched) and the output was
searched for the model weights (each model's weight literals compared number by number) and engine symbols:

| file (fresh build) | bytes (gzip -9) | Latest model `streak-full-v2` weights | Experimental model `maze-lin-v1c` weights (the 451 not shared with streak-full-v2) | engine symbols |
|---|---|---|---|---|
| `index-*.js` (main) | 554,107 (177,075) | 546 / 569 found | 431 / 451 found | EndgameSolver, nodeBudget, ponderExpanded, maxExpanded, endgameTarget, timeBudgetMs; "Simulation Lab", "Developer / debug panel"; engine ids optimal-8, optimal-6, optimal-7 |
| `ponder.worker-*.js` | 99,450 (39,677) | 546 / 569 | 431 / 451 | same engine symbols |
| `simulation.worker-*.js` | 136,046 (51,124) | 546 / 569 | 0 / 451 | same engine symbols, optimal6 config |

(The few unmatched weights are reformatted by the minifier, e.g. trailing zeros dropped.) No source maps, no
`sourceMappingURL`; the only `fetch(` is Vite's module-preload helper. The Blitz-trained `blitz-lin-v1` weights are
not bundled (only its name in a comment-derived string). **Both the Latest and the Experimental engine, with their
weights and settings, are downloaded by every visitor of the current build.**

## 2. What must move server-side for a paid product

| must move to the server | why |
|---|---|
| search, endgame solver, value models (`streak-full-v2`, `maze-lin-v1c`, Blitz evaluator) and their search configs | they are the product; anything in the bundle is free to copy |
| background pre-search / ponder | it needs the engine; in a server design it runs per session after each answer |
| Coach engine features (deck replay with the engine, foresight DP, oracle checks, challengers), the replay oracle | each one runs the engine |
| Simulation Lab and the debug panel | development tooling: remove from the production build (build-time flag), do not just hide it |
| value-bearing replay fields | exports should carry the game record (cards, moves, score), not values, alternatives, telemetry or the plan |
| tier, membership and quota checks | only the server can enforce them |

The client keeps: the board UI, input, the local results tracker, history without engine values, and the display
of the server's answer.

## 3. Recommended API (prototype in `server/api.ts`)

`POST /session {mode, engine}` → `{sessionId}`; `POST /session/:id/card {card}` → `{move, explanation, state}`;
`POST /session/:id/undo` (Undo mode only); `GET /health`.

- **Answer = move + one short sentence** derived from the move's outcome (for example "Column 3 makes 21 (+400),
  streak 2"). Never return the values of alternatives, confidence, search telemetry or the endgame plan to paying
  users: they are what makes the engine cloneable.
- **Server-side sessions**: the server holds the board, the remaining deck, holds/busts/streak/score and the one-step
  Undo history; the client only reports the card it sees. This also prevents a client from asking about arbitrary
  positions (position-probing to harvest training data). Rate-limit per account: one game in progress per account,
  at most 52 decisions plus Undo presses per game, a games-per-day quota per tier.
- **Deterministic engine settings on the server** (node budgets, as benchmarked), not the browser's 28 ms clock, so
  that every user gets the benchmarked quality regardless of server load, and decisions are reproducible for support.
- **Pre-solve between cards**: the benchmark's quality includes a pre-solve of up to 2,000,000 endgame states per
  position in the last 12 cards (`chooseForSimulation`). A server must either do it inside the request (seconds of CPU
  on some cards; see SERVER_PROFILE in the report) or right after answering the previous card, per session.
- **Experimental with Latest fallback**: report Experimental alone (the benchmark result) separately from a served
  "Experimental with Latest fallback" (the prototype's `experimental-with-fallback`: Latest answers when Experimental
  throws or exceeds a deadline). The fallback rate must be logged; with a deadline the result is no longer the
  benchmarked engine.
- **Isolation**: game state is per session on the server; search caches are per worker thread. The caches hold only
  values of positions (no deck orders), so they cannot leak another user's cards, but they can change whether an
  exact endgame solve finishes inside its budget, i.e. a decision can depend on what else ran on that worker
  (quantified by the load test's isolation check).

## 4. Membership and tier checklist (nothing of this exists yet)

1. Accounts and authentication (an identity provider; no passwords stored in this app).
2. Server-side entitlement per request: `lastgen` → `optimal6` only; `latest` → `optimal` and the Undo engine;
   `experimental` → `optimal`, `optimal@m=maze-lin-v1c` and the Undo engine (the prototype returns 403 otherwise).
3. Billing webhooks that update entitlements; entitlement cached for minutes, not days.
4. Per-account quotas and rate limits (games per day, concurrent games = 1, decisions per minute).
5. Abuse controls: block position-probing (only accept cards consistent with the session's remaining deck), log and
   cap Undo presses, detect automated play.
6. Production build without the engine, models, Simulation Lab, debug panel and value-bearing exports; a CI check
   that greps the built bundle for model weights and engine symbols.
7. Engine versioning in every response (`engineId`, `rulesVersion`) and in stored game records, so Last Gen / Latest /
   Experimental stay separately identifiable.
8. Terms of use for the product itself. Note for the owner: the repository's own notes record that section 8.1(b) of
   the Triumph platform's terms bans AI assistance (`CHAT-README.md:596`; not re-checked against the live terms by this
   audit). Selling an assistant for use during live play on that platform carries that risk; positioning it as a
   practice/training tool does not remove it if customers use it live. This audit did not connect to any game
   platform.
9. Privacy: store the minimum (account, entitlements, game records); state retention; no third-party analytics in the
   play path.
