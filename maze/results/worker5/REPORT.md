# Maze worker 5 — search budget, allocation or endgame handoff? **No candidate; Stages 2–4 not entered**

Branch `research/freebuff-maze-worker-5`, based on `research/maze-loop-automation` @ `d57c3bb` (the same base as
PR #13). Plan frozen at **`d05dd71`** before any Stage-1 decision existed; harness addendum at **`ebb6c52`** before any
value was computed. B = `maze-lin-v1c`, **unmodified**. PR #13's failed candidate was not reused, retuned or
re-evaluated. Nothing deployed; Premium untouched; no model, rules or safety-filter change.

**Verdict in one paragraph.** The predeclared Stage-1 tests are negative: a 2× budget changes **0.89 %** of held-out
B decisions, 4× changes **1.48 %**, and a compute-matched reallocation changes **2.96 %** — every single change is
inside a close-margin decision (gap ≤ 100 points), and **0 of 376** ordinary decisions change at any budget. The
value estimates for those changes are negative or unresolved, and no arm passes the binding test (§2.4 of the plan).
The endgame diagnostic finds something real but it is about the **benchmark**, not the product: at 9 cards the
simulation's 40,000-state solve completes only **30.7 %** of decisions, the live 2,500,000-state budget completes
**91.1 %** and changes 11.6 % of the moves, worth **+16.9 points/game** on this band — and the hosted server runs the
live configuration (80 ms / 400 ms budgets, no state cap), so no product change follows. Stages 2–4 were therefore not
entered: the plan says no games when no arm binds, and inventing a candidate after seeing these rates would be exactly
the post-hoc selection the rules forbid.

## 1. What was measured

Stage 1 is a decision-quality diagnostic, not a model study. On a fresh source stream (**seed `9200001`**, games
`[0,400)` reserved to 600), **900 states** were reached by B's own production policy and frozen before any outcome:

| band | card index | cards to come | banked score (mean) | holds available | decisions |
|---|---|---|---|---|---|
| early | 6 | 45 | 209 | 225 | 225 |
| middle | 22 | 29 | 2,484 | 193 | 225 |
| late | 36 | 15 | 4,683 | 142 | 225 |
| endgame | 42 | 9 | 5,605 | 121 | 225 |

Each state carries the full compact board, the deck counts, holds/busts/streak/score and a SHA-256 of the state. The
production move list is re-derived exactly (dominated STAYs pruned; immediately-busting moves dropped when a safe move
exists), and every arm's move is `pickBest` on that list — the same rule the engine uses. The B arm was asserted equal
to `chooseForSimulation` on all 675 main-band decisions (it is), and the script re-runs 180 of them in a fresh process
in `--phase verify`: **0 value, node or move mismatches**.

Close/ordinary grouping uses **B's own root-value gap at the decision, not an outcome**: close ≤ 100, ordinary > 100.
There are 299 close and 376 ordinary main-band decisions.

## 2. The headline: budget buys depth, not different moves

| arm | what it is | mean search nodes | hit node cap / finished | disagreement with B |
|---|---|---|---|---|
| B | 8,000 nodes (production sim configuration) | 5,936 | 456 / 219 | — |
| D2 | 16,000 nodes | 12,413 | 429 / 246 | **6 / 675 = 0.89 %** |
| D4 | 32,000 nodes | 29,566 | 384 / 291 | **10 / 675 = 1.48 %** |
| R | 4,000 nodes + late-game ×4 (≤ 18 to come) | 6,389 | 469 / 206 | **20 / 675 = 2.96 %** |

R used **+7.6 %** nodes over B, not exactly the same total as the 30-decision probe suggested; it is a reallocation
with a small extra budget, which makes its null (below) conservative. The probe and the main run measure node use, not
quality.

By band and group:

| arm | early | middle | late | close (≤100) | ordinary (>100) |
|---|---|---|---|---|---|
| D2 | 2/225 (0.89 %) | 0/225 (0.00 %) | 4/225 (1.78 %) | **6/299 (2.01 %)** | **0/376** |
| D4 | 3/225 (1.33 %) | 1/225 (0.44 %) | 6/225 (2.67 %) | **10/299 (3.34 %)** | **0/376** |
| R | 11/225 (4.89 %) | 5/225 (2.22 %) | 4/225 (1.78 %) | **20/299 (6.69 %)** | **0/376** |

The depth table explains it: B resolves most decisions at depth 1–2 (early 61/158/6 at depths 1/2/3; middle
82/134/9; late 76/91/58). Quadrupling the budget does deepen the late band (D4: 75/25/102/23 at depths 1–4) — so the
budget is genuinely spent — but the move changes in only 1.5 % of decisions. **The binding constraint is not the node
budget; it is the decision procedure's stopping/pruning rule, which already settles the move before the budget
matters.** All changes are near-ties worth a few dozen points, exactly the regime PR #13 found.

Search cost on this machine (single process, deterministic node budgets; mean / p95 ms per decision):

| arm | early | middle | late |
|---|---|---|---|
| B | 12.9 / 31.3 | 10.1 / 28.3 | 7.7 / 24.1 |
| D2 | 23.6 / 86.5 | 18.4 / 68.2 | 15.0 / 61.4 |
| D4 | 62.3 / 195.5 | 44.0 / 186.2 | 27.1 / 85.0 |
| R | 8.9 / 18.0 | 7.3 / 17.0 | 15.1 / 63.9 |

**Safety context:** 672 of the 675 main-band decisions had at least one non-busting move; on those B never chose a
busting move (the root filter removes them). The other **3** positions bust on every legal action — B's bust there is
forced, not avoidable. Avoidable busts in the Stage-1 decision set: **0** for every arm by construction.

## 3. What the changed decisions are worth (CRN)

Every decision where any of D2/D4/R differed (26 decisions; arms overlap) was valued with complete continuations under
B's policy at 800 nodes, using **shared sampled futures** for every legal move (common random numbers, stream
`9210001`, `deriveSeed(9210001, decisionId)`), sequential blocks of 8 up to 32. Returns are additional points from
the decision; Δ = value(arm move) − value(B move), averaged over the shared futures. 95 % intervals are cluster
bootstraps over source games (10,000 resamples, seed `20261101`).

| arm | valued | Δ mean | 95 % CI | Δ first 8 futures only | Holm p (≤0) | flagged |
|---|---|---|---|---|---|---|
| D2 | 6 | **−4.4** | [−203.4, +219.3] | +93.8 | 1.000 | 0 |
| D4 | 10 | **−20.6** | [−141.7, +113.9] | +70.6 | 1.000 | 0 |
| R | 20 | **−34.8** | [−115.5, +37.9] | −166.3 | 0.812 | 1 |

The CIs are wide because there are 6–20 valued decisions, and the first-8 column shows the same data sliced
differently can flip sign — this is why no score claim is made. One decision (d751, R, K = 8) met the predeclared
per-decision flag (Δ ≥ 50 with a positive lower bound); its independent-stream recheck (`9220001`) gave +137.5 on the
same 8 shared futures, a degenerate interval at a single decision. The arm's own 20-decision mean stays **−34.8**, so
this is a flag that replicated, not evidence of a gain. Raw per-move returns for all 26 decisions are in
`stage1/value/` and `stage1/value-recheck/`.

## 4. Endgame handoff: a real effect, in the benchmark's configuration only

225 decisions with 9 cards to come, each arm cold on the same frozen state and in its own process (see addendum 1):

| arm | endgame state budget | solved exactly | move changed vs B | mean states expanded | mean / p95 / max ms |
|---|---|---|---|---|---|
| B | 40,000 | 69/225 (**30.7 %**) | — | 33,905 | 37.2 / 59.3 / 81.9 |
| E160 | 160,000 | 122/225 (54.2 %) | 3 (1.3 %) | 105,973 | 102.4 / 191.1 / 244.2 |
| E2.5M | 2,500,000 (live worker budget) | 205/225 (**91.1 %**) | **26 (11.6 %)** | 564,173 | 516.1 / 2,445.0 / 3,084.2 |

When the 2.5M arm completes, its values are exact, so the loss of B's 40,000-state choice can be measured without
rollouts: on 205 decisions the exact margin is **+18.5 points** (95 % bootstrap [**+9.8, +29.1**]), positive on the 25
decisions where the move differs (mean ≈ +152 there), zero on the rest. Spread over the 225 games of the band that is
**≈ +16.9 points/game** — a 0.2 % score effect, but a real one.

Why this is **not** a product finding:

* the **hosted server** runs `OPTIMAL_LIVE_SEARCH` with `ENGINE_TIME_BUDGET_MS = 80` and
  `ENGINE_ENDGAME_BUDGET_MS = 400` (no state cap, no background pre-search);
* the **browser** pre-solves in a worker with `OPTIMAL_WORKER_ENDGAME_STATES = 2,500,000`;
* only the **simulation benchmark** (`OPTIMAL_SIM_SEARCH`) uses 40,000 states.

So the benchmark's endgame is the weakest of the three, by construction, and its scores understate live/server play by
≈ 17 points/game on this band. That belongs in the interpretation of every paired benchmark built on `optimal`, not in
a product change. The plan (§3) says a `handoff-material` finding without `handoff-too-late` is recorded as a
benchmark-measurement note only — `handoffTooLate` is **false** (late band: D2 1.78 %, R 1.78 %, no value gain), so no
candidate was built from it.

**Operational corollary, not measured on the server:** a cold 9-card solve took 516 ms on average and 2,445 ms at p95
with the 2.5M budget. The server's 400 ms endgame deadline may therefore end in a fallback search on cold 9–12-card
positions (its solver memo warms across requests). This is a hypothesis for a server-side measurement, not a result of
this study, and nothing here changes the server.

## 5. The PR #13 latency discrepancy (verified, with raw samples this time)

PR #13 quoted "live latency p95 39.5–40.0 ms, max 49.2 ms" but committed only a summary. Its committed benchmark
records contain much larger maxima. Both are correct measurements of different things:

| | B run in `maze/results/worker4/dev-300.json` @ `5fb1435` | this study, live path, raw samples |
|---|---|---|
| configuration | `OPTIMAL_SIM_SEARCH`: 8,000 nodes **and** 40,000 endgame states, no wall clock | `OPTIMAL_LIVE_SEARCH`: 28 ms budget, endgame time-limited |
| concurrency | 4 worker threads on 6 cores | 1 process (idle) / 4 processes (contention run) |
| unit | `decisionUs` = **sum** of a game's decisions; `maxDecisionUs` = slowest decision **of that game** | every per-decision wall clock, warmup removed |
| result | mean **64.14 ms/decision**; per-game max p50/p95/max **1,819.6 / 3,292.7 / 4,091.9 ms** | p50 **6.28**, p95 **37.08**, p99 **49.14**, max **49.22 ms** (940 decisions, first 100 discarded) |

The live numbers reproduce PR #13's summary almost exactly (its max 49.2 ms is 49.22 here) and are now supported by
every sample in `latency/idle-0.json` plus the exact command and machine. Four concurrent harnesses (10 games each)
gave p95 **39.4–42.9 ms**, p99 ≈ **49.1–49.2 ms**, max **49.4 ms** — the 28 ms budget, not CPU contention, sets the
ceiling. Depth-0 answers were 87/940 (9.3 %), timeouts 411/940, fallbacks **0**, engine errors **0**.

PR #13's mistake was not the number; it was presenting a single-process 20-game summary as the latency evidence while
the committed benchmark carried 4-second maxima with no explanation. The audit is reproduced in
`pr13-latency-audit.json` (source file hash included).

## 6. Stage-1 verdicts and why there is no Stage 2

Predeclared in `WORKER-5-PLAN.md` §2.4/§3:

| verdict | result | consequence |
|---|---|---|
| budget-binding | **false** | D2 0.89 %, D4 1.48 % < 5 %; values ≤ 0; no confirmed correction |
| allocation-binding | **false** | R 2.96 % < 5 %; Δ −34.8; one replicated single-decision flag cannot carry a 20-decision null |
| handoff-material | **true** | 30.7 % exact at 40k vs 91.1 % at 2.5M, 11.6 % move change |
| handoff-too-late | **false** | late band 1.78 %, no value gain |

Only `handoff-material` fires, and it maps to "benchmark-measurement note only". **Stages 2, 3 and 4 were not
entered; no games were played; the 5,000-deck confirmation set (`seed 9500001`) was generated and never played.** A
candidate chosen now — after seeing that only R moved more than 5 % of *close* decisions, for example — would be a
post-hoc selection the plan forbids. The assignment's instruction "if a stage finishes early or fails its stop rule,
proceed to the next authorized stage or report the result" is satisfied by reporting.

## 7. What this means for the research question

The question was whether B's live move quality is limited by **search budget**, **search allocation**, or the
**endgame handoff**, rather than by the nearly uniform leaf-value bias PR #13 measured.

* **Budget: no.** 4× the nodes changes 1.5 % of moves; tripling depth in the late band changes 2.7 %. The search
  already reaches the move it will play before the budget is exhausted; ordinary decisions never move.
* **Allocation: no.** Moving the same compute into close decisions changes 6.7 % of them, and the CRN value of those
  changes is negative (−34.8, CI [−115.5, +37.9]); no arm-level correction survives.
* **Endgame handoff: not for the product.** The 40k→2.5M difference is real in the *simulation* configuration
  (+16.9/game, exact reference) but the server and browser already run at the larger budgets.
* **What remains:** the decision procedure itself — the root-confidence stop, the 2–3-ply depth schedule and the
  near-tie rule decide nearly every move before compute matters. The leaf bias is uniform (PR #13), so a level
  correction cannot help either. Any future gain must come from changing *which* close decisions are examined or how
  ties are broken, not from buying more nodes or more endgame states.

**Next distinct hypothesis (not run here, not claimed):** the root-confidence stop is the lever. Test, on a fresh
close-decision set and with the same CRN valuation, a predeclared change to the easy-stop/depth schedule (for example
`easyGap` 300 → 600 or a one-ply extension in the 100–300 gap band), and separately measure the server's 400 ms
endgame deadline against cold solve times. Neither is a score claim; both are falsifiable with this harness.

## 8. Limitations

* **No games.** The Stage-1 stop rule fired, so there are no paired scores, no replays and no independent re-simulation
  of games. The only verification is the deterministic re-run of 180 decisions (0 mismatches) and the state-hash checks.
* The value analysis rests on **26 decisions** (6/10/20 per arm). Its intervals are hundreds of points wide; the
  first-8-futures slice flips sign for D2/D4. That is an inconclusive value result, not evidence of harm.
* R carried **+7.6 %** more nodes than B, not exactly the same total.
* Endgame arms are **cold** on the frozen state; B's in-game solver memo is warm from pondering, so the cold B arm
  reproduces B's warm in-game move on 86.7 % of endgame states (E2.5M: 98.2 %). The difference is measured, not hidden
  (addendum 1). This does not affect the 40k-vs-2.5M comparison, which is made on identical states.
* The source stream is one 900-decision set; decision selection is deterministic but bounded to one seed.
* The server's 400 ms endgame behaviour is inferred from cold solve times, not measured on the server.

## 9. Compute, hashes, reproduction

Measured wall time of the study's own processes: select **564 s**, main search **60 s**, three endgame arms **114 s**
(the longest of three parallel processes), value phase **39 s** (four shards in parallel), recheck 1 s, verify 4 s,
latency 11.2 s idle + 6.4 s concurrent, summaries ≈ 3 s — **≈ 803 s (13.4 min) against the 530-minute cap**, with at
most 4 simulation processes at any time. The machine stayed usable throughout; the hosted app was not running and was
not modified.

Artifacts:

| what | where |
|---|---|
| frozen plan / addendum | `maze/scripts/WORKER-5-PLAN.md` (`d05dd71`) · `WORKER-5-ADDENDUM-1.md` (`ebb6c52`) |
| runners | `worker5Probe.ts`, `worker5Decks.ts`, `worker5Stage1.ts`, `worker5Latency.ts` |
| 900 frozen decisions + selection manifest | `maze/results/worker5/stage1/decisions.json` |
| 3,375 search records (values, moves, nodes, stops, expansions, ms) | `maze/results/worker5/stage1/search/` |
| raw per-move CRN returns (26 decisions, seeds, K) | `maze/results/worker5/stage1/value/`, `value-recheck/` |
| Stage-1 summary (all tables above) | `maze/results/worker5/stage1/summary.json` |
| determinism verification | `maze/results/worker5/stage1/verify.json` (180 re-runs, 0 mismatches) |
| latency raw samples | `maze/results/worker5/latency/idle-0.json`, `concurrent-{0,10,20,30}.json` |
| PR #13 latency audit | `maze/results/worker5/pr13-latency-audit.json` |
| hashes, seed ledger, commands, compute | `maze/results/worker5/MANIFEST.json` |

Reproduce (Windows, Node 24.15, `tsx`):

```
node --import tsx maze/scripts/worker5Decks.ts
node --import tsx maze/scripts/worker5Stage1.ts --phase select
node --import tsx maze/scripts/worker5Stage1.ts --phase search --band main
node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm B
node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm E160
node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm E2.5M
node --import tsx maze/scripts/worker5Stage1.ts --phase value --shard 0 --shards 4
node --import tsx maze/scripts/worker5Stage1.ts --phase summary
node --import tsx maze/scripts/worker5Stage1.ts --phase recheck      # only if summary.flags is non-empty
node --import tsx maze/scripts/worker5Stage1.ts --phase summary
node --import tsx maze/scripts/worker5Stage1.ts --phase verify
node --import tsx maze/scripts/worker5Latency.ts --tag idle --games 20 --start 0
node --import tsx maze/scripts/worker5Latency.ts --tag concurrent --games 10 --start 0   # ×4, starts 0/10/20/30
```

Every phase skips valid existing checkpoints; a state/seed/K mismatch aborts instead of regenerating. The endgame arms
must run in separate processes (shared solver memo). No phase was interrupted in this run.

## 10. Explicit classification

| result | classification |
|---|---|
| budget / allocation candidates | **failed the predeclared binding test** (rates 0.89 / 1.48 / 2.96 % < 5 %); not screened on decks |
| CRN value of the changed moves | **inconclusive** (26 decisions, intervals spanning zero, negative point estimates) |
| endgame 40k → 2.5M | **confirmed effect in the simulation configuration**, exact-reference +18.5 pts on 205 states ≈ +16.9/game; **not** a product change (server/browser already use ≥ that budget) |
| any game-score improvement | **none claimed**; no game was played |
| any deployment / Premium change | **none** |
