# Server measurements: tooling

Tools for BENCHMARK_METHOD.md §10. They measure what serving the three bust engines and the undo engine would cost.
**Run the measurements on an idle machine**: close the benchmark and other heavy jobs, run one command at a time and
plug the laptop in. Everything binds to `127.0.0.1` only. Nothing is installed, and no network is used beyond the loopback.

| file | what it does |
|---|---|
| `profile.ts` | one engine per process, single thread: startup, model load, cold vs warm, per-decision latency and CPU by phase, slowest states, memory per game, artifact sizes |
| `footprint.ts` | all four engines in one process: combined memory after load and after one game each |
| `api.ts` | HTTP API prototype (`node:http`) with a `worker_threads` pool |
| `worker.ts` | pool worker (holds the searchers) and fresh-thread solo reference replays |
| `loadtest.ts` | simulated users against `api.ts`: escalation, the stop rule, the session-isolation check |
| `blitzEquivalence.ts` | proves the server's per-card Blitz step function equals `simulateBlitzGame` |
| `lib/` | engine registry (`engines.ts`), state and step functions (`game.ts`), game driver (`play.ts`), sizes (`artifacts.ts`), helpers |
| `results/` | JSON outputs. Files named `validation-*` come from tiny tool-validation runs under a concurrent benchmark load and are **not measurements** |

Type-check: `npx tsc -p product-audit/server/tsconfig.json`

## Engines and decision path

| engine name | mode | tier | product id | model file |
|---|---|---|---|---|
| `optimal` | bust | Latest | optimal-8 | `src/strategies/generated/streak-full-v2.ts` |
| `optimal@m=maze-lin-v1c` | bust | Experimental | optimal-8-maze-v1c | `src/strategies/generated/maze-lin-v1c.ts` |
| `optimal6` | bust | Last Gen | optimal-6 (HEAD's frozen copy) | `src/strategies/generated/streak-full-v2.ts` |
| `blitz` | undo | Latest | blitz-optimal-8-v1 | `src/strategies/generated/streak-full-v2.ts` (labelled fallback evaluator) |

- **Bust**: `createSearchV2(loadValueModel(spec.model), policyCtx.cr, spec.search).chooseForSimulation(s, r)`. This is the
  same construction as `runSimulation → makeChooser('value-search')` (`lib/engines.ts`).
- **Undo**: `decideBlitz` mirrors one iteration of `simulateBlitzGame` for the shipping arm `{peek:'none', recovery:true}`.
- **Equivalence**: `blitzEquivalence.ts` gave **ALL EQUAL** on smoke decks 15 and 3, with traces on and off. Deck 15 applies a real
  Undo recovery; deck 3 considers two recoveries and rejects them. The step function also reproduces the benchmark's
  own smoke replay of deck 0 move for move.
- **Bust check**: `profile.ts` checks bust and undo decisions against `product-audit/replays/smoke/*` automatically. In the
  smoke run, benchmark worker 0 played decks 0–3 from a fresh memo. Validation: deck 0 equal for `optimal` and `blitz`.
- **`--blitz-audit on`** (the default): this reproduces an extra `planUndoRecovery` call that `simulateBlitzGame` makes only
  when it records a trace. The audit's smoke and final undo runs used `--replays`, so they had it. It adds search work that
  fills the shared memo. `off` is what a production server would do. Both settings matched `simulateBlitzGame` on the
  test decks.

## 1. Per-engine profiles (one process each, run sequentially)

```sh
npx tsx product-audit/server/profile.ts --mode bust --engine optimal                --games 25 --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-latest.json
npx tsx product-audit/server/profile.ts --mode bust --engine 'optimal@m=maze-lin-v1c' --games 25 --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-experimental.json
npx tsx product-audit/server/profile.ts --mode bust --engine optimal6               --games 25 --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-lastgen.json
npx tsx product-audit/server/profile.ts --mode undo --engine blitz                  --games 25 --decks product-audit/decks/undo-smoke-25.json --out product-audit/server/results/profile-undo-latest.json
```
Expect roughly 5 s per bust game for `optimal` and longer for `optimal6`, and about 1–2 s per undo game, on an idle machine.

**How to read a profile JSON**

| field | meaning |
|---|---|
| `startup.scriptStartMs` | process start until the script's first line. This includes Node boot, the tsx loader and transpiling, which a precompiled server would not pay. |
| `startup.modulesImportedAtMs` | when the engine modules finished importing |
| `startup.engineBuild` | build-time split: `rulesMs` (column table), `modelLoadMs`, `searcherMs` (TT, plus the 32 MiB endgame memo for the first searcher of a solver key) |
| `startup.engineReadyAtMs` / `firstDecisionDoneAtMs` | when the engine was ready, and when the first decision finished |
| `startup.coldFirstSearchedDecision` vs `warmMedianSearchedDecisionMs` | cold vs warm. "Searched" means more than one root move; the first card always lands on an empty board, where only one move exists and no search runs. |
| `decisions.all` / `byPhase.pre` / `byPhase.endgame` | p50/p95/p99/max of `wallMs`, `cpuMs` (`process.cpuUsage`, all threads), `threadCpuMs` (JS thread), `ponderMs` and `wallMinusPonderMs`. The endgame phase starts at 12 cards remaining, counting the decided card. |
| `perGame[]` | wall, CPU, ponder, endgame-solver states expanded, GC and score per game |
| `slowest[]` | the N slowest decisions, each with its full compact state (`state`), card, move and short key |
| `memory.afterImport` / `afterLoad` / `afterGame[]` | RSS (whole process) vs `heapUsed` (JS heap) vs `external`/`arrayBuffers` (typed arrays such as the memo), plus `maxRssMB` (peak) and `memoFilled` (memo entries in use) |
| `memory.growthFirstToLastGame` | memory growth across games, i.e. cache growth |
| `artifacts` | model file bytes, the runtime source-closure of the engine (files and bytes), the harness closure, and an esbuild minified bundle (raw and gzip) |
| `replayCheck` | decision equality with the benchmark's smoke replays |

**Ponder, for bust latency.** `chooseForSimulation` runs the simulated between-card ponder *inline* before it returns.
The ponder is a pre-solve of up to 2,000,000 endgame states. In the validation game it took 7.7 s of 9.6 s total, and
the worst decision (13 cards left) took 6.3 s, of which 6.2 s was ponder. Without the ponder, the worst decision was
167 ms.

`wallMinusPonderMs` is the latency of a server that answers first and ponders afterwards. Decisions stay identical only
if that ponder still finishes before the next card arrives. Undo mode never ponders.

## 2. Combined footprint (all four engines, one process)

```sh
npx tsx product-audit/server/footprint.ts --games 1 --out product-audit/server/results/footprint.json
```
The output has `memory.afterEachLoad[]`, `afterAllLoaded`, `afterGames[]` and `peakRssMB`, plus `endgameSolvers`.
There are 3 solvers: Latest and Experimental share one memo, while Last Gen and Blitz each have their own. Each memo is
32 MiB, preallocated.

## 3. API

```sh
npx tsx product-audit/server/api.ts --workers 7 --port 8787            # --port 0 = any free port; prints "READY {json}"
#   [--dispatch shared|sticky] [--fallback-ms 2000] [--fallback-basis compute|total] [--preload all|none|<engines>] [--blitz-audit on|off]
curl -s -X POST -H 'X-Tier: latest' -H 'content-type: application/json' -d '{"mode":"bust","engine":"optimal"}' http://127.0.0.1:8787/session
curl -s -X POST -H 'X-Tier: latest' -H 'content-type: application/json' -d '{"card":"7"}' http://127.0.0.1:8787/session/<id>/card
curl -s -X POST -H 'X-Tier: latest' http://127.0.0.1:8787/session/<id>/undo     # undo mode only
curl -s http://127.0.0.1:8787/metrics ; curl -s http://127.0.0.1:8787/health
```

- **Tiers**: `latest` may use `optimal` and `blitz`. `experimental` may use `optimal`, `optimal@m=maze-lin-v1c`, `blitz` and
  `experimental-with-fallback`. `lastgen` may use `optimal6` only. Anything else gets a 403.
- **Columns**: 0-based in the JSON; the explanation sentence counts them from 1.
- **Card responses** include `timing`: `queueMs` (enqueue until the worker starts), `computeMs`, `cpuMs` (worker thread),
  `ponderMs`, `serverTotalMs`, `worker`, `answeredBy`, `fallback` and `coldEngine` (this request built the engine).
- **`GET /metrics`** returns counters (including fallbacks by reason, late discards, tier rejects and worker crashes),
  latency summaries per mode and engine, queue length now and max, process memory (RSS covers every worker thread) and
  per-worker heap.
- **Fallback**: `experimental-with-fallback` falls back to Latest on an error. It also falls back when Experimental has not
  answered `--fallback-ms` after a worker *started* it (`compute`, the default) or after the request arrived (`total`).
  The fallback request goes to any free worker, and the abandoned Experimental search still occupies its worker.

## 4. Load-test matrix (users 1, 5, 10, 25 × interactive, burst × workers 2, 7)

```sh
for w in 2 7; do for c in interactive burst; do
  npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence $c --workers $w --games-per-user 1 \
      --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 \
      --timeout-ms 10000 --ref-concurrency 2 --name lt-$c-w$w
done; done
# optional extra arms: --mix bust/optimal6:1 (Last Gen), --mix bust/experimental-with-fallback:1 --fallback-ms 2000,
#                      --dispatch sticky (session pinned to one worker)
```

**Timing defaults**
- `--think-ms 2000` (interactive) is **ASSUMED** from the repo's Blitz time model of 2.0 s per card. It is not a measured
  human speed, and the results label it.
- An interactive game takes at least about 2 minutes. Each level starts a fresh server.
- The solo reference replays run after the level, so the full matrix takes on the order of an hour.
- `--ramp-ms` staggers user starts (default 0: all users start together).

**Decks and undo presses**
- Users get distinct smoke decks per mode while the 25 last. At 25 users with the default mix: 18 bust games and 7 undo
  games. Reuse sets `decksReused`.
- In undo mode a user presses Undo after placements 6, 18 and 30 (`--undo-points`). After an accepted Undo, the user
  re-sends the same card.

**STOP RULE.** Escalation stops, and saturation is reported, when any of these holds:
- card-request p95 > 10 s (`--stop-p95-ms`)
- (errors + timeouts) / requests > 1 % (`--stop-error-rate`)
- sampled server RSS > 75 % of physical memory (`--stop-rss-frac`). This also aborts the running level.

Expected answers do not count as errors: refused Undos (409) and the three tier probes per level (403).

**How to read a load-test JSON** (`levels[]`, one per user count)

| field | meaning |
|---|---|
| `throughputDecisionsPerS` | successful card decisions per wall-clock second of the level |
| `cardLatency` | client-measured `latencyMs` p50/p95/p99/max, plus server `queueMs`, `computeMs` and `ponderMs` |
| `byMode`, `byEngine` | the same breakdown per mode and per engine |
| `errors`, `timeouts`, `errorRate`, `gamesAbandoned[]` | failures; a timeout abandons that game |
| `serverRss.samples[]` | RSS over time (`--sample-ms`); `peakMB` is the maximum |
| `serverMetrics` | the server's own `/metrics` at the end of the level |
| `stop` | `saturated`, `reasons` and the thresholds used |
| `isolation.contamination` | (a) per session: the server history contains exactly this user's requests, and a rules-only replay reproduces every state the user received and the final state. **Must be 0.** |
| `isolation.cacheDecisionDifferences` | (b) the same request script replayed solo in a fresh worker thread. Reports `sessionsDiverged`, `decisionsCompared`, `decisionsDiffering` (the first divergence per session; later decisions are on different positions), `shareOfDecisions` and `referenceDeterministic` (a control re-run of the first session). Rows show which workers served each session. |

The load generator and the reference replays run on the same machine as the server. On the 8-core reference laptop,
`--workers 7` plus the client therefore oversubscribes the CPU, and the client is part of the measured system.

## Undo semantics (undo mode) and differences from `src/engine/session.ts`

The API follows `gameUndo` / `gameUndoTarget`: only the latest action, and only a plain placement. It refuses after a
clear, after a bust, and after the game-ending card. Differences:
1. **A second Undo in a row is refused** (as specified for this API). `session.ts` does *not* refuse it: after one
   `gameUndo`, `gameUndoTarget` looks at the then-latest card action. If that was a plain placement, a second Undo
   rewinds it too, because only `undo.depth >= 1` is checked. The rules text ("Undo is unlimited but reverses only the
   latest action", blitzRules.ts) and calibration item `undo-boundary` leave this open.
2. **Undone card**: the `gameUndo` docstring says the undone card "is remembered as the next card to enter". The code
   keeps `knownNext` (the observed next card) and records nothing about the undone card. The API returns `cardInHand`
   but, like `session.ts`, does not enforce that the next card sent is that card.
3. **Recovery**: `session.ts` only *offers* the forced-bust recovery (`recoveryOffer`, applied by `acceptRecovery`, since
   2026-10-04). The API applies it immediately, like `simulateBlitzGame`, and returns
   `recovery:{undoPrevious, undoneCard, replaceMove}`. The app's recovery planner also uses the live clock-bounded search,
   while the API uses the benchmark's node budgets.
4. **Time model**: time is charged only for `simulateBlitzGame`'s time-up rule (ASSUMED 2.0 s per card, 0.5 s per undo,
   0.8 s per re-place). A user Undo costs 0.5 s, and the re-sent card costs 2.0 s because it is a normal `/card` request.

## Cache dependence of decisions

Engines are deterministic given the position *and* the searcher's caches.
- **Endgame memo**: `endgameSolverFor` keeps one exact-endgame memo per thread for each (rules, bust penalty, safe-only
  flag, target). On a pool worker, every session shares it, and Latest and Experimental share the same one.
- **Budgets count memo misses**: the per-decision budget is `maxExpanded` 40,000 newly expanded states, and the ponder
  budget is 2,000,000. Whether a ≤ 12-card solve completes, and therefore which move is chosen, depends on what the memo
  already holds.
- **Eviction**: the solver opens a new eviction "epoch" whenever a position with more cards than the previous call
  arrives. Interleaved sessions do that constantly, and older-epoch entries are overwritten first.
- **Fill**: one bust game filled 910,431 of the memo's 1,048,576 entries in validation.
- **TT**: the transposition table is cleared at every search (`persistentTable` is off), so it carries nothing across
  decisions.

Tiny probes: undo decks 1, 2 and 3 and bust deck 1, each played fresh vs after other games as in the benchmark, gave
0 of 208 differing decisions. The load test's (b) check measures the interleaved multi-session case. Validation runs
were truncated or used a single session, so their 0 is not evidence.
