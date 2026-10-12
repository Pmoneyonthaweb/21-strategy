I checked all six areas by reading the code, docs, result JSONs and git history. I also ran four small compute-only node one-liners (no files written, a few seconds of CPU) to test deck independence. Tags: **[V]** = verified from code, data or a one-liner; **[I]** = inference. "52 Card Bust" and "52 Card Undo" appear nowhere in the repo (git grep and grep, no hits) [V]. Mapping Bust to Triumph (STAY/Hold rules) and Undo to 21 Blitz (one-step Undo) is an inference [I].

## 0. Findings that change the benchmark plan

1. **A Blitz deck is the Triumph deck from the same seed with two ten-value cards turned into wilds [V].**
   - Both deck makeups have 52 cards, so `shuffledDeckIndices` (src/engine/cards.ts:138-153) applies the same Fisher–Yates swaps to both.
   - One-liner over VALIDATION 600,000–619,999: all 20,000 index pairs differ in exactly 2 positions, always ten (Triumph) vs wild (Blitz). My reimplementation reproduces the committed Blitz dev replay deck 600,000 exactly.
   - So the Blitz dev decks (600,000–600,399) and final decks (610,000–610,999) are near-copies of the Triumph decks the win-rate study played: pilot 600,000–600,069, Stage A 610,000–611,999 (16 engines), Stage B 612,000–619,999.
   - docs/blitz/DESIGN.md:171-173 says the opposite ("different composition → different decks … Never used before").
   - The win-rate study is untracked local work (git status `??`, no commit in `git log --all`).
   - Training is coupled the same way [I]: blitz-lin-v1 and streak-full-v2 were both trained by scripts/train.ts at iteration 1 from the same TRAIN-derived stream, so their training decks match if the thread counts matched. Thread counts are not recorded.
2. **Every seeded stream is a 32-bit seed space (mulberry32 seeded by a 32-bit `deriveSeed`, cards.ts:118-135), and different streams do collide [V].**
   - Collisions with the ~623k training-stream seeds found by one-liner: VALIDATION 634,333 (= train.ts it3 t3 g4266), 657,399, 694,867, 695,313.
   - sim-results/optimal/NOTES.md:19 records another: an old phase-3 training deck equals TEST 111,376.
   - None of the six maze deck sets hits those streams. None of VALIDATION 600,000–619,999 does either.
   - I could not reproduce winrate-study/PLAN.md:18 ("collisions only start at 627,622"); with my stream set the first hit is 634,333.
3. **Benchmark results depend on the thread partition and shard boundaries [V].** Each worker keeps one searcher for its whole block of games. The 32 MiB endgame memo carries across games, and the per-decision solver budget counts memo misses.
   - Sources: pairedBenchmark.ts:143, NOTES.md:40-41; compare.ts:24 refuses mismatched thread counts.
   - The thread-split test (src/tests/simulator.test.ts:91-102) only covers the fast, greedy and random policies.
4. **The Blitz benchmark does not model the between-card endgame pre-solve [V].**
   - `simulateBlitzGame` decides through `rootValuesForSimulation` + `pickBest` (blitzPlanning.ts:295-312). The 2,000,000-state pre-solve runs only inside `chooseForSimulation` (strategyEngineV2.ts:1249-1257, 1310-1318).
   - Blitz endgame solves therefore get 40,000 new states per decision. The live Blitz worker gets a 2.5 M-state budget per position (strategyEngineV2.ts:498, 509-512).
   - [I] This probably explains part of the speed gap: Blitz base 264 s per 1,000 decks on 3 threads vs Triumph `optimal` ≈ 990 s per 1,000 on 4 threads (final4 shard: 248 s per 250 decks).
5. **Tool coverage by mode [V]:**
   - Triumph only: `pairedBenchmark` (REAL_RULES = GAME_RULES, scripts/engines.ts:561), `verifyReplays` (verifyReplays.ts:18-37), `compare.ts`, `liveLatency`, `maze/latency.ts`.
   - Blitz: `blitzBenchmark` has no `--decks`/`--set` (VALIDATION is hard-coded, blitzBenchmark.ts:63-68) and one engine configuration with only a `--model` override. Its output JSON has no threads or machine (key list read from final-1000.json).
   - So three tiers × a fresh deck file can't be run for Blitz without code changes.
6. **The live Blitz undo-recovery planner has no time limit [V code; size of risk I].**
   - Path: gameStore.ts:377 → 591-602 → `planUndoRecoveryLive` (strategyEngineV2Live.ts:136-152) → `rootValuesForSimulation` with `OPTIMAL_LIVE_SEARCH` (nodeBudget Infinity, strategyEngineV2.ts:296; endgame maxExpanded Infinity, 316).
   - That means no deadline or node limit, and an uncapped exact solve inside 12 cards. It runs on the input path for forced busts (0.6–0.7 times per game, HANDOFF.md:89).
   - No latency script measures it.

## 1. scripts/pairedBenchmark.ts

**Flags [V]** (lines 19-31; `arg()` is simulate.ts:42-45):

| flag | default | notes |
|---|---|---|
| `--engines` | `old,new` | names parsed by `engineSpec` (engines.ts:195+), e.g. `optimal`, `optimal7`, `optimal6`, `p4`, `optimal@m=maze-lin-v1c`, `@key=value` overrides |
| `--set` | `validation` | TRAIN / VALIDATION / TEST |
| `--start` | 0 | first deck index |
| `--games` | 3000 | |
| `--threads` | availableParallelism−1 | |
| `--decks` | none | deck file; only `{name, setHash, decks[].ranks}` is read |
| `--model` | none | overrides the value model of every engine |
| `--replays` | none | directory for per-engine replay files |
| `--out` | none | result JSON |

**Dealing [V]:**
- `runParallel` (simulate.ts:55-74) splits the run into contiguous blocks of ⌈games/threads⌉, one fresh Worker per engine per block.
- `runSimulation` (simulator.ts:967-1027) builds one chooser per worker (980), then:
  - per game, a policy RNG from `deriveSeed(seed^0x5bd1e995, i)` (999);
  - the deck is `decks[startIndex+g]` when a file is given, else `shuffledDeckIndices(createRng(deriveSeed(set.seed, i)))` (1000-1004).
- Seeds: TRAIN 1,000,001, VALIDATION 2,000,001, TEST 3,000,001 (src/training/seeds.ts:19-23).
- A deck from a file is checked only for length 52 (simulator.ts:1001-1003), not for card counts [V]. A wrong makeup would corrupt the remaining-card counts [I].
- Engines run one after another, each with fresh workers, so engines never share caches [V].

**Output JSON (lines 129-162) [V]:**
- Header fields: `generatedAt`, `commit` (+dirty), `set`, `seed` (null with `--decks`), `deckFile{path,setHash}`, `startIndex`, `games`, `rules{...}`, `rulesVersion`, `threads`, `machine{cpu,cores,memoryGB,node,platform}`, `recordFields`.
- `engines[]` entries: `{name, label, model, search, seconds (wall time), stats (SimStats, simulator.ts:792-866), counters?, scores[], records[] (flat, stride = recordFields.length)}`.
- `paired{name: {games, meanDiff, stdError, ci95, winRate, tieRate, lossRate, medianDiff}}`.
  - `pairedComparison` (src/training/report.ts:51-77) uses the population variance.
- `RECORD_FIELDS` (simulator.ts:179-211), 30 fields: score, busts, holds, cards, n21, n777, n5, n521, longestStreak, ptsStreak, completed, perfect, scoringEvents, isolated, chains2, chains3, chains4plus, chains4, chains5plus, avoidableBusts, unavoidableBusts, firstBustCard, decisionUs, maxDecisionUs, fallbacks, failed, cardsScored, cardsStranded, cardsHeld, cardsBusted.
- Older files have 12/17/19/26 fields; always take the stride from the file (simulator.ts:174-178).

**Replays [V]:**
- File: `<dir>/<engine-sanitised>.jsonl`, one line per game: `{engine, set, index, score, cards:"r,r,…", moves:"m,m,…"}` (lines 118-127; GameReplay simulator.ts:107-111).
- `cards` is the dealt prefix as rank indices; there is one move code per card, `(hold+1)*8+target` (compactGame.ts:271-279).
- Stored: the per-card move actually played. Not stored: root values, alternatives, search telemetry, per-decision timing.

## 2. scripts/blitzBenchmark.ts

**Flags [V]** (222-230):

| flag | default |
|---|---|
| `--arms` | `base,none,always,selective` |
| `--start` | 600000 |
| `--games` | 400 |
| `--threads` | availableParallelism−1 |
| `--out` | none |
| `--replays` | none |
| `--model` | none (leaf-model override) |

**Arms [V]** (37-42; `DEFAULT_BLITZ_SIM`: voiSkipGap 150, voiBudgetFactor 0.25, blitzPlanning.ts:92):
- **base:** no peek, no recovery.
- **none:** no peek. When every placement busts and the previous placement was reversible, it compares accepting the bust with undoing and re-placing the previous card, net of 13 points (1.3 s × 10 pts/s) (blitzPlanning.ts:265-288, 61-73).
- **always:** peeks whenever a reversible provisional placement exists (plain, not bust, not clear, not wild; reversibleMoves 104-114), plus recovery.
- **selective:** skips when the top-two gap is > 150. Otherwise it runs one conditional search per remaining rank (budget max(200, 8000×0.25)) and peeks if VOI > P(change)×13 (121-164), plus recovery.
- A peek reads `order[i+1]` exactly once (303). If the move differs from the provisional placement, 1.3 s and one undo are charged (306-311).

**Which arm the app ships [V+I]:** The app runs the recovery planner automatically for Blitz and offers it (gameStore.ts:377, 591-602, acceptRecovery 552+). It only uses a next card the player has entered; it never suggests a peek (HANDOFF.md:133-135). So **`none`** is the shipped engine behaviour for a player who doesn't peek. A player-initiated peek uses the same conditioning (`knownNext`), but there is no arm for "the player peeks on their own".

**Decks [V]:** `shuffledDeckIndices(createRng(deriveSeed(2,000,001, i)), BLITZ_RULES)`. The makeup is [4×A–9, 14 tens, 2 wild] (blitzRules.ts:39). See §0.1 for the coupling to Triumph decks.

**Time model [V]** (blitzEngine.ts:70-77, ASSUMED): 2.0 s per card, 0.5 s per undo, 0.8 s per re-place, 180 s limit at 10 pts/s. Time-up is checked after each card. The award is `blitzTimeAward(rules, 180−timeSec, cardsPlayed, completed)` (blitzPlanning.ts:318, 347-361).

**Engine [V]:** `BLITZ_SIM_SEARCH` = `OPTIMAL_SIM_SEARCH` without the 9,000 target (blitzEngine.ts:20). That is 8,000 nodes, ×1.75 tactical, 12-card exact endgame at 40,000 states per decision; the 2,000,000-state pre-solve is configured but never runs (§0.4). The leaf model is streak-full-v2 as a fallback (blitzEngine.ts:46-52).

**Outputs [V]:**
- JSON (291-316): `generatedAt`, `commit`, `rulesVersion`, `engine`, `evaluator`, `timeModel`, `search`, `set`, `startIndex`, `games`, `recordFields`, `arms[{arm,label,seconds,stats,records}]`, `paired{arm:{displayed,board,time}}`, `caveats`.
- Per-game record fields (blitzPlanning.ts:365-369): displayed, score, timeAward, ptsHands, ptsStreak, ptsTerminal, timeSec, timeUp, cardsPlayed, busts, completed, perfect, noBust, wildClears, clears, longestStreak, peeks, peekChanges, recoveries, recoveriesConsidered, forcedBusts, avoidableBusts, undos, decisionUs, maxDecisionUs, failed.
- Traces: `<dir>/<arm>.jsonl` with `{index, cards, steps:[{card, known, provisional, move, undo, recovered, recovery?{acceptValue, bestAlternative, gain}}]}`. These record per-card decisions; values appear only in the recovery audit.
- Dev traces are committed (sim-results/blitz/replays-dev/). The final traces (`replays-final`) are not in the repo or git history.

**Threading and runtime [V]:** multi-threaded with contiguous blocks (110-128), one searcher per job (80).

| run | threads | base | none | always | selective |
|---|---|---|---|---|---|
| final 1,000 decks (final-1000.console.txt) | 3 | 264 s | 267 s | 480 s | 761 s |
| dev 400 decks | 3 | 116 s | 111 s | 183 s | 309 s |

The machine is not recorded. The blitz-lin-v1 comparison file ran on **2 threads**, while the fallback base arm it is paired against ran on 3 (console line 2). Cross-file pairing isn't done by the script.

## 3. Maze tooling

**Scripts [V]:**
- **`confirmShards.ts`:** runs pairedBenchmark per 250-deck shard (fresh process, so a cold memo) with `--replays`, skips finished shards, and merges after checking setHash, recordFields, engines and gaps (lines 28-74).
- **`runV2Final.sh`:** A, B and C (`optimal`, `optimal@m=maze-lin-v1c`, `optimal@m=maze-lin-v2a`) on final3-1000, then final4-5000, 250-deck shards, 4 threads.
- **`compare.ts`:**
  - Inputs: `--result` or `--resultOld/--resultNew` (refuses different thread counts, decks or layouts), `--decks`, `--old`, `--new`, `--out`.
  - Outputs: `.csv` per deck, `.md`, `.summary.json`; a 10,000-resample paired bootstrap with seed 20261005.
  - Its latency columns are simulator time, not app latency (header line 10-11).
- **`verifyReplays.ts`:** re-plays each replay through the UI engine (`applyCard`) under Triumph rules. It checks each deck appears exactly once, the cards match the deck file, every move is legal, the score matches, the game ends where it should, and re-counts avoidable busts. Writes a per-deck CSV; exits 1 on any problem.
- **`latency.ts`:** see §4.
- **`appPath.ts`:** `PRESETS['triumph-maze']` + `createOptimalRecommender`. It plays games through `enterCard` (verify on), checks undo/re-entry at cards 5 and 30, `newGame` reset, that pre-search keys differ by model, that a replay document is built, that a corrupted model falls back, and records latency (p50/p95/max, overruns > budget + 50 ms). No pre-search worker.
- **`reserveDecks.ts`:** `shuffledDeckIndices(createRng(deriveSeed(seed,i)), GAME_RULES)`, SHA-256 per deck and per set, refuses duplicates within and across sets.

**Deck files [V]** (internal setHash / shasum of the file; status from seeds.json, VERIFICATION.md:70-72, REPORT Part 6, git log):

| file | seed | decks | setHash | file sha256 | status |
|---|---|---|---|---|---|
| dev-400 | 7,000,001 | 400 | efa87514…1659 | 58d9a828…4604 | CONSUMED |
| dev2-400 | 7,100,001 | 400 | 57545aaf…6b85 | 6a558e98…ad5f | CONSUMED |
| final-1000 | 8,000,001 | 1000 | 75f8da6b…85bc | 64b3e5a6…0013 | CONSUMED |
| final2-5000 | 8,100,001 | 5000 | e16c8871…d54d | 2abfc8c8…b604 | CONSUMED (+ v2a check, decision study) |
| final3-1000 | 8,200,001 | 1000 | 8b80a013…e955 | 30f191d3…ff35 | played once (REPORT Part 6), now spent per AGENTS.md:20-21 |
| final4-5000 | 8,300,001 | 5000 | 616f21a4…9c9e | 9668e7e1…7e9b | RESERVED and running |

- final4: decks 0–1,999 are played at a15df05 ("shards 8/20"). Do not touch.
- All six files are rules r130489e2 (Triumph makeup), same generator string.

**Seeds and training data [V]:**
- seeds.json: train 6,000,001; rolloutSeed 6,100,001 (deriveSeed(6,100,001, game×64+i), reshuffles the remaining counts). Exploration RNG: deriveSeed(6,000,001^0x6d617a65, unit) (gen.ts:138-147, 208).
- Maze datasets (data/MANIFEST.json, config/gen-*.json):

| dataset | source games (stream 6,000,001) | teacher model |
|---|---|---|
| gen-v2 | 0–167 (56 units) | streak-full-v2 |
| gen-v3 | 100,000–101,199 | streak-full-v2 |
| gen-v4 | 200,000–201,799 | maze-lin-v1c |
| gen-v4-pilot | 290,000–290,008 | maze-lin-v1c |
| profile | 0–8 | streak-full-v2 |

- The validation split is source game % 10 == 7.
- decisions-v1 is drawn from final + final2 replays (decision study seed 61,001).
- maze-lin-v1c was trained on gen-v2+v3; maze-lin-v2a on gen-v4 (generated model provenance).
- **streak-full-v2:** scripts/train.ts on TRAIN seed 1,000,001, 5,000 games, iteration 1. Thread t deals decks from deriveSeed(deriveSeed(1,000,001^7919, t)^0x51ed27, g), with rollout RNG deriveSeed(threadSeed, g) (train.ts:118-135; rollouts.ts:154-156). Greedy validation on VALIDATION 0–9,999.
- **blitz-lin-v1:** same script and stream (iteration 1), Blitz makeup, 3,000 games, 32 rollouts per state. Validation on VALIDATION 0–3,999 with Blitz makeup.

## 4. Latency, server tooling and caches

**What each tool measures [V]:**
- **`scripts/liveLatency.ts`** (Triumph only):
  - Flags: `--engine optimal|p4`, `--games 30`, `--start 109000` (VALIDATION; warm-up deck 108,999), `--ponder`, `--think-ms 1500`, `--model`.
  - Path: the real `enterCard` → Optimal recommender → `recommendMoveV2` with deadlines. Between cards it runs the main-thread `ponderEndgame` (≤12 cards) and, with `--ponder`, `ponderSteps(OPTIMAL_WORKER_SEARCH)`, counting only the ranks finished within the think time.
  - Prints JSON to stdout: decision ms, wall ms, by source, endgame-window share, timeout and fallback rates, ponder hit rate, background ms, memory MB (TT, memo, rss, heap).
  - [V] The pre-search runs in the same thread after each card, and its searcher shares the endgame memo with the live searcher (same WeakMap key). In the app the worker has its own heap. [I] So the measurement is optimistic for the 12-card window.
  - Saved result (phase-14 run, Xeon, 30 games): mean 0.82 ms, p99 29.6 ms, hit rate 0.939, memo 32 MB, TT 3.5 MB, rss 201 MB.
- **`scripts/blitzLatency.ts`:**
  - Flags: `--games 30`, `--seed 600000` (actually a start index).
  - Blitz live search with a 28 ms budget, no pre-search. Every third decision is also timed with the next card known.
  - Console output only. Recovery is not timed.
- **`maze/scripts/latency.ts`:**
  - Flags: `--model streak-full-v2`, `--decks maze/decks/dev-400.json`, `--games 20`.
  - `OPTIMAL_LIVE_SEARCH`, 28 ms, no pre-search. Reports the first decision (load + build) separately, then mean/p50/p95/p99/max and RSS delta, as one console line.

**Simulator timing [V]:**
- `decisionUs`/`maxDecisionUs` are the chooser's wall time (simulator.ts:450-455). That includes the simulated 2 M-state pre-solve (strategyEngineV2.ts:1252-1256, 1310-1318), so it is not a latency figure.
- `OPTIMAL_SIM_SEARCH` has no `ponderModel`, so the simulation assumes every pre-search is ready in time; the miss model exists only in research configs (1332-1338).

**Memory and cache scoping [V]:**
- **Endgame memo:** `endgameSolverFor` keeps a WeakMap of CompactRules → Map keyed `${penalty}:${safe|open}:${target}` (endgameSolver.ts:949-985). memoSizeLog2 20 × 3 Float64 + 2 Uint8 arrays + small cache 2^18 × 3 Float64 ≈ **32 MiB per instance** (300-318, 344-350).
  - One instance per thread (each worker is its own module realm) per rule set per policy key.
  - It persists for the life of the thread, across games and across searchers with the same key. Entries are exact; an epoch counter lets old games' entries be evicted first.
  - Research reductions get a separate cache (951). The rollout tie-break uses a private memoSizeLog2 18 solver, cleared per decision (strategyEngineV2.ts:751-756).
- **Transposition table:** one per SearchV2 instance (strategyEngineV2.ts:709), 2^ttSizeLog2 × 28 B. Size 17 ≈ 3.5 MiB (live, sim, worker), 18 ≈ 7 MiB (exact oracle), 20 ≈ 28 MiB (p5 research).
  - Cleared each decision in O(1), unless `persistentTable` (research only): then it is cleared when the cards remaining go up.
- **Other caches:**
  - Live searcher cache: a process-lifetime Map keyed by model, rules and config JSON, never evicted (strategyEngineV2Live.ts:22-45).
  - CompactRules: WeakMap per GameRules (compactGame.ts:52-56).
  - PonderCache: 64 entries, keyed by the full position + model/rules/config signature (ponderCore.ts:28-40, 81-103).
  - The app's worker builds its own searcher (src/workers/ponder.worker.ts:33).

## 5. Deck-range ledger (everything already used)

**VALIDATION (seed 2,000,001; Triumph makeup unless noted):**
- 0–2,999: phase-3 ablation
- 0–4,999: phase-2 validation runs
- 0–9,999: streak-full-v2 greedy validation
- 0–3,999 (Blitz makeup): blitz-lin-v1 validation
- 10,000–11,999: phase-4 selection
- 20,000–29,999: phase-4 fresh check (20,000–20,299 also the STAY regret study)
- 30,000+: rootConfidence default
- 45,000–45,059 (and up to ≈50,050): oracle gap / root confidence
- 100,000–109,999: phase-5 selection band, including 100,000–101,999 selection, 102,000+ examples, 108,000–108,019 pruneCheck, 108,999 + 109,000–109,029 liveLatency / nodeCost
- 110,000–110,099 and 110,200–110,203: phase-6 development
- 300,000–301,999 and 310,000–319,999: pull-check and 10k head-to-head
- 400,000–400,099 / 410,000–410,999: phase 7
- 420,000–420,299 / 430,000–430,999: phase 8
- 440,000–440,299 / 450,000–450,999: phase 9
- 460,000–460,299: phases 10/11 and tournament stage 1
- 470,000–470,999: tournament final; head-to-head 470,000–470,499; dream/setups 470,000–470,214
- 480,000–480,399: opponent study, phase-14 screen
- 490,000–490,999: phase-14 final, including 490,000–490,199 screens and the HANDOFF bit-for-bit check 490,000–490,039
- 495,000–495,099: p14 tuning
- 500,000–500,999, 510,000–510,399, 520,000–520,999: opponent study
- 600,000–600,069: win-rate pilot
- 600,000–600,399 (Blitz makeup): Blitz dev; 600,000–600,029 also blitzLatency
- 610,000–611,999: win-rate Stage A
- 612,000–619,999: win-rate Stage B
- 610,000–610,999 (Blitz makeup): Blitz final

**TEST (seed 3,000,001):**
- 0–99,999: 100k baselines
- 0–9,999: phase-3/4 finals
- 0–1,999: modes and classic runs
- 10,000–10,299: phase 3
- 100,000–100,199: identity check
- 100,000–~106,400: phase-5 final, stopped at about 64 %

**TRAIN (seed 1,000,001):**
- base indices 200,000–200,159: labelPositions; 200,000+: rerank / rollout tie-break
- 300,000+: p15 positions and rollout tie-break (300,000–300,029)
- 900,000–900,005 and 900,000+: smoke tests
- train.ts derived streams: iterations 1–4 × threads × games < 6,000
- trainExact stream: deriveSeed(1,000,001^0x51a7e, t)^0x3c6ef372
- genReturns: seed 95,322,518, games 0–10,499 (training-data/gen1/meta-0000000.json)
- tune.ts: seed 1,000,018

**Other deck sources:**
- maze streams and deck files (§3)
- SAFE1000-FINAL: genSafeDecks.ts, xoshiro128** seeded by splitmix32(202,609,211 + i), 1,000 decks, consumed. Don't reuse master seeds 202,609,211–202,610,210.
- user-real-2026-09-28: 6 real decks
- the human fixture game

## 5b. Recommendation: fresh decks, 1,000 per mode, with proof of independence

**Generator:**
- Write a new script (does not exist yet) that does not use `createRng`/`deriveSeed`.
- For each deck, Fisher–Yates over the 52 card identities. Draw indices from SHA-256 in counter mode: SHA-256("21-eval/v1|" + mode + "|" + masterSeedHex + "|" + i + "|" + counter), with rejection sampling as in genSafeDecks.ts:51-57.
- Map identities to ranks per mode:
  - Triumph-style (Bust): J/Q/K/10 → ten.
  - Blitz-style (Undo): black J → wild, red J/Q/K/10 → ten.
- Put the mode in the hash domain so the two modes' decks are independent, not coupled the way Triumph and Blitz decks are today.
- The master seed is 256 bits from an OS CSPRNG. Commit SHA-256(masterSeed) before any tier is frozen and reveal it after the run. This proves the decks weren't chosen after seeing results.

**Proof of independence:**
1. **Structural:** no shared generator, and a 2^256 seed space instead of 2^32. Distinct rank sequences: about 1.46×10^42 (Triumph) and 1.75×10^44 (Blitz). A chance match against fewer than 10^7 known decks has probability < 10^-34, so any match means the generators are related.
2. **Exhaustive fingerprint check, committed with the decks:**
   - Compare against every stream in §5 with wide bounds: VALIDATION 0–1,000,000; TEST 0–300,000; TRAIN base 0–1,000,000; train.ts iterations 1–8 × threads 0–63 × g < 20,000 (thread counts were never recorded); trainExact; genReturns; tune.ts; maze 6,000,001 indices 0–300,000 plus all six deck files; safe1000; real decks; every dealt prefix in sim-results and maze/results replays.
   - Match each stream in both makeups, and also compare with wilds folded to tens. That fold catches the Triumph↔Blitz coupling.
3. **Registry and test:** add the set hashes to a registry like seeds.json, and extend a check like `checkLeakage.ts` with the new hashes. Note its own stream-distinctness check (checkLeakage.ts:35-36) skips final2–4.
4. **Sanity:** no duplicates within or across modes, and a chi-square check of rank frequency per position.
5. **Running the tiers:** all tiers play all decks, with a fixed thread count and shard size recorded (or the memo cleared per game). Mark the set CONSUMED after the one run.
   - [I] Precision: at a per-deck difference SD of about 975 (maze V2-E10), 1,000 decks give a 95 % half-width of about ±60. At the Blitz final's SD (about 1,780), it is about ±110.

## 6. Hidden-information leakage tests [V]

| test | what it covers | exact endgame (≤12 cards) | simulated pre-solve | Blitz peek |
|---|---|---|---|---|
| `src/tests/phase5Invariants.test.ts:142-196` | 600-node search, endgame off; chooser receives only (counts, rank); same 12-card prefix gives the same 12 decisions | no | no | no |
| `src/tests/safetyFirst.test.ts:297-318` | 3 configs, endgame off, first 12 decisions | no | no | no |
| `src/tests/phase14Safety.test.ts:390-410` | `OPTIMAL_SIM_SEARCH` (production), first 22 decisions | configured but never reached (window starts at card 41) | never fires (it returns early when more than 12 cards remain) | no |
| `src/tests/blitzPlanning.test.ts:106-137` | FAST config (pre-solve 0); peek none and always; cut at 10–29 cards; peek reads exactly one card ahead | not reached | disabled | `always` yes; `selective` not tested |
| `src/tests/blitzKnownNext.test.ts:62-111, 113-136` | solver with a known card equals brute force; conditioned solves don't poison the memo; conditioned searches don't change plain search results | unit level | no | known-card conditioning |
| `src/tests/phase5Invariants.test.ts:402-427` | persistent TT reuse across games is valid | no | no | no |
| `src/tests/ponder.test.ts:93-160, 314-437` | pre-search key identity, stale results never applied | no | no | no |
| `maze/tests/maze.test.ts:79` | rollout labels depend only on visible state + rollout seed | – | – | – |
| `src/tests/endgameSolver.test.ts:453-463` | static check: training scripts never reference `DECK_SETS.TEST` | – | – | – |
| `maze/scripts/checkLeakage.ts` | dataset source decks vs reserved deck hashes | – | – | – |

No `src/tests/*leak*` file exists. Gaps:
- No prefix test reaches the 12-card exact window or the simulated pre-solve.
- No test checks memo carry-over across games for determinism. This is not hidden-card leakage, since the memo is keyed on counts only [I].
- The selective-peek VOI is untested, and so is the live recovery planner.
- There is no Blitz replay verifier.