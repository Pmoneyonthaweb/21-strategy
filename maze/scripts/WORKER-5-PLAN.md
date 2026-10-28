# Maze worker 5 — is B limited by search budget, allocation, or endgame handoff?

**Status: plan frozen before any Stage-1 decision is selected or valued.** Branch
`research/freebuff-maze-worker-5`, based on `research/maze-loop-automation` at
`d57c3bb6078efe1b3ee48f0d48e01f31934a042f` (the same base as PR #13). Benchmark **B = `maze-lin-v1c`,
unmodified**. PR #13 stays open and unmerged; its failed candidate (`maze-lin-v1c-w4`) and its constant arm are
**not used here in any way** — no reuse, no retune, no re-evaluation. PRs #10–#12 are untouched. Nothing here deploys,
changes Premium, or edits a model.

## 0. Why this question

PR #13 measured B's leaf estimate on 480 new states: residual **+656.0** on average, positive on **98.0 %** of states,
sd 283. Its correction moved only 2.2 % of held-out decisions and failed four of seven screen gates (mean −0.8, P10
−295, <6,000 races 5 → 7, Perfect −2.0 pp) while raising the top of the distribution. The diagnosed reason is that the
leaf bias is nearly **uniform across sibling states**: a value model used only through differences cannot re-rank moves
when every sibling is shifted by the same amount.

That leaves three other places a decision can be wrong, and they are distinguishable:

1. **Budget** — B's 8,000-node search stops before the depth that would separate the moves.
2. **Allocation** — the same total nodes are spent on the wrong decisions (easy ones, or early ones).
3. **Endgame handoff** — B switches to the exact solver at 12 cards; before that it trusts the tree, after it trusts
   the solver's 40,000-state budget (simulation) or the worker's 2,500,000-state budget (live).

This study answers which of the three binds, and only then builds at most one finalist. A larger search is a
**comparator, not an oracle**: every disagreement is valued by independently seeded complete continuations under B's
own policy, and "deeper chose it" is never evidence by itself.

## 0a. Score-accounting semantics (checked before designing)

`modelFuture(...)` returns expected **additional** points from the state onward and excludes the banked score; for the
linear profile `stateValue = banked + modelFuture` (`src/engine/valueModel.ts`). All root values used below are
`expected FINAL score` per move (`rootValuesForSimulation` adds `s.score`; raw `SearchV2.search` values are future
points, so comparisons and margins are unaffected — the same constant is added to every move at a decision). A
rollout return is `final score after the action − score at the decision`, i.e. additional points, matching the
label semantics used by PR #13.

The benchmark B is the deterministic **simulation** configuration `OPTIMAL_SIM_SEARCH` (engine `optimal`): 8,000
search nodes, ×1.75 in tactical positions, ×2 for close decisions through the inherited root-confidence rule, exact
solver for the last **12** cards with **40,000** newly expanded states per decision, safety filter at the root, the same
rule at every ply, `bustPenalty` 0 + `safetyLeaf` off (SAFE_EVERYWHERE), `tieEpsilon` 25, endgame target 9,000/+1,500.
The **live** path is a different configuration: a 28 ms wall-clock deadline, exact endgame inside 12 cards, and the
background pre-search in a worker with a 2,500,000-state endgame budget. Where the two differ, this plan says which one
a result is about.

## 1. The latency discrepancy in PR #13 (verified, not repeated)

PR #13's report quotes "live move latency p95 39.5 / 40.0 ms, max 49.2 ms" from `maze/scripts/appPath.ts` on 20 games,
but **the raw per-decision samples and their command were not committed**, so the claim is not reproducible from the
branch. Its committed benchmark records do contain timings, and they are much larger:

| quantity in `maze/results/worker4/dev-300.json` | B run | candidate run |
|---|---|---|
| `decisionUs / cards` (mean ms per decision, per game), mean over 300 games | **64.14** (per-game p50 46.4, p95 175.3) | 62.24 (51.6, 153.3) |
| `maxDecisionUs` (slowest single decision of a game), median / p95 / max | **1,819.6 / 3,292.7 / 4,091.9 ms** | 2,079.8 / 3,214.0 / 3,687.1 ms |
| recorded thread count | 4 | 4 |

These are not contradictory measurements of one thing; they are **three different quantities**:

- the benchmark number is the **simulation** configuration (8,000 nodes **and** 40,000 exact-solver states per
  decision, no wall clock) run with **4 worker threads on 6 physical cores**, so every decision's wall clock includes
  CPU contention; `maxDecisionUs` is the maximum over a whole game's ~51 decisions, not a per-decision percentile;
- `appPath.ts` measures the **live** 28 ms `/` pre-search-fallback path in a single process, where the exact solver is
  time-limited rather than state-budgeted;
- the PR quoted a summary, not samples: warmup, concurrency and whether the number is per move or per game were not
  recorded.

**What this study does instead:** `maze/scripts/worker5Latency.ts` writes **every** per-decision sample (ms, card index,
cards remaining, source, depth, nodes, fallback flag) plus the exact command, machine, thread count and warmup rule, for
both configurations separately. No latency gate is marked verified from a summary.

## 2. Stage 1 — decision-quality diagnostic

### 2.1 Selection (fixed before any outcome)

* Source stream **seed `9200001`**, games `[0, 400)` (extended to `[0, 600)` **only** if a band is not full; the rule is
  mechanical, not outcome-based).
* Decks are played by **B's production simulation policy** (`chooseForSimulation` with `OPTIMAL_SIM_SEARCH`), so the
  snapshots are states B actually reaches. Snapshots are taken **after** the band's card is removed from the counts and
  **before** it is placed, at card indices:

| band | card index | cards left to come (`s.n`) | meaning |
|---|---|---|---|
| early | 6 | 45 | opening |
| middle | 22 | 29 | mid-deck |
| late | 36 | 15 | last third, **outside** the exact-endgame window |
| endgame | 42 | 9 | **inside** the 12-card window |

* Fill rule: for each game in ascending order, for each band index in ascending order, snapshot if the game is live and
  the band holds < **225** decisions. All four bands must reach 225; the mechanical extension covers early busts. Stop
  as soon as all bands are full. No snapshot is replaced, dropped or selected by its score, features, estimate or any
  future outcome. Total **900 decisions**.
* Close-margin grouping (computed at decision time, **not** from outcomes): gap between B's best and second-best root
  value on the production move list. **Close ≤ 100 points** (the production close-decision threshold), otherwise
  **ordinary**. Each band × group is reported separately.

### 2.2 Arms (same state, same production move list)

Production move list = `enumerateMoves(s, card, 3, …)` (dominated STAYs pruned, exactly what the searcher uses) with
immediately-busting moves removed when at least one non-busting move exists — the searcher's own root rule. The move of
an arm is `search.pickBest(s, card, moves, values)` on that list; the script asserts B's arm reproduces
`chooseForSimulation` (a mismatch is a hard error, not a warning).

| arm | configuration | purpose |
|---|---|---|
| **B** | `OPTIMAL_SIM_SEARCH` (8,000 nodes, endgame 12 / 40,000 states) | benchmark |
| **D2** | B with `nodeBudget` 16,000 | 2× budget |
| **D4** | B with `nodeBudget` 32,000 | 4× budget |
| **R** | B with `nodeBudget` 4,000 and `lateBoost { cards: 18, factor: 4 }` | **same total compute**, reallocated to the last 18 cards (timing probe: mean 5,626 nodes vs B's 5,647 on 30 decisions) |
| **E160** | endgame band only: `endgame.maxExpanded` 160,000 | does the 40,000-state solve finish more often? |
| **E2.5M** | endgame band only: `endgame.maxExpanded` 2,500,000 (= live worker) | does the live budget change the move? |

The three endgame arms run in **separate processes**, one arm per process, because `SearchV2` shares one memoised
`EndgameSolver` per configuration key and a large solve would otherwise warm the memo for the smaller arms. Per-arm
results are merged by state hash. D2/D4/R share no solver with anything (all bands are at `n ≥ 15`, outside the solver).

Per decision × arm record: chosen move `(hold, target)`, root value of every production move, best and second-best,
completed depth, nodes, `stoppedBy`, endgame states expanded, wall-clock ms, and the state hash. Compute cap for this
phase: **30 minutes** measured; it is expected to take under 15.

### 2.3 Valuing disagreements (CRN, independent streams)

For every decision where any of D2/D4/R differs from B, **every production move at that state** is valued with
`maze/src/labels.ts rolloutReturns`: complete continuations under `makeContPolicy(vm, cr, 800)` (B's policy at 800
nodes with a private 9-card/20,000-state solver), futures drawn from the visible remaining counts only, and the
**same sampled futures shared by every move** (common random numbers). Return = additional points from the decision.

* Stream A seed **`9210001`**, futures `deriveSeed(9210001, decisionId)`, block order fixed by the RNG.
* Sequential sampling: blocks of 8, **max 32**. After each block, stop when **every differing arm-vs-B pair** has a
  95 % normal-approximation half-width ≤ **100 points**; otherwise take 32. The rule looks at *all* differing pairs, so
  it cannot select a winner; it is a precision rule, not an effect-size rule.
* Per-decision cap 150 s of measured time; decisions valued in source order. Global cap **150 minutes** of measured
  rollout time; if it is hit, remaining disagreements are reported as unvalued — the sample is never extended later.
* Aggregate (primary): per arm, mean paired Δ `value(arm move) − value(B move)` over the decisions where that arm
  differs, 95 % interval by **cluster bootstrap over source games** (10,000 resamples, seed `20261101`), plus the share
  of decisions with Δ > 0 and the mean/median per-decision Δ. Fixed-K sensitivity: the **first 8 futures only**.
* **Recheck stream B, seed `9220001`**, same K as stream A, on decisions flagged as an apparent correction
  (Δ ≥ +50 and the stream-A 95 % interval lower bound > 0). A flag counts as **confirmed** only if stream B also has
  Δ > 0 with interval lower bound > 0. No new decisions are added to the recheck.

**Endgame band reference.** The 40,000-state solve is either exact (complete) or a fallback search. When the largest
budget completes, its values **are** the exact values — no rollouts are used or needed. Rollouts are used only for
endgame decisions where no arm completed, and then only on the production move list at that state (few cards left, so
they are cheap).

### 2.4 Stage-1 verdicts (predeclared)

* **budget-binding**: D2 or D4 changes ≥ 5 % of its band decisions **and** its confirmed mean Δ (stream A Holm-adjusted
  one-sided p < 0.05 across D2/D4/R, and stream-B recheck positive) is ≥ **+20 points**.
* **allocation-binding**: same test for R.
* **handoff-material**: ≥ 5 % of endgame decisions do **not** complete at 40,000 states, **and** the smallest larger
  budget changes the move on ≥ 2 % of endgame decisions. If instead the 40,000-state solve is incomplete but the
  move never changes, that is a **measurement limitation of the benchmark**, not a product defect, and no handoff
  candidate is built from it.
* **handoff-too-late**: at the late band (15 to come), D2/D4 change ≥ 5 % of decisions **and** the value test above is
  confirmed. This is the only evidence that would justify starting the exact solver at 13 cards.
* If **none** of these holds, the study stops after Stage 1 with a null result and the next distinct hypothesis; no
  games are played. (The assignment explicitly allows an early stop when a stop rule fires.)

## 3. Stage 2 — candidate freeze and development screen

A **second commit**, written only after reading the Stage-1 summary and before any Stage-2 game, freezes at most
**three** candidates chosen by the following mechanical rules (no other candidates are invented later):

| priority | if Stage 1 says | candidate (engine string; product mapping) |
|---|---|---|
| 1 | budget-binding | `optimal@m=maze-lin-v1c+nodes=X`, X = smallest confirmed of 16,000 / 32,000. Product mapping: pre-search node budget `OPTIMAL_PONDER_SEARCH.nodeBudget = X`; the 28 ms live fallback is unchanged. |
| 2 | allocation-binding | `optimal@m=maze-lin-v1c+nodes=4000+late=18x4`. Product mapping: pre-search budget 4,000 with late-game ×4; live fallback unchanged. |
| 3 | handoff-too-late | `optimal@m=maze-lin-v1c+eg=13`. Product mapping: `OPTIMAL_ENDGAME_CARDS = 13` in the live and worker configs; **live latency must be measured with that config** because the 28 ms path now solves two extra cards. |

If more than three qualify, keep the three with the largest confirmed Stage-1 mean Δ (ties broken by arm order
D2 < D4 < R < handoff). If a **handoff-material** finding exists without handoff-too-late, it is recorded as a
benchmark-measurement note only — no candidate.

Each candidate is run against B on the **same 500 fresh decks** (`seed 9300001`, `[9300001, 9300501)`), one
`pairedBenchmark.ts` invocation with all engines, 4 threads, replays written, then `verifyReplays.ts` re-simulates
**every** game through the UI engine.

**Gates (all must hold; multiplicity across candidates controlled):**

* paired mean ≥ **+20** and the **simultaneous** 95 % lower bound > 0 (max-|t| bootstrap over deck differences,
  10,000 resamples, seed `20261102`; Holm-adjusted one-sided p also reported);
* avoidable busts not higher than B;
* Perfect rate ≥ B − **1.0 pp**;
* 10th-percentile score ≥ B − **50**;
* games below 6,000 not higher than B;
* zero failed games and zero depth-0 fallbacks in both;
* live latency from **raw samples** (`worker5Latency.ts`, 20 games, first 100 decisions discarded as warmup, single
  process, idle machine): p95 ≤ **60 ms**, p99 ≤ **120 ms**, max ≤ **250 ms**; for candidates that raise the pre-search
  budget, pre-search p95 ≤ **500 ms** (the recorded player pace is 1.3–2.5 s per card).

Candidates failing a safety or latency gate stop immediately (their remaining decks are not played). A candidate is
eligible for Stage 3 only if every gate passes; the finalist is the eligible candidate with the largest simultaneous
lower bound.

## 4. Stage 3 — separate selection (1,000 new decks)

Only if a finalist exists. **Seed `9400001`**, `[9400001, 9410001)`, paired against B, replays + independent replay,
same metric table. **Stricter gates, no tuning after seeing these results:**

* paired mean ≥ **+30** and 95 % CI lower bound > **+5** (a gain must be both positive and materially large);
* 10th percentile ≥ B − **25**;
* games below 6,000 not higher; Perfect ≥ B − **0.5 pp**; avoidable busts not higher;
* zero failures/fallbacks; latency gates as in Stage 2 (raw samples, same harness).

If no finalist passes, the study **stops**: Stage 4 is not run, the failed results are preserved, and the report names
the next distinct hypothesis.

## 5. Stage 4 — untouched confirmation (5,000 new decks)

Only if Stage 3 passes. **Seed `9500001`**, `[9500001, 9505001)`, 250-deck shards through `confirmShards.ts`, 4 threads,
resumable: a shard whose file exists is skipped, so an interruption resumes the same decks. The runner prints only
shard start/end, never scores; **no partial confirmation score is inspected and no setting changes mid-run**.

Gates: paired mean 95 % CI lower bound > 0 **and** mean ≥ +20; P10 ≥ B − 50; <6,000 not higher; Perfect ≥ B − 1.0 pp;
avoidable busts not higher; zero failures; latency gates from raw samples. Every game independently re-simulated.
A passing confirmation is evidence for review, not permission to deploy.

## 6. Reserved ranges and seed ledger

All ranges are above every existing range (`maze/config/seeds.json` ≤ 8500001), above PR #10's reserved
`[8640001, 8645001)` and disjoint from PR #13's `[9000001, 9000301)` dev / `[9100001, 9105001)` confirmation. The
reservation script (`maze/scripts/worker5Decks.ts`) generates all five deck files, proves zero hash collisions against
**every existing `maze/decks/*.json`** (including PR #13's two files), against PR #10's reserved range and within/between
the new sets, and refuses to write otherwise.

| purpose | seed | range / count | file |
|---|---|---|---|
| Stage-1 source games | `9200001` | `[9200001, 9200601)` reserved, first 400 used | `maze/decks/worker5-src-600.json` |
| Stage-1 CRN stream A | `9210001` | `deriveSeed(9210001, decisionId)` | — |
| Stage-1 CRN recheck stream B | `9220001` | `deriveSeed(9220001, decisionId)` | — |
| Stage-2 development | `9300001` | `[9300001, 9300501)` · 500 | `maze/decks/worker5-dev-500.json` |
| Stage-3 selection | `9400001` | `[9400001, 9410001)` · 1,000 | `maze/decks/worker5-select-1000.json` |
| Stage-4 confirmation | `9500001` | `[9500001, 9505001)` · 5,000 | `maze/decks/worker5-conf-5000.json` |
| latency probe | `9600001` | `[9600001, 9600041)` · 40 | `maze/decks/worker5-lat-40.json` |
| bootstraps | `20261101` / `20261102` / `20261103` / `20261104` | Stage 1 / 2 / 3 / 4, 10,000 reps each | — |

**Never used:** PR #10's `[8640001, 8645001)`, PR #12's `[6000001 …]` states, PR #13's candidate models and its decks
(except as collision references), and the timing-only probe seed `9900001`.

## 7. Compute budget and caps

Machine: AMD Ryzen 5 5600X (6 cores / 12 threads), 47.9 GiB, Node v24.15.0, Windows. **Maximum 4 simulation workers**
at any time; the hosted app is not running during the study and is not modified. Measured compute caps (wall clock of
the study's own processes, not idle waiting):

| stage | cap | expected |
|---|---|---|
| Stage 1 search (900 × 4 arms + 225 × 3 endgame arms) | 30 min | 10–15 min |
| Stage 1 CRN valuation | 150 min | 60–120 min |
| Stage 2 (4 engines × 500 decks) | 60 min | 30–40 min |
| Stage 3 (2 × 1,000 decks) | 30 min | 15–20 min |
| Stage 4 (2 × 5,000 decks, sharded) | 240 min | 150–180 min |
| latency + replays + verification | 20 min | 10 min |
| **total** | **530 min (8.8 h)** | — |

If a cap is reached, the stage reports the partial result; a sample is never extended after seeing its scores.

## 8. Fail-closed, resumable execution

* Every stage writes a **manifest** first: plan commit + plan sha256, rules version, model file hash, the hashes of
  every input file it reads (engine, labels, decks, simulator, benchmark), the exact arm configurations, seed ledger,
  sample sizes and bootstrap seeds. A later run compares its manifest to the stored one and **aborts on any mismatch**
  (no silent regeneration of different samples).
* Stage 1: one atomically renamed JSON file per decision per arm (`search/d-####.json`) and one per valued decision
  (`value/d-####.json`), each carrying the state hash, the seed, K and the raw per-move returns. Resume = skip existing
  valid files; a file that fails its hash/seed/K check aborts the run.
* Stage 2/3: `pairedBenchmark.ts` writes its result only at the end; a killed run is simply re-run on the same decks.
* Stage 4: `confirmShards.ts` resumes at the next missing shard; the merge refuses gaps, mixed deck sets, mixed record
  layouts or mixed engine lists.
* Progress is appended to `maze/results/worker5/progress.txt` with ISO timestamps and measured elapsed time per stage.

## 9. Deliverables

Committed plan (this file, before outcomes); the Stage-2 freeze commit (before any Stage-2 game); scripts; the 900
Stage-1 decisions with every arm's values, moves, nodes, `stoppedBy`, expansions and ms; raw per-action CRN returns with
their seeds; Stage-1 summary JSON + tables; candidate configs and the exact engine strings; 500/1,000/5,000-deck paired
results with per-deck replays; independent re-simulation output; raw latency samples and the measurement command; hashes
of every artifact; exact commands; checkpoint/resume instructions; compute and wall time; and an unmerged PR titled
`Maze worker` into `research/maze-loop-automation`. The report states explicitly whether each stage **failed its
screen**, was **inconclusive**, showed a **confirmed improvement**, or a **confirmed regression**, and never converts
development or selection evidence into a score claim.

## 10. What this study does not do

No model training or weight change; no rules or safety-filter change; no change to B; no PR #13 candidate reuse; no
PR #10 confirmation decks; no deployment, no Premium change; no claim from development or selection data; no engine
code change (the study is scripts + data only).
