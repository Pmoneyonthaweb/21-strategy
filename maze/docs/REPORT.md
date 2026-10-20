# REPORT – maze knowledge vs Optimal-8 on the reserved 1,000 decks

## Part 1 – PREDECLARED (written 2026-10-05, before any maze model was trained; committed before the final run)

**Decks.** `maze/decks/final-1000.json` (set SHA-256 `75f8da6bdb47808db5c1f65dfadcf9774bd0504d57bd19cd1c109c5b035985bc`):
1,000 unique shuffles of the 52-card rank deck (4 × A–9, 16 ten-value), `shuffledDeckIndices(createRng(deriveSeed(8000001, i)))`
– the app's own generator. Whether the real game shuffles the same way is unknown; uniform shuffles are assumed.
Never used for training, tuning or model selection.

**Engines.** OLD = `optimal` (frozen Optimal-8, docs/BASELINE.md). NEW = `optimal@m=<frozen candidate>` – the same search,
settings, safety restriction and endgame, only the leaf value model replaced. Both use `OPTIMAL_SIM_SEARCH`
(deterministic 8,000-node budget). Because the candidate is the same model class (same 103 features, same inference
code), the cost per node is the same; the equal-budget comparison (A) and the practical-settings comparison (B)
therefore coincide in the simulator, and app-facing latency is measured separately for both models with the app's
live path (28 ms budget). Untimed score benchmark: the game clock is not modelled.

**Run.** `scripts/pairedBenchmark.ts --engines optimal,<new> --decks maze/decks/final-1000.json --games 1000 --threads 3`
(both engines in one invocation, same thread partition), then `maze/scripts/compare.ts` (paired bootstrap, 10,000
resamples, fixed seed), per-deck CSV, replays and the difference study.

**Acceptance criteria – ALL must hold to call NEW stronger and make it the app's default engine:**
1. Correctness: maze tests, app tests and the Rust parity check pass on the committed code; 0 avoidable busts and
   0 failed games for NEW on the final decks.
2. Improvement: the **lower bound of the 95 % paired bootstrap interval of the mean score difference (NEW − OLD) > 0**.
3. Latency / resources (app live path, same machine, idle): NEW's p95 decision time ≤ OLD's p95 + 5 ms and NEW's
   maximum ≤ 100 ms; model artifact ≤ 1 MB; first-recommendation (load) time ≤ OLD's + 50 ms.
4. Low tail: NEW's 10th-percentile score ≥ OLD's − 100 points, and NEW's number of games below 6,000 ≤ OLD's × 1.2 + 2.

If 2 fails, the result is reported as inconclusive (or worse), NEW stays an experimental, explicitly selected engine,
and the final decks are spent: a revised candidate needs fresh held-out decks. No tuning on these results.

**Frozen candidate (recorded before the final run):** `maze-lin-v1c` – prior-regularised refit of streak-full-v2
(λ 30, β 1, α 0) on gen-v2 + gen-v3; `src/strategies/generated/maze-lin-v1c.ts` sha256
`9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`, model.json
`b2c29f43a044cfe832fe09a53e7f6d7b203fdff776ba1685a6282380c35031c1`. Chosen on the dev decks only (EXPERIMENTS E10 – E11).

## Part 2 – results (run 2026-10-05 17:25 – 18:15 UTC, cloud container, commit c7e2195, 3 threads, one invocation)

Files: `maze/results/final/final.json` (both engines), `final-compare.{md,csv,summary.json}` (per-deck table, paired
bootstrap 10,000 resamples), `replays/*.jsonl` (every card and move), `diff-study.md`.

| metric | OLD optimal | NEW optimal@m=maze-lin-v1c |
|---|---|---|
| Mean score | 8,800 | 8,850 |
| Median | 9,050 | 9,050 |
| 10th percentile | 7,045 | 7,200 |
| Games ≥ 9,000 | 51.2 % | 53.2 % |
| Games < 6,000 | 14 | 18 |
| Perfect (no-bust) games | 78.5 % | 80.9 % |
| Busts / game (forced · avoidable) | 0.28 (0.28 · 0) | 0.26 (0.26 · 0) |
| Holds used / game | 1.81 | 1.75 |
| Failed games / depth-0 fallbacks | 0 / 0 | 0 / 0 |

**Paired difference NEW − OLD: +49.8 points, 95 % bootstrap interval [−23.9, +118.7]**; median 0; NEW higher on 403,
tied 255, lower 342 decks. Per-deck SD of the difference 1,170 (SE 37).

### Criteria
| # | criterion | measured | verdict |
|---|---|---|---|
| 1 | tests / parity; 0 avoidable busts, 0 failed games | app 636 + 1 expected fail, maze 10/10, Rust 6/6, parity |Δ| = 0; NEW 0 avoidable busts, 0 failed | **pass** |
| 2 | lower 95 % bound > 0 | −23.9 | **FAIL** |
| 3 | live p95 ≤ old + 5 ms, max ≤ 100 ms, artifact ≤ 1 MB, load ≤ old + 50 ms | `latency.ts`, 30 dev games, idle CPU, two alternating runs each: p95 49.2 / 47.6 ms vs 48.9 / 47.2 ms; max 50.0 ms; 9.2 kB; load 32 – 36 ms vs 34 – 35 ms | **pass** |
| 4 | P10 ≥ old − 100; games < 6,000 ≤ old × 1.2 + 2 | 7,200 vs 7,045; 18 ≤ 18.8 | **pass** (the second only just) |

**Verdict: INCONCLUSIVE.** The point estimate favours the maze model (+50, also +74 on the 800 dev decks), but the
interval includes zero, so by the rule fixed in Part 1 NEW is **not** called stronger. Optimal-8 remains the app's
default; `maze-lin-v1c` stays available as the explicitly selected experimental engine. The final decks are spent:
any revised candidate needs fresh held-out decks.

### What the difference study shows (`diff-study.md`, 13 decks selected by rule)
* The engines first diverge EARLY: median at card 7 (10 % by card 3, 90 % by card 27); 75 of 1,000 games are identical.
  At that first divergence the two moves are typically within 1 – 15 points of each other in BOTH engines' own search
  values – near-ties that the refit breaks the other way.
* From that card the boards differ, so the deck's cards fall differently; per-deck swings of ±4,000 – 7,500 points (the
  largest gains and losses) follow from near-tie choices whose independent estimates (64 shared futures from the visible
  counts) are within noise (e.g. −108 ± 167, +12 ± 182). These swings are luck after divergence, not decisive moves.
* Consequence: the paired design removes the deck's luck only until the first divergence; the remaining per-deck SD
  (1,170) means a true +50 needs ≈ 2,100 decks to reach the bound with 50 % power and ≈ 4,300 for 80 %.
* NEW's style: fewer busts (0.26 vs 0.28 / game; Perfect +2.4 pp), slightly fewer Holds, a little less streak score
  (−19 points / game) – a more conservative game, unlike the phase-5 failure (optimal-lin-v1, −89.9) that over-risked.

### Honest limits
Untimed simulator, uniform shuffles assumed, the app's generator for decks; all runs on the cloud container (Xeon 2.1 GHz
× 4), none on the desktop. Labels are values of the continuation policy π_c or n-step bootstrapped (`trunc`), not
optimal values, except the exact small endings.

## Part 3 – CONFIRMATION, PREDECLARED (written 2026-10-05 18:25 UTC, after Part 2, before the confirmation run)

Why: Part 2 was inconclusive with a positive point estimate; at the measured per-deck SD (1,170) a true +50 needs
≈ 4,300 decks for 80 % power. Nothing is re-trained or re-selected: the candidate stays **maze-lin-v1c exactly as frozen**
(hashes above).

**Decks.** `maze/decks/final2-5000.json` – 5,000 fresh decks, seed 8,100,001, set SHA-256
`e16c8871669b07461112765231c24c1471414695f699c7714a8afba400d1d54d`; no overlap with dev / dev2 / final or with any
training source game (`checkLeakage.ts`, 6,800 reserved decks, 0 overlaps). Disclosure: decks 0 – 3 were played once
in a smoke test of the shard runner (after the freeze); they stay in the set, nothing depended on them.

**Run.** `maze/scripts/confirmShards.ts --engines "optimal,optimal@m=maze-lin-v1c" --decks maze/decks/final2-5000.json
--games 5000 --shard 250 --out maze/results/final2` (resumable shards of 250; both engines in one invocation per shard,
so every deck is paired whatever machine or thread count ran it), then `compare.ts --result maze/results/final2/merged.json`.

**Criteria (all must hold to make maze-lin-v1c the app's DEFAULT engine), judged on final2 ALONE** (the 1,000-deck
final is reported, not pooled):
1. 0 avoidable busts and 0 failed games for NEW; tests and parity pass on the committed code.
2. Lower bound of the 95 % paired bootstrap interval of the mean difference (NEW − OLD) > 0.
3. Latency / resources: as measured in Part 2 for the same model file (unchanged).
4. NEW P10 ≥ OLD P10 − 100, and NEW games below 6,000 ≤ OLD × 1.2 + 2.

If 2 fails: Optimal-8 stays the default and the maze engine stays experimental; final2 is then spent too.

## Part 4 – confirmation results (2026-10-05 18:24 – 22:30 UTC, cloud container, 20 shards of 250, 4 threads)

The container was restarted once (≈ 21:30 UTC) during shard 3,250; the 13 finished shards were kept and the interrupted
shard re-ran from its start (shard files are written only when complete). Files: `maze/results/final2/` – `shards/`,
`replays/`, `merged.json`, `final2-compare.{md,csv,summary.json}`.

| metric | OLD optimal | NEW optimal@m=maze-lin-v1c |
|---|---|---|
| Mean score | 8,782 | 8,841 |
| Median | 9,000 | 9,000 |
| 10th percentile | 7,050 | 7,150 |
| Games ≥ 9,000 | 50.2 % | 51.6 % |
| Games < 6,000 | 126 | 113 |
| Perfect (no-bust) games | 77.4 % | 79.1 % |
| Busts / game (forced · avoidable) | 0.29 (0.29 · 0) | 0.27 (0.27 · 0) |
| Failed games / depth-0 fallbacks | 0 / 0 | 0 / 0 |

**Paired difference NEW − OLD: +58.8 points, 95 % bootstrap interval [+28.1, +91.0]** (10,000 resamples); NEW higher on
1,845, tied 1,387, lower 1,768 of 5,000 decks.

| # | criterion (Part 3) | measured | verdict |
|---|---|---|---|
| 1 | 0 avoidable busts, 0 failed; tests / parity on committed code | 0 and 0; app code (`src/`, `scripts/`) byte-identical to the frozen commit c7e2195, on which app 636 + 1 expected fail, maze 10/10, Rust 6/6, parity |Δ| = 0 passed | **pass** |
| 2 | lower 95 % bound > 0 | +28.1 | **pass** |
| 3 | latency / resources (same model file) | Part 2: p95 +0.3 – 0.4 ms, max 50 ms, 9.2 kB, load unchanged | **pass** |
| 4 | P10 ≥ old − 100; games < 6,000 ≤ old × 1.2 + 2 | 7,150 vs 7,050; 113 ≤ 153.2 | **pass** |

**Verdict: maze-lin-v1c is STRONGER than Optimal-8 by every predeclared criterion** – by about +59 points a game
(≈ 0.7 %), with fewer busts and a better low tail. Consistent with the earlier runs: dev +74 (800 decks,
selection-biased), final +50 (1,000 decks, inconclusive). Per Part 3 it qualifies as the app's default engine; that
switch is a product change left to the owner (`src/config/presets.ts` `DEFAULT_PRESET`, see HANDOFF).
Limits unchanged: untimed simulator, uniform shuffles, cloud machine only.

## Part 4b – independent verification (added 2026-10-06; Parts 1 – 4 above are left exactly as written)
Every number of Parts 2 and 4 was recomputed without the benchmark's records or `compare.ts`: the replays were
re-simulated with the app's UI game engine and the statistics computed in Python (`docs/VERIFICATION.md`). All match;
an independent bootstrap of the 5,000-deck confirmation gives [+26.5, +90.0] (reported [+28.1, +91.0], Monte-Carlo
variation). Note on Part 3's heading: "18:25 UTC" was an approximate time typed into the text; git shows the
predeclaration committed at 18:23:39 and the run log shows the first shard starting at 18:23:47 – the order is genuine.
The 4-deck smoke test (decks 0 – 3, 18:21 – 18:22) preceded both and is disclosed in Part 3.

---

# v2 evaluation

## Part 5 – PREDECLARED (written and committed 2026-10-06 before any game on final3 or final4)

**Identities** (docs/IDENTITIES.md): A = `optimal` (Optimal-8, streak-full-v2), B = `optimal@m=maze-lin-v1c` (unchanged),
**C = `optimal@m=maze-lin-v2a`** (sha256 2432ca10…6daa, model.json 06fc84e9…e1e9). Same rules (r130489e2), same search code
and settings (`OPTIMAL_SIM_SEARCH`, 8,000 nodes), same no-avoidable-bust restriction, same information (one card at a
time + counts). Untimed simulator benchmark – the game clock is not modelled.

**Decks** (reserved 2026-10-06 before any v2 work, never used for training, mining, tuning or selection):
* `maze/decks/final3-1000.json` – seed 8,200,001, set SHA-256 8b80a013e2d1188701779f8fe27e64001192462d048db5c58538cebf1a3de955 – PRELIMINARY.
* `maze/decks/final4-5000.json` – seed 8,300,001, set SHA-256 616f21a4cb44348757c324a6f76f3a9f08aefe0a4687ee54644f72d0b9e02e9c – PRIMARY CONFIRMATION.
Sample sizes are FIXED (1,000 and 5,000); no decks are added, no test is repeated.

**Procedure.** For each set: `maze/scripts/confirmShards.ts --engines "optimal,optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a"
--decks <set> --games <n> --shard 250 --threads 4 --out maze/results/<set>` (all three engines on the same decks in the
same invocation per shard), then `compare.ts` for C−B, C−A, B−A, and the independent check (`verifyReplays.ts` with the UI
engine + `stats_independent.py`). final3 runs first and is reported as preliminary; final4 runs regardless of final3's
result; nothing is retrained or reselected in between (a change would retire both sets).

**Metrics** per engine: mean, median, P10, SD, min / max, ≥ 9,000 rate, < 6,000 rate, completion and Perfect rates,
forced and avoidable busts, Holds, simulator decision time, fallbacks, failures. Paired (per comparison): mean
difference, 95 % paired bootstrap interval (10,000 resamples), higher / tied / lower, per-deck CSV.

**Acceptance – C is called better than B only if ALL hold, judged on final4 (primary); C − A is secondary:**
1. Correctness: maze tests, app tests, Rust tests and parity pass on the committed code; C has 0 avoidable busts and
   0 failed games on final4 (counted independently by the UI-engine re-simulation).
2. Improvement: lower bound of the 95 % paired bootstrap interval of C − B on final4 **> 0**.
3. Latency / memory (app live path, `latency.ts`, 30 dev games, idle CPU, three alternating runs per model, criterion on
   the MEDIAN of the three runs' statistics): C p95 ≤ B p95 + 5 ms; C max ≤ 100 ms; artifact ≤ 1 MB; first
   recommendation ≤ B + 50 ms; RSS ≤ B + 20 MiB. Cloud container only – Windows desktop timing remains pending.
4. Low tail vs B on final4: C P10 ≥ B P10 − 100, and C games below 6,000 ≤ B's × 1.2 + 2 (the guardrail of Part 1).

Expected outcome, stated in advance: on the consumed final2 decks C − B was +10.8 [−16.7, +37.7]; at that effect size
this test has ≈ 10 % power, so the most likely verdict for C vs B is INCONCLUSIVE. If C fails, B stays the current
best model and the app is unchanged. Whatever the result, this task does not change the app's default engine (A); a
default change would only be proposed in the report.

## Part 6 – PRELIMINARY results on final3-1000 (run 2026-10-06 07:31 – 10:33 UTC, cloud, 4 shards × 250, 4 threads)
Two container restarts interrupted shard 250 (twice); finished shards were kept and the shard re-ran from its start.
Nothing about C was changed after these results. Files: `maze/results/final3/` (shards, replays, merged.json,
`C-vs-B.*`, `C-vs-A.*`, `B-vs-A.*`, `verify-resim.csv`).

| metric | A optimal | B maze-lin-v1c | C maze-lin-v2a |
|---|---|---|---|
| Mean | 8,845 | 8,858 | 8,868 |
| Median | 9,000 | 9,000 | 9,000 |
| P10 | 7,150 | 7,200 | 7,245 |
| Perfect (no bust) | 77.7 % | 79.2 % | 80.4 % |
| Busts / game (forced · avoidable) | 0.28 (0.28 · 0) | 0.27 (0.27 · 0) | 0.26 (0.26 · 0) |
| Games < 6,000 | 16 | 22 | 16 |

| paired (1,000 decks) | mean | 95 % bootstrap | higher / tied / lower |
|---|---|---|---|
| **C − B** | **+9.8** | [−48.0, +68.6] | 281 / 429 / 290 |
| C − A | +22.9 | [−55.0, +101.8] | 400 / 177 / 423 |
| B − A | +13.2 | [−58.3, +85.0] | 341 / 283 / 376 |

Independent check (UI-engine re-simulation, Python statistics): 0 problems, 0 avoidable busts for all three engines,
C − B +9.80, own bootstrap [−47.0, +68.3]. Preliminary verdict: all three comparisons inconclusive at 1,000 decks.
C − B is in line with the development estimate (+10.8 on consumed final2). final4-5000 is running unchanged (Part 5).

## Part 7 – PRIMARY CONFIRMATION results on final4-5000 (run 2026-10-06 10:33 – 16:34 UTC, cloud, 20 shards × 250, 4 threads)
Three container restarts interrupted shards 2,000 and 4,000 (and final3's 250 earlier); each interrupted shard re-ran
from its start, finished shards were committed as they completed. Engine / search / model / benchmark code is
byte-identical to the frozen commit 1f38ea7 throughout (`git diff 1f38ea7 -- src scripts maze/src` empty; the shard
`commit` stamps differ only because results were committed during the run). Files: `maze/results/final4/` (shards,
replays, merged.json, `C-vs-B.*`, `C-vs-A.*`, `B-vs-A.*`, `verify-resim.csv`), `maze/results/latency-v2-B-C.txt`.

| metric | A optimal | B maze-lin-v1c | C maze-lin-v2a |
|---|---|---|---|
| Mean | 8,805 | 8,858 | 8,882 |
| Median | 9,000 | 9,050 | 9,050 |
| P10 | 7,100 | 7,150 | 7,200 |
| SD | 1,336 | 1,292 | 1,277 |
| Min / max | 0 / 12,750 | 0 / 12,750 | 0 / 12,900 |
| ≥ 9,000 | 52.0 % | 53.5 % | 53.9 % |
| < 6,000 | 112 (2.24 %) | 102 (2.04 %) | 95 (1.90 %) |
| Deck completed | 99.0 % | 99.3 % | 99.2 % |
| Perfect (no bust) | 77.5 % | 79.2 % | 79.8 % |
| Busts / game (forced · avoidable) | 0.30 (0.30 · 0) | 0.27 (0.27 · 0) | 0.26 (0.26 · 0) |
| Holds / game | 1.79 | 1.74 | 1.73 |
| Simulator ms / decision p50 / p95 (shared CPU) | 55.5 / 197.6 | 64.5 / 212.0 | 67.6 / 216.9 |
| Fallbacks · failed games · timeouts | 0 · 0 · n/a (untimed) | 0 · 0 · n/a | 0 · 0 · n/a |

(The 0 is deck 2,350: three forced busts early for all three engines – no avoidable bust.)

| paired (5,000 decks) | mean | 95 % bootstrap (compare.ts) | independent bootstrap | higher / tied / lower |
|---|---|---|---|---|
| **C − B (primary)** | **+24.0** | **[−1.8, +50.2]** | [−2.2, +50.0] | 1,483 / 2,145 / 1,372 |
| C − A (secondary) | +77.2 | [+43.0, +113.2] | [+42.3, +111.7] | 2,189 / 786 / 2,025 |
| B − A | +53.2 | [+22.0, +85.0] | [+22.4, +83.9] | 1,851 / 1,351 / 1,798 |

Per-deck differences: `C-vs-B.csv`, `C-vs-A.csv`, `B-vs-A.csv`.

### Criteria (Part 5)
| # | criterion | measured | verdict |
|---|---|---|---|
| 1 | tests / parity on committed code; C 0 avoidable busts, 0 failed games | app 636 + 1 intentional expected fail (47 files), maze 11/11, Rust 6/6, parity |Δ| 0; C: 0 avoidable (UI-engine count), 0 failed | **pass** |
| 2 | lower 95 % bound of C − B > 0 on final4 | −1.8 (independent −2.2) | **FAIL** |
| 3 | latency / memory (median of 3 alternating runs, idle cloud CPU) | p95 C 49.0 vs B 49.1 ms; max C 50.2 ms (≤ 100); first rec. 29.0 vs 30.2 ms; RSS +52 vs +55 MiB; artifact 9.2 kB | **pass** (cloud only; desktop pending) |
| 4 | low tail vs B: P10 ≥ B − 100; < 6,000 ≤ B × 1.2 + 2 | 7,200 vs 7,150; 95 ≤ 124.4 | **pass** |

**Verdict: C is NOT shown to be better than B.** The predeclared improvement criterion fails by a narrow margin
(+24.0, interval [−1.8, +50.2]); the sample size was fixed in advance and no decks are added. **B (maze-lin-v1c) remains
the current best reported model**; the app is unchanged (default A, selectable maze engine B).

What the evaluation does establish:
* B's gain over A is confirmed on fresh decks: **+53.2 [+22.0, +85.0]** (earlier +58.8 on final2) – the v1 result holds.
* C − A +77.2 [+43.0, +113.2]: C is clearly better than the original engine, and the point estimates order
  A < B < C on every set (final3 +9.8, final4 +24.0, consumed final2 +10.8 for C − B), with no low-tail cost (fewer games
  below 6,000, higher P10, more Perfect games). The evidence is consistent with a small C − B gain of about +10 … +25
  points per game, which the predeclared test could not confirm (its power at that size was low – stated in advance).
* Proposal (not made): no default change. If the owner wants C in the app, it could replace B as the selectable maze
  engine on the strength of "not worse than B, better than A" – but that is a judgement beyond the predeclared rule.
