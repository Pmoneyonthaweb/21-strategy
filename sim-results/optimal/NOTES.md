# Phase 5 lab notebook – one production engine ("Optimal")

Running log of what was measured, on which decks, with which verdict. Hardware for everything in this
file unless stated otherwise: **Apple M1 (8 cores: 4 performance + 4 efficiency), 8 GB RAM, macOS, Node v26.9.0**.
Earlier phases were measured on an unnamed Windows "reference desktop"; their latency numbers do not transfer.

## Deck-range ledger (what is already burnt, what is reserved for this phase)

| set | range | used for |
|---|---|---|
| TEST | 0 – 99,999 | phase-2 100k baselines (other rules/engines); 0 – 9,999 = phase-3 and phase-4 FINAL tests |
| TEST | 10,000 – 10,299 | "300 fresh decks" run (phase 3) |
| VALIDATION | 0 – 2,999 | phase-3 ablation / selection |
| VALIDATION | 10,000 – 11,999 | phase-4 selection |
| VALIDATION | 20,000 – 29,999 | phase-4 fresh validation |
| VALIDATION | 45,000 – 45,059 (+ up to ≈ 50,050) | phase-4 oracle-gap / root-confidence studies (found by the phase-5 audit) |
| VALIDATION | 20,000 – 20,299 | also used by the phase-4 STAY regret study before the "fresh" 20,000 – 29,999 run (3 % overlap, no tuning on them) |
| **VALIDATION** | **100,000 – 109,999** | **phase-5 selection (models, budgets, thresholds) – never touched before** |
| **TEST** | **100,000 – 109,999** | **phase-5 FINAL – run once, after everything is frozen. No file or script ever touched a TEST index ≥ 100,000. The audit checked the 32-bit deck-seed streams for accidental collisions: the phase-5 training stream (games < 190,000) shares no deck with TEST < 190,000 or VALIDATION < 300,000 (an old phase-3 training deck equals TEST 111,376 – outside this range)** |
| TRAIN | own seed stream `TRAIN.seed ^ 0x05a1c3d7`, games 0 – … | phase-5 training data (`scripts/genReturns.ts`) |

## Log

### 2026-09-21 · baseline check
* `p3` vs `p4` on TEST 0–199 (smoke): p4 reproduces the saved phase-4 per-deck scores bit for bit (0 / 200 decks differ).
  Throughput on this machine, 6–7 worker threads: p3 ≈ 6.7 games/s, p4 ≈ 3.8 games/s.

### 2026-09-21 · read-only audit (6 parallel auditors + critic) – facts that shape this phase
* **p4 is effectively a depth-2 search before the endgame**: at 8,000 nodes the completed depth at 11+ cards is
  1 in 31 % of decisions (easy stops), 2 in 63 %, 3 in 6 %. One more ply costs 10–25 × the nodes.
* The phase-4 "oracle gap 47 ± 13" reference inherits the depth caps (3 / 4 / 5), so it is about one ply deeper at
  most and scores regret with its own noisy values – it is neither an upper nor a lower bound.
* **The longest possible streak is 4** (4 lanes, every score empties its lane, a single card never scores on an
  empty lane). The only unverified number in the streak rule is therefore the 4th bonus (assumed +500); it is
  worth 0.147 × 500 ≈ 73 points/game in the p4 TEST result, and ≈ 18 of phase 4's +125 ride on it.
* No time-related scoring exists anywhere; "no time effect" was an unlisted assumption.
* `scripts/reconcile.ts` shows consistency, not uniqueness: ADDITIVE stacking, other perfect bonuses, a flat
  +250 table and every 4th-bonus hypothesis reconcile the two observed finals as well.
* All earlier latency numbers ("8,000 nodes ≈ 28 ms", "mean 11.2 ms") come from an unnamed Windows desktop.
* p4 is bit-reproducible only for a fixed thread partition: the exact-endgame memo survives between games of a
  worker and the budgets count memo misses (effect: a fraction of a point on the mean).
* Input path had no exception guard; the settings loader could wipe all prefs on a bad `customWeights` blob.
* The leaf evaluation costs ≈ 1.5 µs; an MLP 103→32→16 adds ≈ 3.5 µs, 103→64→32 ≈ 9 µs (plain JS, zero-skipping).
  Node budgets are blind to leaf cost, so models are compared at EQUAL MEASURED TIME, not equal nodes.

### 2026-09-21 · baseline reproduction
* The full 10,000-deck re-run of p4 on TEST 0–9,999 was stopped after 83 CPU-minutes to free the machine for
  training data; replaced by a 2,000-deck bit-for-bit comparison (below) and by running p4 itself on the fresh
  final decks.

### 2026-09-21 · training data and value models (TRAIN decks only)
* `genReturns.ts`, teacher = frozen `p4`: 10,500 games (21 shards × 500; stopped at 52 % of the planned 20,000
  to free the CPU for paired benchmarks), 416,872 chance-node rows, 102,555 with an exact endgame value;
  half the games contain one 1–2-card random burst (off-policy states, rows recorded after the burst only).
* `optimal-lin-v1` (same linear model class, new targets): hold-out RMSE by phase (base `streak-full-v2` → new)
  456→260 · 628→390 · 803→610 · 1022→814 · 1238→975 · 1417→1132; bias −273…−847 → −20…+10.
  (The old model systematically under-valued the phase-4 engine's future: it was fitted to V1-heuristic play.)
* `optimal-net-v1` (MLP 151-16-1 on top of `optimal-lin-v1`): exact rows 260→226 (≤ 6 cards), 320→272 (7–10),
  MC rows 544→519 (11–16), 708→693 (17–24), 892→890 (25–36), 1103→1103 (37–51). The gain is where the exact
  solver already decides; at 17+ cards it is within the return noise.
* Lane-shape tables (`laneTables.ts`, per-lane class values + lane-pair table, a few array reads per leaf):
  on 278 k rows 261→258 / 324→320 / 564→561 / 731→729 – no material gain; not pursued further.
* Node cost under load (ratios only): linear 1.0 · net 2.4 × per node → equal-time node budget for the net 0.41 ×.

### 2026-09-21 · root pruning with the new model (`scripts/pruneCheck.ts`, VALIDATION 108,000–108,019)
* `p5@m=optimal-lin-v1` at its 32,000-node pre-search budget, 819 decisions with > 10 cards left: pruned and
  unpruned search (same budget) choose differently in 6 (0.73 %); under a 128,000-node unpruned reference the
  pruned choice was better in all 6 (mean −0.18 points/decision for dropping the pruning). Pruning is kept.

### 2026-09-21 · selection, VALIDATION 100,000–101,999 (2,000 decks)
* `p4` (frozen baseline) 8,730 · median 8,900 · Perfect 75.0 %.
* `p4@m=optimal-lin-v1` (new targets, same search) **8,641** · median 8,800 · Perfect 73.0 % → REJECTED.
  Lower hold-out error, weaker play. Weight diagnostic (linear resource terms, points): the new model values the
  1st life 738 / 751 at ≈ 27 / 37 cards left (old 846 / 1,124) and the 1st STAY 418 / 482 (old 455 / 622) –
  it spends lives and STAYs more freely, the phase-2 failure mode again. Returns of the teacher's OWN play are
  observational: the teacher only loses a life in bad positions, so a regression on its games cannot separate
  the value of a life from the position it was lost in. (Consistent with the data; not proven.)
* `p5@miss=0.25` (phase-4 model; background pre-search with 32,000 nodes for 75 % of the decisions, the ordinary
  8,000-node search for the other 25 %; persistent table; deeper caps) **8,738** · median 8,900 · Perfect 75.3 %
  → +8 over `p4` on the same decks: within noise, for ≈ 4 × the background computation. NOT shipped as a
  strength feature (kept as research engine `p5` / `RESEARCH_DEEP_PONDER_SEARCH`).

### 2026-09-21 · decision: what "Optimal" ships
* No candidate beat `p4`, so the decisions stay `p4`'s. The background pre-search is shipped at EXACTLY the
  benchmarked `p4` search (`OPTIMAL_PONDER_SEARCH = DEFAULT_SIM_SEARCH` without the endgame): a pre-searched
  decision is identical to the benchmark decision (unit test `ponder.test.ts`), independent of device speed,
  and costs nothing on the input path. Benchmark engine `optimal` has a configuration identical to `p4`.
* Final test = `optimal` on TEST 100,000–109,999 (never touched), + a 200-deck identity check `p4` vs `optimal`.

### 2026-09-21 · selection run A complete (`sel-A-val-100000-2k.json`, full table: `sel-A-report.md`)
Paired vs `p4` on VALIDATION 100,000–101,999:
* `p4@m=optimal-lin-v1` −89.9 (95 % CI −149.6 … −30.3): plain 21s −98, special hands +72, streak −46, Perfect −1.9 pp,
  busts +0.043/game. It chases five-card hands at the expense of chains and safety.
* `p5@miss=0.25` +7.8 (−18.4 … +34.0); 70 % of decks end in an exact tie – the deeper pre-search rarely changes a move.
* `p5@m=optimal-lin-v1+miss=0.25` −48.9 (−107.2 … +9.5): deeper search recovers about half of the value-model loss.

### 2026-09-21 · non-linear model in play (`sel-B-net-val-100000-1k.json`, VALIDATION 100,000–100,999)
* `p4@m=optimal-net-v1+nodes=3270` (equal time: the net costs 2.4 × per node) 8,615 · Perfect 71.8 % →
  −107.3 (95 % CI −192.9 … −21.8) vs `p4`, −48.9 (−130.3 … +32.5) vs `optimal-lin-v1`. REJECTED.

### 2026-09-21 · lower tail (`tail-optimal-val-100000.txt`, reference = 60,000-node unpruned search / exact ≤ 10 cards)
* Lowest 15 of the 2,000 `p4` games (mean 3,917, every one with 3 busts): mean reference regret 27 points/game
  (exact-endgame part 0). Median 15 (mean 8,897): 47. Highest 15 (mean 11,170): 45. The low games are NOT games
  with more questionable decisions – as far as the reference can see, they are lost to the cards.

### 2026-09-21 · independent review of the phase-5 changes (3 reviewers + skeptics) – all addressed
* Tests: the ponder staleness test was vacuous for undo / correction / manual STAY / new game (only a dropped result
  was ever cached) → rewritten: a result cached for the CURRENT position must not answer for any of the four
  changed positions while still answering for its own. Game-over case added; the "saved game holds no strategy
  information" claim is now asserted; the menu text says ESTIMATED expected score (asserted).
* App: a blocked localStorage getter crashed the app at start (pre-existing) → guarded; stale hidden-tab ponder
  request cleared; development-only worker leak on hot reload fixed.
* Scripts: miss model applied the tactical factor twice for engines whose own factor ≠ 1 (published `p5` runs not
  affected: factor 1); pruneCheck and explainDecisions now use an uncapped reference and report depths (a skeptic's
  probe showed the caps did not bind at 60 k–120 k nodes – the tail numbers do not change); nodeCost now times all
  engines on the same positions, interleaved; liveLatency models the player's think time (misses) and warms up on
  a deck outside the measured range; genReturns' labeller gets its own endgame solver and an expansion cap.
* Caveats recorded, not re-run: (1) the gen1 exact labels shared the teacher's endgame memo, so the teacher's
  endgame was at least as strong as p4's (and the 400 ms wall-clock label cap makes the data load-dependent) –
  irrelevant to the conclusions, both models trained on it were rejected; (2) the net's and the lane tables'
  "hold-out" numbers are at the epoch selected on that hold-out (slightly optimistic); (3) the simulated miss path
  of `p5` ran on a warm persistent table – if anything this favours `p5`, which still showed only +8.

### 2026-09-21 16:23 · final test stopped by the owner
* `optimal` on TEST 100,000–109,999 was stopped at ≈ 64 % (≈ 6,400 decks; nothing is written before the end) to
  save time: no candidate had beaten `p4`, and `optimal` ≡ `p4` (identity check: 200 of 200 TEST decks equal), so
  the run could only re-measure the baseline. The queued idle-machine latency / node-cost runs were cancelled too.
* Owner's goal: CONSISTENTLY high scores. P5 / P10 of `p4` on VALIDATION 100,000–101,999: 6,800 / 7,250; every
  candidate equal or lower (net on the first 1,000 decks: 6,550 / 7,050 vs 6,850 / 7,250).
