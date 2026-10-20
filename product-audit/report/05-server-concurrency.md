## Server requirements and concurrency

This section answers two questions from the brief (§9 and §10). What does it cost to run each engine on a server? And how many people can use one server at the same time before it breaks?

No model was trained or retrained for these measurements. The two run scripts and the three extra load tests call only `profile.ts`, `footprint.ts` and `loadtest.ts` (`server/runAll.sh`, `server/runExtra.sh`; §7).

Names used throughout: **Last Gen** = `optimal-6@6c036de`, **Latest** = `optimal-8@a15df05` (script name `optimal`), **Experimental** = `optimal-8-maze-v1c@a15df05` (`optimal@m=maze-lin-v1c`), **Undo engine** = `blitz-optimal-8-v1@a15df05` (`blitz`). Mode `bust` = "52 Card Bust" (repo: Triumph 21, rules r130489e2). Mode `undo` = "52 Card Undo" (repo: 21 Blitz, rules r56d027b6). **The mode mapping is inferred and must be confirmed by the owner** (ENGINE_MANIFEST.json → `modes.*.mappingStatus`). Last Gen and Experimental do not support Undo mode (`ENGINE_MANIFEST.json` → `unsupported`), so Undo mode has one engine.

How we label claims:

- **Confirmed** means a measurement, a re-run or the code shows it.
- **Hypothesis** means it is the most likely explanation, but nothing measured proves it.
- **Not measured** means exactly that.
- **Auditor arithmetic** marks a number we computed from the files; the inputs are named.

Units: "MB" is what the tools print. They divide bytes by 1,048,576 (`server/lib/util.ts`, line 71), so 1 MB here = 1 MiB. "ms" is milliseconds. File sizes are in bytes.

Short source names used below (all under `product-audit/`):

| short name | file |
|---|---|
| P-Latest, P-Exp, P-LastGen, P-Undo | `server/results/profile-bust-latest.json`, `profile-bust-experimental.json`, `profile-bust-lastgen.json`, `profile-undo-latest.json` |
| FP | `server/results/footprint.json` |
| LT *name* | `server/results/lt-<name>.json` and `.log` |
| README | `server/README.md` (how every field is measured) |

---

### Summary

- **Memory is small.** One engine in one process uses about 96–98 MB after loading and peaks at 122–134 MB over 25 games. All four engines in one process use 159 MB after loading and 198 MB at peak. The API server with 2 worker threads peaked at 309–390 MB. The model files are only about 9 KB each. For one engine, about two-thirds of the memory is Node, tsx and code (about 65 MB) and one-third is one 32 MiB endgame cache. With all four engines loaded, the three 32 MiB caches (96 MiB) are the largest part. (Confirmed: §2.3, §3.)
- **A typical move is fast.** On one Apple M1 core of an approximately idle machine (other work was likely running; see §1.4), the median decision took 3–6 ms and the 95th percentile 49–64 ms, in both modes. (Confirmed: §2.4.)
- **A few bust-mode moves are slow.** After choosing the move, from 13 cards left onward, the three bust engines pre-solve the next endgame position inline, up to 2,000,000 states. The slowest pre-solves were all at 13 and 12 cards left, but some games have three or more expensive ones (§5). One such decision took up to 4.3 s (Latest), 4.5 s (Experimental) and 5.4 s (Last Gen) in 25 smoke games. In curated stress positions, a single pre-solve took up to 8.8 s on a loaded machine; how often that happens in real games was not measured. The pre-solve is 86–91 % of a bust game's engine time. The Undo engine never pre-solves; its slowest decision took 121 ms. (Confirmed: §2.4, §2.8.)
- **Without the inline pre-solve, every bust decision took at most 129–143 ms.** A server could answer first and pre-solve afterwards. That only moves the work; it does not remove it. And it was not built or tested. (Confirmed numbers; the design is not measured: §2.5.)
- **The bottleneck is the number of workers free when several users reach the pre-solve at once.** The interactive tests used a think time of 2 s per card, which is ASSUMED, not measured human speed (§4.1). With 2 workers and 25 users who all started at the same moment, 21–24 games timed out (> 10 s) and the stop rule fired, in both cadences. Yet in the interactive run the 2 workers were busy only 25–29 % of the level on average, so a host sized on average CPU would be too small. With the same 25 users' starts spread evenly over 110 s, there were 0 timeouts and the slowest answer took 2.6 s; even spacing is a best case. With 4 workers, 25 users starting together had 0 timeouts (slowest 7.2 s), but that run was in the faster period of the laptop (§1.4); at the earlier speed its slowest answer could have exceeded 10 s. (Timeouts and queueing at the pre-solve: confirmed on this laptop, §4, §5. Transfer to a cloud host: not measured.)
- **No session saw another session's game.** 271 completed sessions were checked: 0 contaminated. There were 262 Undo presses (201 accepted, 61 refused). In every completed session, a rules-only replay gave the same Undo outcomes. 74 of the presses fell in the four saturated 25-user levels, where only 2 Undo sessions completed, so most of those belong to abandoned sessions, which are excluded from the strict check (§4.5). All 99 tier probes were refused with 403 (tier taken from a client-set header; authentication was not built or tested). There were 0 server errors and 0 worker crashes. (Confirmed: §4.5.)
- **Moves can depend on other users' traffic.** 37 of 203 bust sessions (18 %, pooled) received at least one different, legal move than the same session replayed alone. By level the share ran from 0 % to 43 %. The most likely cause is the shared endgame cache (code-supported, not confirmed case by case); it is not data leakage. Undo sessions: 0 of 68. (§4.6.)
- **"Experimental with Latest fallback": the fallback was slow, and the arm saturated early.** With a 2 s fallback, Latest answered 1.1–1.9 % of the decisions, and those answers took 4.2–12.7 s. This arm saturated at 10 users with 2 workers. No like-for-like Experimental-only load test was run, so how much of the saturation the fallback causes is not measured. At 10 users, a fallback answer was mostly the 2 s deadline, then waiting in the queue (median 5.3 s), then Latest's own pre-solve (median 2.4 s). This is reported separately from Experimental alone. (§4.7.)
- **Everything ran on one 8 GB M1 laptop, with the load generator on the same machine.** Identical work ran up to about 1.8 times faster in the runs from 15:24 on than in earlier ones. How fast a cloud vCPU is compared with an M1 core was not measured. (§1.4, §7.)

---

### 1. Machine, runtime, configuration and methods

#### 1.1 Machine and runtime

| item | value | source |
|---|---|---|
| CPU | Apple M1, 8 cores: 4 performance + 4 efficiency | `server/results/machine.txt`; profile JSONs → `machine.atStart` |
| memory | 8 GB | same |
| OS | macOS 27.0.1 (build 26A434), arm64 | `machine.txt`; `ENVIRONMENT.txt` |
| Node.js | v26.9.0 | same |
| TypeScript runner | tsx v4.23.13 (transpiles TypeScript at startup) | `ENVIRONMENT.txt` |
| bundler for the size check | esbuild 0.28.2 (repo copy), minified, tree-shaken | P-Latest → `artifacts.bundle.tool` |
| power | "Now drawing from 'AC Power'" when the server runs began (14:57) | `machine.txt` |
| code | commit 5376bd5. All 24 files in `source-hashes.json` (20 engine, rules and model files, 3 runner scripts, the lockfile) are byte-identical to a15df05 | profile JSONs → `machine.atStart.commit`; `ENGINE_MANIFEST.json` → `frozenAt.finalRuns` |
| network | loopback only (127.0.0.1). Nothing was deployed or installed | README, introduction |

#### 1.2 Process configurations

| measurement | process layout | when (local time) | source |
|---|---|---|---|
| per-engine profile | one Node process per engine, one JavaScript thread, 25 smoke decks played in a row (same searcher, so caches carry over). Run one after another | 14:57–15:04 | `server/results/runAll.out` |
| combined footprint | one Node process, one thread, all four engines loaded, then one game each | 15:04 | `runAll.out` |
| API server | `node:http` main thread holds the sessions. A `worker_threads` pool of 2, 4 or 7 workers computes the decisions. Every worker preloads all four engines (`--preload all`, the default). Any free worker takes the next job (`--dispatch shared`). A fresh server process starts for every load level | 15:04–15:58 | README §3; `server/api.ts` header; LT → `levels[].serverReady` |
| load generator | `loadtest.ts`, same machine as the server. Solo reference replays (for the isolation check) run after each level, 2 at a time | same | README §4 |

- **Engine path.** Bust engines run `chooseForSimulation`, the same path as the benchmark. Undo runs one step of `simulateBlitzGame`, shipping arm `{peek:'none', recovery:true}`. Both use node and state budgets, with no clock limit (README, "Engines and decision path").
- **Undo audit flag.** The profile and the API ran with `--blitz-audit on`, the default. This reproduces one extra `planUndoRecovery` call that the benchmark made while recording traces. A production server would use `off`, so the Undo figures include extra work that production would not do (README; P-Undo → `engine.blitzAudit: true`). The amount was not measured.
- **Last Gen on the server is HEAD's frozen copy `optimal6`, not the historical 6c036de checkout.** The copy matches the historical engine on 999 of 1,000 final decks; deck 0153 differs (FIXES.md F7). The historical build was not profiled.
- **Decks.** All server measurements use the 25-deck smoke sets (`bust-smoke-25`, `undo-smoke-25`), not the 1,000 final decks.
- **Game numbers.** "Game *k*" is the 0-based index in the result files (`perGame[].index`, `memory.afterGame[].game`). Game *k* was played on smoke deck *k*; for example, game 3 = `bust-smoke-0003`, the 4th game.

#### 1.3 How each number is measured

| number | how | source |
|---|---|---|
| wall time per decision (`wallMs`) | `performance.now()` around one decision | README "How to read a profile JSON" |
| CPU per decision (`cpuMs`) | `process.cpuUsage()`: every thread of the process, including garbage collection | same |
| JS-thread CPU (`threadCpuMs`) | `process.threadCpuUsage()`: the engine's own thread only | same |
| pre-solve time (`ponderMs`) | time spent inside the endgame solver's pre-solve, which `chooseForSimulation` runs inline after choosing the move ("ponder" in the code) | README "Ponder, for bust latency"; `server/lib/engines.ts` lines 15–16 |
| "without inline pre-solve" (`wallMinusPonderMs`) | wall minus ponder: what a server that answered first and pre-solved afterwards would have shown | README |
| phase | "endgame" = 12 or fewer cards left, counting the card being decided. The 13-card decision, which carries a large pre-solve, counts as "pre" | P-Latest → `decisions.phaseThreshold` |
| memory | `process.memoryUsage()`: RSS (whole process), `heapUsed` (JavaScript heap), `external`/`arrayBuffers` (typed arrays outside the heap, such as the endgame cache). Peak RSS from `getrusage` `maxRSS` | P-Latest → `memory.note`; `lib/util.ts` lines 81–89 |
| startup | milliseconds since the process started (`performance.timeOrigin`). Includes Node boot, the tsx loader and transpiling, which a precompiled server would not pay | P-Latest → `startup.note` |
| percentiles | linear interpolation between ranks on the sorted values | `lib/util.ts` lines 44–50 |
| load-test latency | measured by the client from sending a request to receiving the answer. The server adds `queueMs` (waiting for a free worker), `computeMs` (the worker's time, including any inline pre-solve) and `ponderMs` | README "How to read a load-test JSON"; `api.ts` |
| server memory under load | RSS sampled from `/metrics` every 1,000 ms (`--sample-ms`), plus the server's own `maxRSS` | `loadtest.ts` line 56; LT → `serverRss`, `serverMetrics.maxRssMB` |

Per-move CPU comes **only** from these profiles. The benchmark's own per-game CPU field measured the whole 7-thread process, so it is not reported (FIXES.md F4).

#### 1.4 Caveats that apply to every number

- **"Idle" was approximately idle.** The profiles ran one at a time (`runAll.out`). The 1-minute load average was 5.17 when the first profile started and between 1.9 and 2.7 when the later profiles and the footprint started. The 5- and 15-minute averages at the first start (21.0 and 21.6) show that heavy work had run shortly before. Whether anything else was still running was not logged. (P-Latest → `machine.atStart.loadavg1_5_15`; the other profiles and FP likewise.)
- **The same work ran at different speeds at different times. Confirmed.** Latest on smoke deck 0, from an empty cache, is identical work every time:

  | run (start, local time) | time for the whole game |
  |---|---:|
  | P-Latest, game 0 (14:57) | 5,198.8 ms wall |
  | LT interactive-w2, 1 user (15:04) | 5,627.0 ms compute |
  | LT burst-w2, 1 user (15:13) | 5,092.4 ms compute |
  | LT interactive-w7, 1 user (15:15) | 5,454.1 ms compute |
  | LT burst-w7, 1 user (15:24) | 3,193.8 ms compute |

  Last Gen on the same deck took 9,856.0 ms in its profile (15:01) and 6,096.2 ms in LT mix3-burst-w2 (15:35). The runs at 15:13 and 15:15 were not faster. The runs from 15:24 on did the same work in about 0.57–0.63 of the time (auditor arithmetic: 3,193.8 / 5,627.0 = 0.57; 3,193.8 / 5,198.8 = 0.61; 3,193.8 / 5,092.4 = 0.63; 6,096.2 / 9,856.0 = 0.62). That is a speed difference of up to about 1.8 times (5,627.0 / 3,193.8 = 1.76). (Sources: P-Latest/P-LastGen → `perGame[0].wallMs`; LT → `levels[0].cardLatency.computeMs.sum`; the deck and engine from `isolation.cacheDecisionDifferences.rows[0]`.)
  - **Why: not determined.** Possible causes are leftover background load, the CPU's thermal state, or macOS placing the thread on an efficiency core. This is a hypothesis; none of it was logged.
  - **Consequence.** Treat absolute times as uncertain by a factor of up to about 1.8. The single-engine profiles ran in the slower period, so their times are probably on the high side (hypothesis). Comparisons between runs at different times mix in this drift. §5 notes where that matters.
- **Free memory.** `os.freemem()` reported 0.09–0.30 GB free during the profiles. macOS counts reclaimable cache as used, so this alone does not prove memory pressure. Not verified.
- **The client shared the machine.** The load generator ran on the same 8 cores as the server. With 7 workers, the machine was oversubscribed: 7 workers, the server's main thread and the client on 4 performance and 4 efficiency cores (README §4).

---

### 2. Each engine on its own (single-thread profiles, 25 games each)

#### 2.1 Startup and model load

| ms since process start, unless noted | Latest (bust) | Experimental (bust) | Last Gen (bust) | Undo engine (undo) |
|---|---:|---:|---:|---:|
| Node boot + tsx loader, until the script's first line | 82.1 | 79.9 | 75.1 | 75.8 |
| CPU used before the script's first line (all threads) | 227.0 | 221.9 | 225.4 | 223.2 |
| importing the engine modules (includes tsx transpiling; duration) | 80.1 | 73.2 | 69.6 | 69.7 |
| **engine build (duration)** | **13.1** | **12.9** | **12.4** | **11.5** |
| · rules table | 2.6 | 2.2 | 2.2 | 2.2 |
| · model load | 0.15 | 0.14 | 0.14 | 0.17 |
| · searcher, including the 32 MiB endgame cache | 9.7 | 9.8 | 9.5 | 9.1 |
| engine ready | 197.3 | 187.7 | 178.6 | 178.9 |
| first decision done | 197.6 | 188.0 | 178.8 | 179.2 |

Source: each profile → `startup` (`scriptStartMs`, `cpuBeforeScriptMs`, `engineModulesImportMs`, `engineBuild`, `engineReadyAtMs`, `firstDecisionDoneAtMs`).

- **An engine is ready about 0.2 s after the process starts. Building the engine itself takes 11–13 ms.** The rest is Node, tsx and module loading.
- **"Model load" is almost free (0.14–0.17 ms).** The weights are a TypeScript literal of about 9 KB. They are compiled with the module import, so there is no file to read at load time. No lookup tables exist (`ENGINE_MANIFEST.json` → `lookupTables: "none"`).
- **The API server** with 2–7 workers, each preloading all four engines, printed READY 169–566 ms after process start. Each worker needed 20–267 ms to preload; the higher figures came with 7 workers competing for the CPU. (All LT files → `levels[].serverReady.startupMs`, `workerLoadMs`.)
- A precompiled server (no tsx) would skip the transpile. **Not measured.**

#### 2.2 Artifact sizes

| artifact | Latest | Experimental | Last Gen (HEAD copy) | Undo engine |
|---|---:|---:|---:|---:|
| model file | `streak-full-v2.ts` 9,165 B | `maze-lin-v1c.ts` 9,198 B | `streak-full-v2.ts` 9,165 B | `streak-full-v2.ts` 9,165 B |
| engine source the engine actually runs (files / bytes) | 28 / 378,258 | 28 / 378,291 | 28 / 378,258 | 29 / 392,797 |
| minified bundle of that source (bytes / gzip) | 88,099 / 35,129 | 88,142 / 35,169 | 88,099 / 35,129 | 90,266 / 35,971 |
| what the audit's tools load (files / bytes) | 72 / 886,685 | same | same | same |

Source: each profile → `artifacts` (`model`, `engineSourceClosure`, `bundle`, `serverHarnessClosure`).

- **A server bundle for one engine is about 88–90 KB minified.** The audit's harness loads 887 KB of source because it pulls in every research engine and all 30+ value models (`artifacts.serverHarnessClosure.note`). A production server should bundle only what it runs.
- Last Gen's sizes are those of HEAD's copy, which shares code with Latest. The historical 6c036de build was not measured.
- **For context, what the browser downloads today** (fresh build; PRIVACY_AND_API.md §1a): main bundle `index-*.js` 554,107 B (177,075 gzip), `ponder.worker-*.js` 99,450 B (39,677), `simulation.worker-*.js` 136,046 B (51,124). The Latest weights are in all three files; the Experimental weights are in the main bundle and the ponder worker (the simulation worker has 0 of the 451 Experimental-only weights). The server bundle above is what would move off the browser.

#### 2.3 Memory: process, JavaScript heap, typed arrays and model file kept apart

| MB (= MiB) | Latest | Experimental | Last Gen | Undo engine |
|---|---:|---:|---:|---:|
| **process RSS** after importing modules (no engine built yet) | 64.6 | 64.5 | 64.8 | 64.8 |
| **process RSS** after loading the engine | 96.3 | 96.5 | 96.7 | 97.8 |
| **process RSS, peak** over 25 games (`maxRSS`) | **122.0** | **128.1** | **127.1** | **133.7** |
| **JS heap used** after load | 11.6 | 11.6 | 11.7 | 11.5 |
| **JS heap used**, range after each of the 25 games | 13.1–22.5 | 13.3–22.8 | 12.9–22.4 | 15.4–23.3 |
| **typed arrays** (`arrayBuffers`) after load | 35.8 | 35.8 | 35.8 | 35.8 |
| · of which the endgame cache, preallocated | 32.0 | 32.0 | 32.0 | 32.0 |
| **model file on disk** (bytes, not MB) | 9,165 B | 9,198 B | 9,165 B | 9,165 B |

Source: each profile → `memory.afterImport`, `memory.afterLoad`, `memory.peakRssMB`, `memory.afterGame[].heapUsedMB`, `memory.endgameMemo.bytes` (33,554,432 B = 32 MiB); `artifacts.model.bytes`.

- **What fills the memory.** For one engine, about two-thirds of RSS after loading is Node, tsx and the code (about 65 MB of 96–98 MB) and about one-third is the 32 MiB endgame cache, which is allocated in full when the engine is built (auditor arithmetic: 32 / 96.3 = 33 % for Latest). The JavaScript heap stays at 11–23 MB. The model file is 9 KB. So the model's size has almost no effect on server memory. With several engines in one process, the caches become the largest part (§3.1).
- **RSS is the number to provision for.** It includes the heap, the typed arrays and Node itself.

**Cache growth and memory across 25 repeated games (confirmed):**

| | Latest | Experimental | Last Gen | Undo engine |
|---|---:|---:|---:|---:|
| cache entries filled after game 0 (of 1,048,576) | 910,431 (86.8 %) | 924,720 (88.2 %) | 981,636 (93.6 %) | 57,814 (5.5 %) |
| cache full from game | 5 | 5 | 3 | not full after game 24: 918,319 (87.6 %) |
| RSS change, game 0 → game 24 (MB) | −11.3 | −4.6 | −1.7 | +10.8 |
| JS heap change, game 0 → game 24 (MB) | +0.8 | −2.7 | +1.3 | +5.5 |
| external memory (`externalMB`, includes typed arrays) change, game 0 → game 24 (MB) | +2.1 | +2.1 | +2.2 | +2.4 |

Source: each profile → `memory.afterGame[].memoFilled`, `memory.growthFirstToLastGame` (`rssMB`, `heapUsedMB`, `externalMB`); percentages are auditor arithmetic (filled / 1,048,576). `externalMB` is not the same category as the typed arrays (`arrayBuffersMB`) in the table above; it includes them. The `arrayBuffersMB` change over the same games was +2.1 to +2.4 MB (auditor arithmetic: `afterGame[24]` − `afterGame[0]`).

- **The cache cannot grow.** It has a fixed size; only the number of used entries rises. When it is full, older entries are overwritten first (README, "Cache dependence": eviction "epochs").
- **Bust engines fill 87–94 % of the cache in the first game (game 0),** because the pre-solve explores up to 2,000,000 states. The Undo engine has no pre-solve, so its cache fills slowly, about 36,000 entries per game (auditor arithmetic: (918,319 − 57,814) / 24 = 35,854).
- **No unbounded growth was seen over 25 games.** The bust engines' RSS ended slightly lower than after game 0. The Undo engine's RSS rose 10.8 MB while its cache was still filling. 25 games over a few minutes is not a soak test. Behaviour over hours or days was **not measured** (§7).

#### 2.4 Per-move latency and CPU

All decisions, including the inline pre-solve (what the user waits for with today's engine path):

| per decision | Latest | Experimental | Last Gen | Undo engine |
|---|---:|---:|---:|---:|
| decisions measured | 1,300 | 1,300 | 1,300 | 1,260 |
| **wall p50 (median)** ms | 3.3 | 3.9 | 3.6 | 5.8 |
| **wall p95** ms | 48.9 | 51.1 | 50.7 | 64.4 |
| **wall p99** ms | 3,601.0 | 3,623.3 | 4,420.5 | 92.8 |
| **wall max** ms | 4,320.9 | 4,491.4 | 5,361.0 | 121.3 |
| wall mean ms | 85.9 | 83.6 | 129.2 | 16.9 |
| **CPU mean** ms (all threads) | 85.7 | 83.5 | 129.0 | 17.1 |
| **CPU p95** ms | 51.4 | 52.4 | 54.0 | 65.2 |
| **CPU p99** ms | 3,588.8 | 3,615.2 | 4,409.8 | 92.7 |
| **CPU max** ms | 4,274.2 | 4,383.0 | 5,322.4 | 139.7 |
| JS-thread CPU mean ms | 85.4 | 83.2 | 128.8 | 16.9 |

Source: each profile → `decisions.all.{wallMs,cpuMs,threadCpuMs}`. The Undo engine ran 1,260 decisions because two of its 25 games ended early, after 16 and 48 cards (`perGame[].decisions`).

- **CPU time is almost equal to wall time.** The engines are CPU-bound: one decision occupies one core for its whole duration.
- **The slowest single-thread decision on an approximately idle machine (other work was likely running; see §1.4) was 5,361 ms (Last Gen).** That is 54 % of the 10-second timeout (auditor arithmetic: 5,361.0 / 10,000).

By phase (wall ms; endgame = 12 or fewer cards left, counting the card being decided):

| engine | phase | n | p50 | p95 | p99 | max |
|---|---|---:|---:|---:|---:|---:|
| Latest | pre | 1,000 | 9.8 | 47.4 | 3,539.5 | 4,289.0 |
| Latest | endgame | 300 | 0.1 | 426.4 | 3,662.7 | 4,320.9 |
| Experimental | pre | 1,000 | 9.7 | 49.9 | 3,551.8 | 4,491.4 |
| Experimental | endgame | 300 | 0.1 | 169.9 | 3,879.4 | 4,084.9 |
| Last Gen | pre | 1,000 | 9.8 | 46.9 | 4,502.4 | 5,361.0 |
| Last Gen | endgame | 300 | 0.2 | 3,206.8 | 4,390.2 | 4,747.0 |
| Undo engine | pre | 976 | 8.5 | 51.3 | 64.4 | 89.4 |
| Undo engine | endgame | 284 | 0.009 | 92.2 | 106.0 | 121.3 |

Source: each profile → `decisions.byPhase.{pre,endgame}.wallMs`.

- **The "pre" phase has seconds-long maxima only because the 13-card decision counts as "pre",** and that decision carries a pre-solve (§2.8).
- **Bust endgame decisions are usually instant** (median 0.1–0.2 ms): the pre-solve already filled the cache with the answers.
- **Undo endgame decisions cost up to about 120 ms,** because there is no pre-solve: each one pays for its own exact solve, up to 40,000 states.

#### 2.5 "Without inline pre-solve": what it means for a server

| wall minus pre-solve, ms | Latest | Experimental | Last Gen | Undo engine |
|---|---:|---:|---:|---:|
| p50 | 2.9 | 3.6 | 3.2 | 5.8 (no pre-solve) |
| p95 | 44.2 | 43.7 | 45.0 | 64.4 |
| p99 | 74.7 | 73.1 | 88.6 | 92.8 |
| max | 137.3 | 129.1 | 143.1 | 121.3 |
| sum of pre-solve time per game, mean / max | 3,873 / 8,475 | 3,751 / 10,511 | 6,103 / 13,865 | 0 |

Source: each profile → `decisions.all.wallMinusPonderMs`, `perGame[].ponderMs`.

- **Confirmed:** the move itself is chosen in at most 129–143 ms. The seconds-long waits are the pre-solve, which `chooseForSimulation` runs inline **after** it has chosen the move, to prepare for the next card (README "Ponder, for bust latency").
- **What "answer first, pre-solve after" would mean (inference, not measured):**
  - The user would get the move within about 150 ms on an M1 core.
  - The CPU work stays the same. The 3.8–6.1 s of pre-solve per bust game (means above) still has to run, so server capacity does not improve.
  - On one M1 core the pre-solve took up to 4.3–5.4 s, while the assumed think time is 2 s per card. If the next card arrives before the pre-solve finishes, the server must either wait (the delay moves to the next card) or decide without it. Decisions are identical to the benchmarked engine only if the pre-solve finishes first (README).
  - **The audit's API prototype does not do this.** Its workers call the same inline path (`server/worker.ts`, `decide`), so every load-test latency below includes the pre-solve.

#### 2.6 Total engine time per game

| per game (25 games) | Latest | Experimental | Last Gen | Undo engine |
|---|---:|---:|---:|---:|
| **wall mean** ms | 4,469.8 | 4,347.1 | 6,720.6 | 855.3 |
| **wall max** ms | 9,390.4 | 11,291.6 | 14,694.8 | 1,162.7 |
| wall min ms | 497.5 | 494.0 | 749.5 | 290.8 |
| **CPU mean** ms | 4,456.2 | 4,341.8 | 6,710.7 | 865.1 |
| **CPU max** ms | 9,226.8 | 11,264.8 | 14,667.6 | 1,168.4 |
| pre-solve share of total wall time (auditor arithmetic) | 86.7 % | 86.3 % | 90.8 % | 0 % |
| wall without pre-solve, mean per game (auditor arithmetic) | 596.5 | 596.4 | 617.8 | 855.3 |

Source: each profile → `perGame[]`. Pre-solve share = sum of `perGame[].ponderMs` / sum of `perGame[].wallMs` (e.g. Latest 96,833.6 / 111,746.1). Without pre-solve = (sum of `perGame[].wallMs` − sum of `perGame[].ponderMs`) / 25, on the same basis as the other rows. The per-game wall includes about 2 ms per game of overhead outside the decisions (auditor arithmetic: Latest (111,746.1 − 111,702.4) / 25 = 1.7 ms, using `decisions.all.wallMs.sum`).

- **Bust games vary a lot.** In 9 of 25 Latest games the pre-solve cost under 1.2 s in total; in the other 16 it cost 2.9–8.5 s (`perGame[].ponderMs`). Why some endgames are cheap was not analysed here.
- **Last Gen costs about 1.5 times as much CPU per game as Latest** (auditor arithmetic: 6,710.7 / 4,456.2 = 1.51). Almost all of the difference is pre-solve time.
- **An interactive game lasts much longer than its engine time.** At the assumed 2 s per card, 52 cards take at least 102 s of the user's time (51 waits × 2 s) against 0.3–14.7 s of engine time.

#### 2.7 Cold vs warm

| ms | Latest | Experimental | Last Gen | Undo engine |
|---|---:|---:|---:|---:|
| **cold**: first decision with more than one legal move, in a fresh process | 44.3 | 41.9 | 39.5 | 25.6 |
| **warm**: median of later searched decisions | 6.7 | 6.3 | 6.6 | 8.7 |
| warm: median within 5 cards of the cold one, same phase | 12.7 | 12.5 | 13.0 | 25.3 |
| cold ÷ warm same-phase (auditor arithmetic) | 3.5× | 3.3× | 3.1× | 1.0× |
| first decision of each game (one legal move, no search) | 0.001–0.19 | 0.001–0.11 | 0.001–0.09 | 0.006–0.17 |

Source: each profile → `startup.coldFirstSearchedDecision.ms`, `warmMedianSearchedDecisionMs`, `warmMedianSearchedSamePhaseMs`, `firstDecisionPerGameMs`.

- **The cold penalty is about 27–32 ms for the bust engines and none for the Undo engine, once per process** (auditor arithmetic: cold − warm same-phase). It covers JIT compilation and first touches of tables and cache pages (`startup.coldWarmNote`). The API prototype runs no warm-up decision (no warm-up code in `api.ts` or `worker.ts`; responses carry `coldEngine`). So the penalty is paid by the first searched request on each worker, about 30 ms, unless a warm-up decision is added at start. It is small either way.
- **Cold vs warm cache across games** cannot be separated from deck-to-deck variation in these 25 games. The cache's effect on *moves* is measured in §4.6.

#### 2.8 Slowest states and why

| engine | game, card | cards left | wall ms | of which pre-solve ms | decision without pre-solve ms | position key |
|---|---|---:|---:|---:|---:|---|
| Latest | game 3, card 41 | 12 | 4,320.9 | 4,188.2 | 132.7 | `[15/2,10/1,10/1,9/1] card T n12` |
| Latest | game 3, card 40 | 13 | 4,289.0 | 4,286.4 | 2.5 | `[15/2,10/1,10/1,-] card 9 n13` |
| Latest | game 21, card 40 | 13 | 4,151.9 | 4,151.6 | 0.3 | `[13/3,-,14/2,11s/1] card T n13` |
| Experimental | game 3, card 40 | 13 | 4,491.4 | 4,472.0 | 19.4 | `[15/2,10/1,10/1,-] card 9 n13` |
| Experimental | game 21, card 40 | 13 | 4,122.1 | 4,108.8 | 13.4 | `[5/1,8/2,14/2,11s/1] card T n13` |
| Experimental | game 21, card 41 | 12 | 4,084.9 | 3,978.1 | 106.8 | `[5/1,8/2,14/2,-] card 8 n12` |
| Last Gen | game 3, card 40 | 13 | 5,361.0 | 5,358.5 | 2.5 | `[15/2,10/1,10/1,-] card 9 n13` |
| Last Gen | game 24, card 40 | 13 | 4,912.3 | 4,853.7 | 58.6 | `[8/1,16/2,-,14/3] card T n13` |
| Last Gen | game 18, card 40 | 13 | 4,826.1 | 4,814.8 | 11.3 | `[11s/1,16/2,9/1,15/2] card T n13` |
| Undo engine | game 23, card 42 | 11 | 121.3 | 0 | 121.3 | `[16/2,-,10/1,11/2] card 4 n11` |
| Undo engine | game 7, card 41 | 12 | 111.8 | 0 | 111.8 | `[7/1,8/3,11s/1,-] card 5 n12` |
| Undo engine | game 10, card 41 | 12 | 107.9 | 0 | 107.9 | `[2/1,18/2,16/2,-] card 2 n12` |

Source: each profile → `slowest[]` (top 3 of 10 shown; "card 40" = `idx` 39, 0-based; "cards left" = `cardsRemaining`, counting the card being decided; the full state is stored in `slowest[].state`). Game numbers are 0-based (§1.2). Decision without pre-solve = wall − pre-solve, computed from the unrounded values (auditor arithmetic).

- **Bust engines (confirmed).** All 30 listed slowest bust decisions (10 per engine) are at card 40 or 41, with 13 or 12 cards left. In each of them, at least 96 % of the time was the inline pre-solve of up to 2,000,000 endgame states. The same position (game 3, card 40) was among the slowest for all three bust engines.
- **Undo engine (likely).** Its 10 slowest decisions are at 11 or 12 cards left, with no pre-solve. In 53 of 253 endgame decisions the exact solve did not finish within its 40,000-state budget, so the regular search ran as well (P-Undo → `perGame[].endgame`: 253 decisions, 200 solved). Per-decision reasons were not recorded in the profile, so for the Undo engine this mechanism stays **likely**. The budget mechanism is confirmed only for the bust engines: L12-low and L11-low are bust-rules positions ("(Triumph rules)" in `stress/STRESS.md`), run by Latest, Experimental and Last Gen's HEAD copy; the stress run's slowest-decision table has no Undo-engine row (report section 04, §3).
- **In two curated low-card positions, the endgame was expensive (bust engines, loaded machine).** In L12-low and L11-low, even the 2,000,000-state pre-solve ran out of budget, after 6,433–8,766 ms. The move then came from the regular search (`stress/STRESS.md`, "Warm re-runs"). Whether low-card remainders are generally the expensive ones was **not measured**: some ten-heavy regression positions needed 333,894–1,641,426 states (report section 04, §3.2: "not a general rule"). How often this happens in real games was not measured either.
- **The budgets cap the number of states, not the time.** The pre-solve stops at 2,000,000 states and each decision's exact solve at 40,000 new states (`ENGINE_MANIFEST.json` → `search.endgame`). Time per state still depends on the position and the machine, and an unfinished exact solve adds the regular search. In the curated stress positions, a single pre-solve took up to 8.8 s (loaded machine; `stress/STRESS.md` line 78), longer than any decision in these profiles (max pre-solve 5,358.5 ms, P-LastGen `slowest[0]`).

#### 2.9 Profiled engine decisions equal the benchmark

| engine | games compared | decisions compared | equal |
|---|---:|---:|---|
| Latest | 4 (smoke decks 0–3) | 208 | all equal |
| Experimental | 4 | 208 | all equal |
| Last Gen (HEAD copy) | 4 | 208 | all equal |
| Undo engine | 4 | 208 | all equal |

Source: each profile → `replayCheck.rows` (each 52 compared, `firstDiff: null`) against `replays/smoke/...`. Only decks 0–3 are comparable, because benchmark worker 0 played those four from an empty cache (`replayCheck.assumption`). For Undo, `blitz-equivalence.json` also shows the server's step function equal to `simulateBlitzGame` on decks 15 and 3, with traces on and off (`allEqual: true`; deck 15 includes a real Undo recovery).

This check ran inside `profile.ts` (one process), not through the API server (`api.ts` and `worker.ts`). The API path was compared with solo replays in fresh worker threads (§4.6). In the API, each 1-user game on smoke deck 0 (Latest in four runs, Last Gen in two) matched its solo replay and scored 8,650. That is the same score as the profile (`perGame[0].score`) and the benchmark (`replays/smoke/bust/optimal.jsonl` and `optimal6.jsonl`, index 0). Source: LT → `levels[0].isolation.cacheDecisionDifferences.rows[0]` (`firstDiff: null`, `finalScoreServer`).

---

### 3. All engines in one process, and total deployed memory

#### 3.1 Combined footprint (one process, one thread)

| step | RSS MB | JS heap used MB | typed arrays MB | build ms |
|---|---:|---:|---:|---:|
| after importing modules | 64.5 | 13.0 | 0.4 | – |
| + Latest loaded | 96.5 | 11.4 | 35.8 | 12.4 |
| + Experimental loaded | 96.5 | 11.5 | 39.3 | 0.5 |
| + Last Gen loaded | 126.7 | 12.5 | 74.8 | 5.7 |
| + Undo engine loaded (**all four loaded**) | **159.3** | 12.0 | 110.4 | 9.0 |
| after one Latest game | 181.2 | 20.8 | 111.0 | – |
| after one Experimental game | 184.7 | 18.0 | 110.9 | – |
| after one Last Gen game | 190.5 | 18.0 | 111.4 | – |
| after one Undo game (**peak**) | **197.8** | 21.7 | 112.0 | – |

Source: FP → `memory.afterImport`, `afterEachLoad[]`, `afterGames[]`, `peakRssMB`.

**Which engines share a cache (confirmed, FP → `endgameSolvers`):**

| endgame cache (32 MiB each) | used by | entries filled after the test |
|---|---|---:|
| 1 | Latest **and** Experimental | 1,045,095 |
| 2 | Last Gen | 981,636 |
| 3 | Undo engine | 57,814 |

- **Three caches, not four.** There is one cache per combination of rules and endgame objective (README "Cache dependence"). Latest and Experimental use the same rules and objective, so loading Experimental after Latest added almost no RSS (+0.05 MB) and 3.5 MB of typed arrays. Last Gen (no 9,000 target) and the Undo engine (Blitz rules) each add their own 32 MiB cache.
- **Loading all four engines took 27.5 ms in total** (auditor arithmetic: 12.414 + 0.457 + 5.657 + 8.951).
- **Combined footprint measured with HEAD's copy `optimal6` only** (FP → `engines` = `optimal`, `optimal@m=maze-lin-v1c`, `optimal6`, `blitz`). With the historical `optimal-6@6c036de` build, which runs from a separate source tree (the 6c036de worktree), it was **not measured**, in the same process or a second one.

#### 3.2 The API server under load, by number of workers

Every worker preloads all four engines, so it holds three 32 MiB caches plus its own JavaScript heap.

| workers | levels measured | RSS when ready, MB | peak RSS sampled, MB | server `maxRSS`, MB | heap per worker, MB |
|---:|---:|---:|---:|---:|---:|
| 2 | 21 | 298–309 | 309–390 | 309–390 | 11.2–22.1 |
| 4 | 4 | 442–530 | 465–587 | 519–587 | 11.1–14.8 |
| 7 | 8 | 491–720 | 570–788 | 589–792 | 11.0–22.2 |

Source: all LT files → `levels[].serverReady.rssMB`, `serverRss.peakMB`, `serverMetrics.maxRssMB`, `serverMetrics.workers[].heapUsedMB`.

- **Memory depends far more on the number of workers than on the number of users.** Within a run, the 25-user level peaked between 23 MB lower and 122 MB higher than the 10-user level (LT mix3-burst-w2: 389.5 → 366.3 MB; LT interactive-w4: 465.0 → 586.7 MB; auditor arithmetic). The number of workers moved it by hundreds of MB. Memory per session was not measured.
- **The highest RSS of any run was 792 MB** (7 workers). The stop rule's memory limit was 6,144 MB (75 % of 8,192 MB), so memory never came close (auditor arithmetic: 792 / 8,192 = 9.7 %). The stop rule watched only the server's RSS. Machine-wide, `os.freemem()` reported 58–277 MB free at the end of the load levels (LT → `serverMetrics.memory.freeMemMB`), on an 8 GB laptop that also ran the client. Whether this was memory pressure or macOS cache accounting was not verified.
- **The same configuration showed different RSS.** With 7 workers, RSS at READY ranged from 491 to 720 MB. **Hypothesis:** macOS compresses idle memory. The caches start filled with a constant (−1), which compresses very well, so macOS may under-report what Linux would keep resident. Not verified on Linux.

#### 3.3 Total deployed memory needs

These are planning figures built from the measurements (auditor arithmetic); they were not measured on a target host.

| item | figure | how it was obtained |
|---|---:|---|
| base process (Node, tsx, code; no engine) | about 65 MB | RSS after imports, P-* and FP (64.5–64.8 MB) |
| one worker with all four engines, after a game each | about 133 MB | FP: 197.8 − 64.5 |
| one worker, highest observed share under load | about 163 MB | (390 − 65) / 2, 2-worker peak in LT mix3-burst-w2 |
| **planning figure per worker** | **about 165 MB** | rounded up from the highest observed share |
| **2-worker server** | about 395 MB | 65 + 2 × 165 (observed peak: 390) |
| **4-worker server** | about 725 MB | 65 + 4 × 165 (observed peak: 587) |
| **7-worker server** | about 1,220 MB | 65 + 7 × 165 (observed peak: 792) |

- **Add memory for the operating system, a database, a reverse proxy and TLS.** None of these were part of the test.
- **Combined footprint measured with HEAD's copy `optimal6` only; with the historical 6c036de build it was not measured.** If that build were served from a second process (inference, not measured), add at least one base process of 64.5–64.8 MB after imports (each profile → `memory.afterImport`) plus one 32 MiB endgame cache.
- **Fewer engines per worker need less memory (inference from §3.1).** A worker that serves only Latest and Experimental needs one cache instead of three, about 63 MB less (FP: Last Gen added 30.2 MB and the Undo engine 32.5 MB of RSS).
- **Keep a margin over the macOS figures.** The 4- and 7-worker peaks were below the planning line, possibly because of memory compression (§3.2). A Linux host without compression may need the full figure.

---

### 4. Concurrency

#### 4.1 Test design

- **Users.** Each simulated user plays one whole game, one card per request, starting with 1 user, then 5, 10 and 25 if the stop rule allows. Users get different smoke decks while the 25 decks of a mode last (`decksReused: false` in every level). Every level starts a fresh server.
- **Two cadences.**
  - **Interactive:** the user waits 2,000 ms after each answer before sending the next card. **This think time is ASSUMED** from the repo's Blitz time model (2.0 s per card, `BLITZ_TIME_MODEL.secondsPerCard`). It is not a measured human speed (LT → `config.thinkLabel`).
  - **Burst:** no wait at all. This is a deliberate worst case, not a realistic user.
- **Start pattern.** "Synchronized" = all users start at the same moment (`--ramp-ms 0`, the default). "Staggered" = starts spread evenly over 110 s (`--ramp-ms 110000`): user *u* starts at *u* × 110 s / users, i.e. every 4.4 s with 25 users and every 11 s with 10 users (`loadtest.ts` line 381).
- **Engine mix.**
  - Main mix: 40 % Latest, 30 % Experimental (both bust), 30 % Undo engine. At 25 users that is 10 Latest, 8 Experimental and 7 Undo games (LT → `byEngine`).
  - "mix3": Last Gen, Latest, Experimental and Undo engine, 25 % each.
  - "expfallback": 100 % "Experimental with Latest fallback" (§4.7).
- **Undo presses.** In Undo mode, a user presses Undo after placements 6, 18 and 30. When the Undo is accepted, the user re-sends the same card (README §4).
- **Timeout.** A request with no answer after 10,000 ms is a timeout, and that user's game is abandoned. This is the same 10 s threshold as the benchmark, but applied here to client-measured latency including queue wait. The benchmark's rule applies to engine time per decision, and a slow benchmark game is flagged and kept, not abandoned (BENCHMARK_METHOD.md §4).
- **Stop rule.** Stop escalating and report saturation if card-request p95 > 10 s, or (errors + timeouts) / requests > 1 %, or server RSS > 75 % of physical memory. Refused Undos (409) and the three tier probes per level (403) are expected answers, not errors (README §4).

#### 4.2 Every load-test level

Latency = client-measured, answered card requests only. Queue = waiting for a free worker. Compute = the worker's time, including the inline pre-solve. RSS = peak sampled server RSS. All times in ms, RSS in MB.

| run | users | cadence | workers | starts | decisions | decisions/s | latency p50 / p95 / p99 / max | queue p50 / p95 / max | compute p95 / max | RSS | errors | timeouts | verdict |
|---|---:|---|---:|---|---:|---:|---|---|---|---:|---:|---:|---|
| interactive-w2 | 1 | interactive (2 s) | 2 | synchronized | 52 | 0.5 | 14 / 91 / 2,243 / 3,688 | <1 / <1 / 1 | 87 / 3,684 | 326 | 0 | 0 | OK |
| interactive-w2 | 5 | interactive (2 s) | 2 | synchronized | 263 | 2.2 | 16 / 129 / 4,000 / 6,274 | <1 / 39 / 4,484 | 65 / 4,171 | 331 | 0 | 0 | OK, but queue max 4.5 s |
| interactive-w2 | 10 | interactive (2 s) | 2 | synchronized | 527 | 4.2 | 14 / 404 / 5,237 / 7,560 | <1 / 136 / 5,449 | 71 / 4,074 | 338 | 0 | 0 | OK, but queue max 5.4 s |
| interactive-w2 | 25 | interactive (2 s) | 2 | synchronized | 946 | 9.4 | 16 / 91 / 428 / 9,956 † | <1 / 61 / 8,813 | 50 / 4,338 | 331 | 0 | 24 | **SATURATED**: 24 timeouts = 2.37 % > 1 % |
| burst-w2 | 1 | burst | 2 | synchronized | 52 | 10.1 | 6 / 71 / 2,156 / 3,558 | <1 / <1 / <1 | 69 / 3,557 | 321 | 0 | 0 | OK |
| burst-w2 | 5 | burst | 2 | synchronized | 263 | 23.8 | 40 / 511 / 3,830 / 4,532 | 20 / 299 / 3,645 | 65 / 4,088 | 356 | 0 | 0 | OK, but queue max 3.6 s |
| burst-w2 | 10 | burst | 2 | synchronized | 527 | 29.9 | 68 / 1,439 / 4,598 / 6,391 | 56 / 671 / 4,862 | 73 / 4,231 | 371 | 0 | 0 | OK, but queue max 4.9 s |
| burst-w2 | 25 | burst | 2 | synchronized | 968 | 33.3 | 172 / 329 / 7,200 / 8,234 † | 157 / 301 / 7,312 | 49 / 4,142 | 368 | 0 | 24 | **SATURATED**: 24 timeouts = 2.32 % > 1 % |
| interactive-w7 | 1 | interactive (2 s) | 7 | synchronized | 52 | 0.5 | 11 / 90 / 2,206 / 3,634 | <1 / <1 / 2 | 86 / 3,630 | 597 | 0 | 0 | OK |
| interactive-w7 | 5 | interactive (2 s) | 7 | synchronized | 263 | 2.3 | 15 / 79 / 4,333 / 4,976 | <1 / <1 / <1 | 78 / 4,974 | 570 | 0 | 0 | OK |
| interactive-w7 | 10 | interactive (2 s) | 7 | synchronized | 527 | 4.6 | 9 / 116 / 3,524 / 5,583 | <1 / <1 / 100 | 103 / 5,580 | 628 | 0 | 0 | OK |
| interactive-w7 | 25 | interactive (2 s) | 7 | synchronized | 1,278 | 10.7 | 9 / 238 / 3,541 / 6,256 | <1 / 27 / 3,695 | 90 / 3,758 | 646 | 0 | 0 | OK, but queue max 3.7 s |
| burst-w7 | 1 | burst | 7 | synchronized | 52 | 16.1 | 4 / 44 / 1,353 / 2,232 | <1 / <1 / <1 | 43 / 2,231 | 604 | 0 | 0 | OK |
| burst-w7 | 5 | burst | 7 | synchronized | 263 | 41.4 | 8 / 59 / 2,452 / 2,889 | <1 / <1 / 5 | 56 / 2,888 | 718 | 0 | 0 | OK |
| burst-w7 | 10 | burst | 7 | synchronized | 527 | 71.6 | 17 / 105 / 2,099 / 3,193 | 4 / 35 / 68 | 75 / 3,191 | 718 | 0 | 0 | OK |
| burst-w7 | 25 | burst | 7 | synchronized | 1,278 | 93.2 | 54 / 1,241 / 3,546 / 6,556 | 37 / 955 / 3,152 | 92 / 3,856 | 788 | 0 | 0 | OK, but queue max 3.2 s |
| interactive-w4 | 10 | interactive (2 s) | 4 | synchronized | 527 | 4.5 | 10 / 97 / 2,108 / 2,957 | <1 / 17 / 790 | 63 / 2,947 | 465 | 0 | 0 | OK |
| interactive-w4 | 25 | interactive (2 s) | 4 | synchronized | 1,278 | 10.4 | 12 / 411 / 3,851 / 7,166 | <1 / 150 / 5,787 | 69 / 2,927 | 587 | 0 | 0 | OK, but queue max 5.8 s |
| interactive-ramp-w2 | 10 | interactive (2 s) | 2 | staggered 110 s | 527 | 2.6 | 11 / 67 / 1,791 / 2,618 | <1 / <1 / 51 | 64 / 2,615 | 311 | 0 | 0 | OK |
| interactive-ramp-w2 | 25 | interactive (2 s) | 2 | staggered 110 s | 1,278 | 6.1 | 11 / 99 / 1,978 / 2,594 | <1 / 9 / 2,016 | 63 / 2,593 | 317 | 0 | 0 | OK |
| interactive-ramp-w4 | 10 | interactive (2 s) | 4 | staggered 110 s | 527 | 2.6 | 11 / 69 / 1,797 / 2,594 | <1 / <1 / <1 | 66 / 2,592 | 543 | 0 | 0 | OK |
| interactive-ramp-w4 | 25 | interactive (2 s) | 4 | staggered 110 s | 1,278 | 6.1 | 10 / 66 / 1,937 / 2,593 | <1 / <1 / 5 | 64 / 2,592 | 548 | 0 | 0 | OK |
| mix3-interactive-w2 | 1 | interactive (2 s) | 2 | synchronized | 52 | 0.5 | 15 / 159 / 2,711 / 2,849 | <1 / <1 / <1 | 156 / 2,845 | 309 | 0 | 0 | OK |
| mix3-interactive-w2 | 5 | interactive (2 s) | 2 | synchronized | 263 | 2.2 | 17 / 103 / 2,615 / 4,135 | <1 / 37 / 2,315 | 69 / 3,086 | 352 | 0 | 0 | OK |
| mix3-interactive-w2 | 10 | interactive (2 s) | 2 | synchronized | 525 | 4.2 | 15 / 892 / 4,039 / 6,895 | <1 / 378 / 5,386 | 64 / 3,160 | 351 | 0 | 0 | OK, but queue max 5.4 s |
| mix3-interactive-w2 | 25 | interactive (2 s) | 2 | synchronized | 1,010 | 8.2 | 18 / 85 / 7,701 / 9,819 † | <1 / 63 / 9,575 | 42 / 2,937 | 348 | 0 | 22 | **SATURATED**: 22 timeouts = 2.05 % > 1 % |
| mix3-burst-w2 | 1 | burst | 2 | synchronized | 52 | 8.5 | 5 / 119 / 2,718 / 2,844 | <1 / <1 / <1 | 118 / 2,843 | 322 | 0 | 0 | OK |
| mix3-burst-w2 | 5 | burst | 2 | synchronized | 263 | 27.0 | 25 / 562 / 3,444 / 5,150 | 12 / 75 / 3,508 | 45 / 3,527 | 374 | 0 | 0 | OK, but queue max 3.5 s |
| mix3-burst-w2 | 10 | burst | 2 | synchronized | 525 | 28.9 | 45 / 2,345 / 3,942 / 4,742 | 36 / 1,286 / 3,968 | 38 / 3,328 | 390 | 0 | 0 | OK, but queue max 4.0 s |
| mix3-burst-w2 | 25 | burst | 2 | synchronized | 1,044 | 37.5 | 115 / 1,100 / 7,063 / 9,741 † | 105 / 188 / 9,439 | 33 / 2,854 | 366 | 0 | 21 | **SATURATED**: 21 timeouts = 1.90 % > 1 % |
| expfallback-burst-w2 | 1 | burst | 2 | synchronized | 52 | 9.8 | 5 / 36 / 2,401 / 4,209 | <1 / <1 / <1 | 35 / 2,206 | 330 | 0 | 0 | OK |
| expfallback-burst-w2 | 5 | burst | 2 | synchronized | 260 | 20.8 | 18 / 314 / 4,572 / 6,529 | 11 / 75 / 2,508 | 35 / 2,616 | 354 | 0 | 0 | OK |
| expfallback-burst-w2 | 10 | burst | 2 | synchronized | 455 | 29.1 | 39 / 294 / 5,960 / 9,387 † | 30 / 142 / 6,934 | 31 / 1,638 | 357 | 0 | 5 | **SATURATED**: 5 timeouts = 1.06 % > 1 % |

Source: each LT file → `levels[]`: `users`, `decisions`, `throughputDecisionsPerS`, `cardLatency.{latencyMs,queueMs,computeMs}`, `serverRss.peakMB`, `errors`, `timeouts`, `errorRate`, `stop`; `config.{cadence,workers,rampMs,mix}`. "OK" = the stop rule did not fire. The "queue max" notes are ours, added to every non-saturated level whose queue max was 3 s or more. The 4-worker and staggered runs started at 10 users.

**How to read this table:**

- **† Saturated levels look better than they were.** Latency counts answered requests only. After its first timeout a user stops, so the slowest part of each game is missing. In these levels most games were abandoned: 24 of 25, 24 of 25, 22 of 25, 21 of 25, and 5 of 10 (LT → `gamesAbandoned`).
- **Throughput in interactive mode is set by the think time, not by the server.** It cannot exceed about one decision per 2 s per user. Burst throughput comes closer to the server's limit: about 29–37 decisions/s with 2 workers at 10–25 users, where the workers were busy 83–100 % of the time (§5). With 7 workers, 93 decisions/s at 25 users is the highest rate observed, not a ceiling: the 7-worker runs never saturated (LT burst-w7 → `saturatedAt: null`). Decisions/s mixes cheap Undo decisions with bust pre-solves, so it depends on the engine mix (these mixes, this laptop).
- **The median card request took 9–18 ms in every interactive level, saturated or not** (p50 over all answered requests, not a per-user median). The trouble is in the tail: the p99 and max columns, and the queue.
- **Errors were 0 in all 33 levels;** every failure was a timeout. No worker crashed (LT → `fallbacks.workerCrashes` = 0 everywhere).

**Undo-mode requests wait behind bust pre-solves.** Undo decisions are cheap, but they share the queue:

| level | Undo latency p95 / max | Undo queue p95 / max | Undo compute max |
|---|---|---|---:|
| interactive-w2, 10 users | 384 / 5,481 | 346 / 5,449 | 147 |
| interactive-w2, 25 users † | 89 / 8,816 | 56 / 8,794 | 75 |
| burst-w2, 10 users | 1,987 / 3,923 | 1,985 / 3,902 | 139 |
| interactive-w4, 25 users | 192 / 5,789 | 174 / 5,787 | 101 |
| interactive-ramp-w4, 25 users | 67 / 99 | 0 / 1 | 96 |
| interactive-w7, 25 users | 167 / 3,701 | 149 / 3,695 | 153 |

Source: LT → `levels[].byEngine.blitz`. Undo computation never exceeded 174 ms in any level (max 173.9 ms, LT burst-w7, 10 users), yet Undo users waited up to 8.8 s. 6 of the 24 games abandoned in LT interactive-w2 at 25 users were Undo games (`gamesAbandoned[].engine`). **Inference:** a separate queue or separate workers for the Undo engine would protect its users from bust pre-solves. Not measured.

#### 4.3 Mixed workload across all three bust engines plus Undo (mix3)

- **Setup.** Last Gen, Latest, Experimental and the Undo engine at 25 % each, 2 workers, both cadences (LT mix3-interactive-w2, mix3-burst-w2).
- **Result: the same limit as the main mix.** Both cadences were OK at 1, 5 and 10 users and saturated at 25 users, with 22 and 21 timeouts. Peak RSS was 309–390 MB, similar to the main mix with 2 workers (311–371 MB), because every worker preloads all four engines anyway (LT → `serverRss.peakMB`).
- **Last Gen is the most expensive.** The main evidence is the single-thread profile: Last Gen used 1.51 times Latest's CPU per game (§2.6). The load test agrees on compute time: at 10 interactive users, Last Gen's compute p95 was 1,862 ms (max 3,160), against 34 ms (max 410) for Latest and 64 ms (max 2,125) for Experimental (LT mix3-interactive-w2 → `levels[2].byEngine[].computeMs`). Client latency is a weaker signal, because queue wait dominates it. Last Gen's latency p95 was higher at that level (1,920 vs 880 ms for Latest), but not at the others (mix3-burst-w2, 10 users: 2,348.5 vs 2,347.0 ms; mix3-interactive-w2, 25 users: 84.0 vs 84.6 ms). Each engine had only a few games per level.
- **Isolation held in the mixed load:** 0 contaminated sessions at every level (§4.5).

#### 4.4 Which engine answered

In all 30 levels without fallback, every decision was answered by the engine the session asked for: the server's counts per answering engine equal its counts per requested engine (LT → `serverMetrics.latency.cardByAnsweredEngine` vs `cardBySessionEngine`). Only the fallback arm switches engines (§4.7).

#### 4.5 Session isolation, Undo and tier checks (confirmed)

The load tester checks every completed session after each level (README §4; `loadtest.ts` lines 282–311):

- the server's history for the session must contain exactly that user's requests (same cards, same Undo outcomes, same order);
- a rules-only replay of that history (no engine) must reproduce every state the user received and the final state.

| check | result over all 33 levels |
|---|---|
| sessions checked (completed games) | 271 |
| **sessions contaminated** | **0** |
| Undo sessions among them (compared in the solo replay) | 68 |
| Undo presses | 262: **201 accepted, 61 refused with 409** |
| tier probes (3 per level) | **99 of 99 refused with 403** |
| server errors (5xx or unexpected 4xx) | 0 |
| worker crashes | 0 |

Source: LT → `levels[].isolation.contamination`, `undo`, `tierProbes`, `errors`, `fallbacks.workerCrashes`; totals are auditor arithmetic over the 10 files.

- **Undo in one session did not affect another.** In the 271 completed sessions, each accepted or refused Undo was replayed with the rules alone and gave the same outcome and the same state the user saw. A refusal (409) is the rules' answer when the last action was not a plain placement (after a clear, a bust or the last card; README "Undo semantics").
- **Not all 262 presses were in strictly checked sessions.** 74 presses fell in the four saturated 25-user levels (19 + 19 + 18 + 18; LT interactive-w2, burst-w2, mix3-interactive-w2, mix3-burst-w2 → `levels[3].undo.pressed`). Only 2 Undo sessions completed in those levels (1, 1, 0, 0). So most of those presses belong to abandoned sessions. Those are excluded from the strict check; their only reported problem is the N+1 pattern described below.
- **The design keeps game state out of shared memory.** Sessions live in the main thread. Each request carries a copy of the state to a worker, and workers store no session data, only search caches (`server/worker.ts` header). One request per session at a time is enforced with 409. The load test never sent two requests for the same session at once, so that guard was not exercised.
- **Abandoned sessions are excluded from the strict check, for a known reason.** 96 sessions were abandoned after a timeout. For 75 of them the tool lists "problems", and every one is the same pair: "history has N+1 events, the user made N answered requests" and the final state that follows from it. The server finished the timed-out request after the client had stopped waiting. No other problem type appears (LT → `isolation.contamination.problems`).
- **Tier probes.** Each level sent three requests that must fail: tier `lastgen` asking for Latest, tier `latest` asking for Experimental, and no tier asking for the Undo engine. All 99 got 403. **Limitation:** in the prototype the tier comes from a request header (`X-Tier`) that the client sets. This tests the server's tier-to-engine table only, **not authentication**. A real server must take the tier from the logged-in account (PRIVACY_AND_API.md).

#### 4.6 Cache dependence: same game, different (legal) move

**What was measured.** After each level, every completed session's request script was replayed alone in a fresh worker thread, with empty caches. The tool counts the first decision where the server's move differs from the solo replay (README "Cache dependence of decisions"; `loadtest.ts` lines 22–28).

| | result |
|---|---:|
| sessions compared | 271 |
| sessions with at least one different move | **37 (13.7 %)** |
| · bust sessions | 37 of 203 (18.2 %) |
| · Undo sessions | 0 of 68 |
| decisions compared (up to and including each first difference) | 13,616 |
| differing decisions as a share of those compared | 37 (0.27 %) |
| where the first difference happened | cards 41–44, i.e. 12 to 9 cards left (all inside the exact-endgame window) |
| control: the first completed session of each level replayed solo a second time (33 re-runs) | identical in all 33 |
| final score, server − solo replay, in the 37 sessions | 16 higher, 19 lower, 2 equal; from −750 to +1,000 |

Source: LT → `levels[].isolation.cacheDecisionDifferences` (`sessionsDiverged`, `decisionsCompared`, `decisionsDiffering`, `referenceDeterministic`, `rows[].firstDiff`, `rows[].workersUsed`, `finalScoreServer`, `finalScoreReference`). Totals and shares are auditor arithmetic. `referenceDeterministic` is one control re-run of the first session per level (README, load-test JSON table).

- **Read the session share, not the decision share.** Counting stops at the first difference, because later positions are no longer the same. So 0.27 % understates the effect.
- **The session share varies widely by level.** The pooled 18 % mixes 1-user levels, where no other user exists (0 by construction), with busy levels, and counts completed sessions only. By level, bust sessions with a different move ranged from 0 % to 43 %: for example 3 of 7 in interactive-w2 at 10 users (43 %) and 1 of 18 in interactive-ramp-w2 at 25 users (6 %) (auditor arithmetic over `rows[]` per level). Each level ran on a fresh server for at most about 3.5 minutes (longest level 208.9 s, LT interactive-ramp-w2 → `levels[1].wallS`). Over hours of traffic the share was not measured.
- **Why it happens: most likely mechanism (supported by the code and the README; not confirmed case by case):**
  - Each worker keeps one exact-endgame cache, shared by every session on that worker, and by Latest and Experimental together.
  - Each decision's exact-solve budget (40,000 states) counts only states **not** already in the cache.
  - So whether a 12-card endgame is solved exactly in time depends on what other sessions computed before, and on which entries were overwritten. If it is not solved, the regular search picks the move.
  - The per-case evidence (whether the exact solve finished in one run and not in the other) was not recorded; `rows[].what` gives only the two moves.
  - The control re-runs (one session per level) were identical every time, so the solo replay itself is not random.
  - A possible contributor: under shared dispatch, every bust session in a multi-user level was served by two or more workers (196 of 196, including all 37 that differed: 17 by 2 workers, 3 by 3, 7 by 4, 1 by 5, 1 by 6, 8 by 7; `rows[].workersUsed`). A session's own pre-solve could therefore sit in another worker's cache. Because no session stayed on one worker, this effect cannot be separated here.
- **This is not data leakage (confirmed from the code).** A cache entry is the exact value of an abstract endgame position. Its key is built from the sorted columns, the remaining card **counts**, the streak, busts, holds and the distance to the target (`need`) (`src/engine/endgameSolver.ts`, lines 82–87 and 331–333). It holds no deck order, no session ID and no user data. The values are the same whoever computed them; only the time saved differs. Every served move was legal: the rules replay found 0 contaminated sessions.
- **What it means for the product.** Two customers playing the same deck can get different moves and different scores, depending on server traffic. Here the score differences ran both ways. The 37 cases come from only 10 deck-and-engine pairs, repeated across runs, so they say nothing about average quality.
- **Options (none measured):**
  - **Removes the dependence:** a separate cache per session, or a fresh one for each session (about 32 MiB per active bust session; inference). Only this would give the same moves as a solo replay (inference).
  - **Only reduces it:** keeping a session on one worker (`--dispatch sticky` exists in `api.ts` but was not load-tested). Other sessions on the same worker still share and overwrite the cache.
  - **Does not isolate sessions:** clearing a worker's cache at each new game. It is slower, and it disturbs the other games in progress on that worker.
  - Accepting it and saying so in the product.
- **Hypothesis:** the app's time-limited live search would add a second source of variation, CPU speed and load. The server measured the node-budget path only (report section 03, §5).

#### 4.7 Experimental alone vs "Experimental with Latest fallback"

**Experimental alone** (no fallback) was measured in two ways:

- **Single thread, approximately idle machine (P-Exp):** decision p50 3.9 ms, p95 51.1, p99 3,623.3, max 4,491.4; per game mean 4,347.1 ms, max 11,291.6 (§2.4, §2.6).
- **Inside the main mix** (30 % of users), 2 workers, burst cadence, from LT burst-w2 → `byEngine["optimal@m=maze-lin-v1c"]`:

  | users | Experimental decisions | latency p50 / p95 / p99 / max | queue p95 | compute max |
  |---:|---:|---|---:|---:|
  | 5 | 104 | 41 / 479 / 3,675 / 4,069 | 245 | 3,623 |
  | 10 | 156 | 66 / 1,122 / 5,372 / 6,331 | 531 | 4,231 |
  | 25 † | 319 | 172 / 326 / 7,304 / 8,234 | 302 | 4,142 |

  No load test ran Experimental-only sessions without fallback.

**Experimental with Latest fallback** (LT expfallback-burst-w2): 100 % `experimental-with-fallback` sessions, 2 workers, burst cadence, `--fallback-ms 2000`. The 2,000 ms clock starts when a worker **starts** the Experimental decision (`--fallback-basis compute`, the default). The 2,000 ms value was chosen for the test; it is not a product setting.

| users | decisions answered by the server | fallbacks triggered | answered by Latest | share answered by Latest | Latest-answered latency p50 / max (server) | late Experimental answers discarded | client timeouts | verdict |
|---:|---:|---:|---:|---:|---|---:|---:|---|
| 1 | 52 | 1 | 1 | 1.9 % | 4,209 / 4,209 | 1 | 0 | OK |
| 5 | 260 | 4 | 4 | 1.5 % | 4,625 / 6,528 | 4 | 0 | OK |
| 10 | 459 | 6 | 5 | 1.1 % | 10,385 / 12,663 | 6 | 5 | **SATURATED** (1.06 % > 1 %) |
| 25 | not run (stop rule) | | | | | | | |

Source: LT expfallback-burst-w2 → `levels[].serverMetrics.counters` (`fallbackTimeout`, `fallbackLateDiscarded`, `fallbackError` = 0), `serverMetrics.latency.cardByAnsweredEngine`; shares are auditor arithmetic (Latest-answered / answered). At 10 users, 6 fallbacks were triggered but only 5 Latest answers were recorded; the sixth had probably not finished when the server's metrics were read at the end of the level (inference).

- **The fallback fires on the normal pre-solve decisions, not on failures.** Experimental's heavy pre-solves took about 2–4.5 s: 3.8–4.5 s single-thread in the profile (the 10 slowest, P-Exp → `slowest[].ponderMs` 3,759–4,472; §2.8) and about 2.2 s in this run's 1-user fallback event (auditor arithmetic below). Both are longer than the 2,000 ms deadline. There were 0 engine errors.
- **The abandoned Experimental search keeps running (confirmed from the code: `api.ts` header; README §3).** Latest then starts a second search on any free worker (at 1 user, the other worker).
  - At 1 user, worker 1's only job was the Latest fallback: 2,206 ms. Worker 0 spent about 2,174 ms finishing the abandoned Experimental search (auditor arithmetic: worker 0 busy time 3,230.1 ms − 1,055.7 ms spent on the 51 answered Experimental decisions; `serverMetrics.workers[].busyMs`, `cardByAnsweredEngine`).
  - So that decision used about twice the CPU. The user got Latest's answer after 4,209 ms. Experimental alone would probably have answered after about 2.2 s (inference from the 2,174 ms). The abandoned search ran only about 174 ms past the deadline (auditor arithmetic: 2,174 − 2,000), so its extra occupancy was small at 1 user. At 10 users it was not measured.
- **Where a fallback answer's time goes at 10 users.** Latest-answered requests took 10,385 ms at the median (max 12,663). The parts: the 2,000 ms deadline; then waiting in the queue for a free worker (median 5,257 ms, max 5,740); then Latest's own decision with its pre-solve (median 2,431 ms). Queue wait was the largest part (LT expfallback-burst-w2 → `levels[2].serverMetrics.latency.cardByAnsweredEngine.optimal`: `totalMs`, `queueMs`, `computeMs`). Medians of the parts need not add up to the median total.
- **Why it saturated at 10 users with 2 workers.** Every fallback adds a second multi-second search (Latest's), and for a while occupies two workers, at the moment when work is already piling up. **Caveat:** this arm was 100 % bust sessions, while the main mix had 30 % cheap Undo sessions, and it ran later, in the faster period (§1.4). So the earlier saturation is not attributable to the fallback alone. The mechanism is confirmed; its exact share is not measured.
- **Inference:** a fallback that waits less time than a normal pre-solve adds load and delay. If a fallback is kept, its deadline must be longer than the normal pre-solve, or the pre-solve must leave the response path (§2.5). Neither was tested.
- The scores of the fallback games were not evaluated. Fallbacks are counted and labelled in the API's metrics (`fallbackTimeout`, `fallbackLateDiscarded`) and in every response (`timing.answeredBy`, `timing.fallback`).

---

### 5. The bottleneck: users reaching the pre-solve together

**Mechanism (confirmed):**

1. A bust game spends 86–91 % of its engine time in the pre-solve, and the slowest pre-solves fall at card 40 and 41, i.e. 13 and 12 cards left (§2.6, §2.8). One heavy pre-solve uses one core for about 2–5 s on an M1. The engine attempts a pre-solve after every decision from 13 cards left onward (`src/engine/strategyEngineV2.ts`, `ponder()`, lines 1310–1317); most later ones are cheap because the cache already holds the answers.
   - The 30 slowest bust decisions listed in §2.8 were all at 13 and 12 cards left, so many games plausibly have one or two heavy pre-solves there (inference). Some games have three or more (confirmed by arithmetic): in 1 Experimental and 5 Last Gen games, the game's pre-solve total exceeds twice the largest single pre-solve of the whole profile (auditor arithmetic over `perGame[].ponderMs` vs `decisions.all.ponderMs.max`; for example Last Gen game 24: 13,864.5 > 2 × 5,358.5 = 10,717 ms; Experimental game 21: 10,510.9 > 2 × 4,472.0 = 8,944 ms). Latest: 0 such games.
   - Pre-solve time at 12 or fewer cards left is large: Last Gen 73,142 ms of 152,571 ms in total, Latest 34,893 of 96,834, Experimental 33,201 of 93,767 (each profile → `decisions.byPhase.endgame.ponderMs.sum`, `decisions.all.ponderMs.sum`).
   - The profile does not list every decision, so the exact count per game is not known.
2. Users who start together play at the same pace, so they reach card 40 within a short time of each other.
3. Each worker handles one decision at a time. With W workers, the (W+1)-th user to reach the pre-solve waits for a free worker. Undo users wait in the same queue (§4.2).

**Evidence that the timeouts happened at the pre-solve (confirmed).** In the five saturated levels, the tool recorded where 75 abandoned sessions stopped. The server had answered 38–44 requests before the request that timed out (LT → `isolation.contamination.problems`, "the user made N answered requests"). In the main mix with 2 interactive workers at 25 users, 13 of 18 stopped after 39 answers and 5 after 40, i.e. the 40th or 41st card timed out. For Undo games, the count includes Undo presses, so the card number is approximate.

**Synchronized vs staggered, 2 and 4 workers, interactive (2 s, ASSUMED think time), main mix:**

| workers | users | starts | run start (local) | timeouts | latency p95 | p99 | max | queue p95 | queue max | compute max | workers busy, % of level time |
|---:|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| 2 | 10 | synchronized | 15:04 | 0 | 404 | 5,237 | 7,560 | 136 | 5,449 | 4,074 | 14–16 |
| 2 | 10 | staggered 110 s | 15:38 | 0 | 67 | 1,791 | 2,618 | <1 | 51 | 2,615 | 0–12 |
| 2 | 25 | synchronized | 15:04 | **24** | 91 † | 428 † | 9,956 † | 61 | 8,813 | 4,338 | 25–29 |
| 2 | 25 | staggered 110 s | 15:38 | **0** | 99 | 1,978 | 2,594 | 9 | 2,016 | 2,593 | 9–19 |
| 4 | 10 | synchronized | 15:46 | 0 | 97 | 2,108 | 2,957 | 17 | 790 | 2,947 | 5–7 |
| 4 | 10 | staggered 110 s | 15:50 | 0 | 69 | 1,797 | 2,594 | <1 | <1 | 2,592 | 0–12 |
| 4 | 25 | synchronized | 15:46 | **0** | 411 | 3,851 | 7,166 | 150 | 5,787 | 2,927 | 13–16 |
| 4 | 25 | staggered 110 s | 15:50 | **0** | 66 | 1,937 | 2,593 | <1 | 5 | 2,592 | 0–22 |
| 7 | 25 | synchronized | 15:15 | 0 | 238 | 3,541 | 6,256 | 27 | 3,695 | 3,758 | 7–15 |

Source: LT interactive-w2, interactive-ramp-w2, interactive-w4, interactive-ramp-w4, interactive-w7 → `levels[]`; run start = `generatedAt` converted to local time (UTC−4). All times in ms. Workers busy = each worker's `serverMetrics.workers[].busyMs` / the level's `wallS` (auditor arithmetic; range over the workers). For comparison, in the burst levels with 2 workers at 10 and 25 users the workers were busy 83–100 % (LT burst-w2, mix3-burst-w2, expfallback-burst-w2).

- **Staggering removed the queue.** With starts spread over 110 s, queue delay stayed at or under 51 ms at 10 users and 2.0 s at worst at 25 users. The slowest answer, about 2.6 s, is one pre-solve with no waiting.
- **More workers absorb synchronized arrivals.** With 4 workers, 25 synchronized users had no timeouts, but the queue still reached 5.8 s. With 7 workers (oversubscribed), the queue reached 3.7 s.
- **The limit was worker slots at the peak, not average CPU.** In the synchronized interactive levels, each worker was busy only 5–29 % of the level on average, yet the queue reached seconds when users arrived at the pre-solve together. A host sized on average CPU use would be too small.
- **Fairness of the comparison.** The 4-worker pair ran 4 minutes apart with similar compute maxima (2,947 vs 2,592 ms), so it is a fair comparison. The 2-worker synchronized run started at 15:04, in the slower period (compute max 4,074 vs 2,615 ms; §1.4). So part of the 2-worker difference may be machine speed.
  - The removed queue (5,449 → 51 ms at 10 users) is much larger than that drift.
  - The timeouts (24 → 0 at 25 users) are a threshold count, and a speed difference of 1.67 times (auditor arithmetic: compute max 4,337.7 / 2,592.5 at 25 users) could by itself move many requests under 10 s. Evidence that synchronized starts with 2 workers saturate even in the faster period: LT mix3-interactive-w2 at 25 users (15:26, compute max 2,937.2 ms) still had 22 timeouts. That run had a different mix (25 % each of Last Gen, Latest, Experimental and Undo), so it is supporting evidence, not a like-for-like test.
- **The 4-worker synchronized result was measured in the faster period.** Its compute max at 25 users was 2,926.7 ms, against 4,337.7 ms for 2 workers at 15:04 (ratio 1.48). Scaled by that ratio, its slowest answer of 7,165.6 ms would be about 10.6 s, above the 10 s timeout (auditor arithmetic; a rough scaling, not a measurement). Before choosing a worker count, re-run 2 and 4 workers with synchronized starts back to back on the target host.
- **Real arrival patterns are unknown.** The staggered runs used perfectly even spacing (`loadtest.ts` line 381: user *u* waits *u* × 110 s / users), which is a best case for queueing. Independent customers arrive at random times and sometimes cluster, so they fall between the staggered and the synchronized case. Random arrivals were not measured. A scheduled event, such as a tournament or a daily challenge, would look like the synchronized case (inference).

**The stop rule was respected (confirmed):**

- Every run stopped escalating at its saturated level. The fallback arm stopped at 10 users; its 25-user level never ran (LT expfallback-burst-w2 → `config.levels` [1, 5, 10, 25] vs 3 levels recorded). The other saturated runs saturated at 25 users, their last planned level.
- No crash. 0 worker crashes and 0 server errors in all 33 levels. Server RSS stayed at or under 792 MB, against the 6,144 MB limit. All 12 commands in the two run scripts (5 profile and footprint commands, 7 load-test runs) ended with exit code 0 (`server/results/runAll.out`, `runExtra.out`). The three later runs (4 workers, staggered) are not in a script; they wrote complete results and summary lines (`.log` files).

**Confirmed on this laptop:** at 25 users with 2 workers, memory did not limit the server (RSS stayed under 400 MB). The limit was the number of workers free when several users reached the pre-solve together; each worker is a single CPU-bound thread. **Hypothesis:** the same holds on a cloud host, with capacity scaling with the speed of one vCPU compared with one M1 core. That speed was not measured.

---

### 6. Numbers for the hosting estimate

| per game, M1 core, single thread | Latest | Experimental | Last Gen | Undo engine | source |
|---|---:|---:|---:|---:|---|
| engine decisions per game (profile; Undo presses not included) | 52 | 52 | 52 | 50.4 on average | `decisions.count` / 25 |
| CPU seconds, mean | 4.46 | 4.34 | 6.71 | 0.87 | §2.6 |
| CPU seconds, max | 9.23 | 11.26 | 14.67 | 1.17 | §2.6 |
| of which pre-solve, mean | 3.87 | 3.75 | 6.10 | 0 | §2.5 |
| slowest single decision in 25 smoke games (s) | 4.32 | 4.49 | 5.36 | 0.12 | §2.4 |
| curated stress positions: single pre-solve (s), loaded machine | up to 7.16 | shares Latest's pre-solve | up to 8.77 | no pre-solve | §2.8; `stress/STRESS.md` line 78 |
| load test: full Undo game with 3 presses (ASSUMED press pattern) | | | | 55 engine decisions + 3 Undo requests | LT 5-user levels → `rows[].decisionsCompared` for `undo-smoke-0000`; 263 = 4 × 52 + 55 |

| memory | figure | source |
|---|---:|---|
| one engine, one process, peak | 122–134 MB | §2.3 |
| four engines, one process, peak | 198 MB | §3.1 |
| per API worker with all four engines (planning) | about 165 MB | §3.3 |
| 2 / 4 / 7 workers, observed peak | 390 / 587 / 792 MB | §3.2 |

| concurrency on this laptop (main mix, 2 s think time, ASSUMED, not measured human speed) | result | source |
|---|---|---|
| 2 workers, synchronized starts | OK at 10 users (max 7.6 s); saturated at 25 | §4.2 |
| 2 workers, starts spread evenly over 110 s (best case) | OK at 25 users (max 2.6 s) | §5 |
| 4 workers, synchronized starts | OK at 25 users (max 7.2 s), measured in the faster period; at the earlier speed the slowest answer could exceed 10 s (§5) | §5 |
| 7 workers (oversubscribed), synchronized starts | OK at 25 users in both cadences (max 6.3–6.6 s) | §4.2 |

These figures carry the speed drift of up to about 1.8 times described in §1.4, and they assume one cloud vCPU is as fast as one M1 core, which was not measured. How often real games reach the slow stress-type pre-solves was not measured.

---

### 7. What remains unverified, and how to re-run on the target host

**Not measured or not verified:**

| item | status |
|---|---|
| speed of a real VPS or serverless vCPU compared with an M1 core | **not measured**; every latency and capacity figure depends on it |
| memory accounting on Linux (no macOS memory compression) | **not verified** (§3.2) |
| network, TLS and a reverse proxy | **not measured**; all traffic was loopback |
| database and game-history storage | **not measured**; the prototype keeps sessions in memory only |
| session expiry | **missing**: the prototype never removes a session (`api.ts` has no `sessions.delete`). Memory per session was not measured |
| authentication and membership | **not built**; the tier comes from a client-set header (§4.5) |
| load generator on a separate machine | **not done**; the client shared the server's CPU |
| long soak tests (hours or days) | **not done**; the longest level lasted 209 s, the longest profile 170 s |
| answer first, pre-solve after | **not built or measured** (§2.5) |
| the app's time-budgeted live path (28 ms per move, ×1.75 tactical, browser pre-solve of 2,500,000 states) | **not measured**; all server numbers use the node-budget simulation path |
| a pre-solve for Undo mode, as the live app does | **not measured**; the Undo engine's server cost would rise if one were added (`ENGINE_MANIFEST.json` → Undo engine `knownGap`) |
| `--dispatch sticky`, `--blitz-audit off`, `--preload` subsets | options exist in `api.ts`; **not load-tested** |
| server-side resource limits | **missing**: no queue length limit or admission control (the job queue is an unbounded array, `api.ts` line 93; no 429 or 503 answers), no server-side request deadline or cancellation (the server finished timed-out requests after the client stopped waiting, §4.5), no per-user rate limit, and no memory cap. Only the request body is capped (64 KiB, `api.ts` `MAX_BODY`). The audit's only limit was the load generator's stop rule. Recommended: a bounded queue that rejects quickly when full, and cancelling work the client has abandoned. None of this was built or tested |
| random (independent) arrivals | **not measured**; only synchronized and evenly staggered starts (§5) |
| 4 workers: burst cadence, Last Gen in the mix, the fallback arm | **not measured**. 4 workers ran only the interactive cadence with the main mix (LT interactive-w4, interactive-ramp-w4); there is no `lt-burst-w4`. mix3 (the only load test with Last Gen) and the fallback arm ran with 2 workers only |
| an Experimental-only load arm at the fallback arm's settings | **not run**, so the fallback's share of that arm's saturation is not measured (§4.7) |
| cache corruption under concurrency | **not directly tested.** Argued from the code: one endgame memo per worker thread, workers hold no session data (`server/worker.ts` header), keys are abstract positions (`src/engine/endgameSolver.ts` lines 82–87, 331–333). Supported by 0 illegal moves (rules replay) and 33 of 33 identical solo control re-runs. The 37 differing first moves (§4.6) were not checked against a fresh exact solve, so a wrong cached value is not excluded by measurement |
| the historical Last Gen build (`6c036de`) on the server | **not measured**: its profile, its footprint next to Latest and Experimental, and its load behaviour. Every server figure for Last Gen is HEAD's copy `optimal6` (§3.1) |
| the idle machine | approximately idle only; other work was likely running (§1.4) |

**Commands to re-run on the target host** (from the repository root; from `server/README.md` §1–§4, `server/runAll.sh` and `server/runExtra.sh`; COMMANDS.md §11 records the commands as run):

```sh
# 0. record the machine (runAll.sh uses macOS sysctl/pmset; on Linux use for example:)
lscpu; free -m; node -v; uptime

# 1. per-engine profiles, one at a time, nothing else running
npx tsx product-audit/server/profile.ts --mode bust --engine optimal                  --games 25 --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-latest.json
npx tsx product-audit/server/profile.ts --mode bust --engine 'optimal@m=maze-lin-v1c' --games 25 --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-experimental.json
npx tsx product-audit/server/profile.ts --mode bust --engine optimal6                 --games 25 --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-lastgen.json
npx tsx product-audit/server/profile.ts --mode undo --engine blitz                    --games 25 --decks product-audit/decks/undo-smoke-25.json --out product-audit/server/results/profile-undo-latest.json

# 2. combined footprint
npx tsx product-audit/server/footprint.ts --games 1 --out product-audit/server/results/footprint.json

# 3. load-test matrix (main mix), 2 and 7 workers - set the worker count to the host's cores
for w in 2 7; do for c in interactive burst; do
  npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence $c --workers $w --games-per-user 1 \
      --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 \
      --timeout-ms 10000 --ref-concurrency 2 --name lt-$c-w$w
done; done

# 4. mixed workload (all three bust engines + Undo) and the fallback arm
sh product-audit/server/runExtra.sh
```

The 4-worker and staggered runs are not in `runAll.sh` or `runExtra.sh`. COMMANDS.md §11 records the commands as run (the output redirect into `server/results/<name>.log` is reconstructed), as one loop over the three runs with `--ref-concurrency 2` (which affects only the solo replays after each level). Written out one per line, they match the `config` block of their result files:

```sh
npx tsx product-audit/server/loadtest.ts --users 10,25 --cadence interactive --workers 4 --games-per-user 1 \
    --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 --timeout-ms 10000 --ref-concurrency 2 --ramp-ms 0 --name lt-interactive-w4
npx tsx product-audit/server/loadtest.ts --users 10,25 --cadence interactive --workers 2 --ramp-ms 110000 --games-per-user 1 \
    --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 --timeout-ms 10000 --ref-concurrency 2 --name lt-interactive-ramp-w2
npx tsx product-audit/server/loadtest.ts --users 10,25 --cadence interactive --workers 4 --ramp-ms 110000 --games-per-user 1 \
    --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 --timeout-ms 10000 --ref-concurrency 2 --name lt-interactive-ramp-w4
```

**Notes for the target host:**

- Keep the stop rule's defaults (`--stop-p95-ms 10000 --stop-error-rate 0.01 --stop-rss-frac 0.75`) so the test stops before it overloads the host.
- To put the client on a separate machine, `loadtest.ts` accepts `--url http://<server>:<port>` and then starts no server of its own (`loadtest.ts` line 101). Start `api.ts` on the host by hand and restart it between levels to match the audit's fresh-server-per-level method. This option was not used in the audit.
- `api.ts` binds to 127.0.0.1 only. A remote client needs a tunnel or a code change; the binding was deliberately left local.
- Compare the target's single-user profile with §2 first. The ratio of the two tells how fast one vCPU is compared with the M1 core, and so how far the concurrency results transfer.
