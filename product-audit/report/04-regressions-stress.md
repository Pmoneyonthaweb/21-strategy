## Regressions, failures and stress cases

This section answers three questions. Did any benchmark game fail? When two engines scored very differently on the same deck, whose decision was actually better? And how do the engines behave in hand-picked hard positions?

Names used throughout: **Last Gen** = `optimal-6@6c036de`, **Latest** = `optimal-8@a15df05` (script name `optimal`), **Experimental** = `optimal-8-maze-v1c@a15df05` (`optimal@m=maze-lin-v1c`), **Undo engine** = `blitz-optimal-8-v1@a15df05`. Mode `bust` = "52 Card Bust" (repo: Triumph 21, rules r130489e2). Mode `undo` = "52 Card Undo" (repo: 21 Blitz, rules r56d027b6). **The mode mapping is inferred and must be confirmed by the owner** (BENCHMARK_METHOD.md §1). "Hold" and "STAY" are the same action (survey-rules.md, line 75).

How we label claims:

- **Confirmed** means a measurement, an exact calculation or a re-run shows it.
- **Hypothesis** means it is the most likely explanation, but nothing measured proves it.

---

### 1. Failures: crashes, invalid actions and timeouts

**Result: none. All 6,000 recorded games finished without a crash, an invalid action or a timeout.** (Source: `BENCHMARK_SUMMARY.json` → `failures: []` and `engines.*.failures`. `BENCHMARK_RESULTS.csv`: the `failure` column is empty in all 6,000 rows.)

- **What the 6,000 games are.** 4,000 are evaluation games: 3 bust engines × 1,000 plus the Undo engine × 1,000. The other 2,000 are 1,000 Last Gen parity games (HEAD copy) and 1,000 supplementary Undo games (arm `base`) (`BENCHMARK_SUMMARY.json` → `gameCounts`; `BENCHMARK_RESULTS.csv`, column `role`). Last Gen and Experimental are unsupported in Undo mode (`modes.undo.unsupported`).
- **Two after-the-fact decisions stand behind this result.** Latest's bust timings were replaced by a decision-identical re-run (FIXES.md F6, below). Two Undo games flagged by the reference scorer were classified as a recording bug, not as invalid actions (FIXES.md F5, below). Both decisions were made after the final run.

The failure rules were fixed before the runs (BENCHMARK_METHOD.md §4; `BENCHMARK_SUMMARY.json` → `failureRules`):

- **Crash.** The engine throws an error. The game scores 0 in the headline result.
- **Invalid action.** The independent reference scorer rejects the game. The game scores 0.
- **Timeout.** Any single decision takes longer than 10,000 ms. The game scores 0.

| mode | engine | games | crashes | invalid actions | timeouts | independent replay check | slowest single decision (valid timings) |
|---|---|---:|---:|---:|---:|---|---:|
| bust | Last Gen | 1,000 | 0 | 0 | 0 | 1,000 OK ¹ | 8,827.3 ms |
| bust | Latest | 1,000 | 0 | 0 | 0 | 1,000 OK | 7,182.5 ms ² |
| bust | Experimental | 1,000 | 0 | 0 | 0 | 1,000 OK | 8,464.4 ms |
| bust | Last Gen, HEAD copy (parity check only) | 1,000 | 0 | 0 | 0 | 1,000 OK | 8,912.6 ms |
| undo | Undo engine (arm `none`, shipping behaviour) | 1,000 | 0 | 0 | 0 | 960 OK + 38 OK by reconstruction + 2 breakdown-only mismatches ³ | 492.9 ms |
| undo | Undo engine (arm `base`, supplementary) | 1,000 | 0 | 0 | 0 | 1,000 OK | 483.4 ms |

Sources: `BENCHMARK_SUMMARY.json` → `modes.*.engines.*.failures` and `maxSingleDecisionMs`; `reference/verify-final.csv` (5,000 rows: 4,960 OK, 38 OK_RECONSTRUCTED, 2 MISMATCH).

¹ Revision 6c036de cannot write replays. The replays checked for Last Gen therefore come from the HEAD copy, whose 28 recorded result fields match the historical run on 999 of 1,000 decks (`BENCHMARK_SUMMARY.json` → `modes.bust.parityLastGenHistoricalVsHeadCopy`). The exception is deck `bust-final-0153` (see §2.6). On that deck the historical engine's own moves, recorded by re-running its thread block in the 6c036de worktree, were re-played by the reference scorer (score 11,400, 27 fields, 0 mismatches; `reference/verify-parity153.log`) and by the app's rules engine (`reference/appReplay-parity153.json`) (FIXES.md F7, F14). The app's rules engine (`applyCard`) also re-played all 3,000 final bust replays: 0 score, deck or end mismatches and 0 illegal moves (`reference/appReplay-final.json`; FIXES.md F15).
² From the re-run described below, made awake on AC power (FIXES.md F6). The machine was on battery when the final run started (ENVIRONMENT.txt; FIXES.md F6), and the power source was not recorded for the later runs. The stress run (§3) overlapped Experimental's run. So the maxima in this column are not strictly comparable with each other.
³ Classified as a recording bug, not an invalid action (FIXES.md F5). This classification was decided after the final run. See the paragraph below.

**The two Undo-mode "mismatches" (`undo-final-0287`, `undo-final-0985`): a recording bug in the breakdown counters.**
- The score, busts, terminal awards, time and move legality all agree with the reference scorer.
- Only the breakdown counters disagree: `ptsHands` (6,400 vs 6,800 and 5,800 vs 6,400) and `clears` (14 vs 15 and 15 vs 16) (`reference/verify-final.csv`).
- **Reproduced:** a fresh re-run gave the identical mismatch (FIXES.md F5).
- **Likely cause, from code reading:** the recovery branch of `simulateBlitzGame` (src/engine/blitzPlanning.ts) re-places the previous card without adding that placement's hand points and clear to the counters. This fits the one-clear shortfall in both games. It was not tested with a patched run.
- **Disclosure.** This classification was decided after the final run (FIXES.md F5, "after final"). The failure rule written in `BENCHMARK_SUMMARY.json` → `failureRules.invalid` counts any reference verdict other than ok/verified as an invalid action scoring 0, and the scorer's raw verdict here was MISMATCH. Under that literal rule the 2 games would score 0, and the Undo engine's headline mean would be 8,381.90 instead of 8,398.05 (computed for this draft from `BENCHMARK_RESULTS.csv`). The predeclared method defines an invalid action as an illegal move (BENCHMARK_METHOD.md §4), and both games' moves are legal.
- The engine bug is reported, not fixed (FIXES.md F5). The 38 "OK by reconstruction" games are ones where the replay does not record the column a recovered card was re-placed on. The verifier tried every legal option and found one that reproduces the record (`reference/verify_replays.py`, docstring).

**Games scoring 0 are real results, not failures.**
- In bust mode, deck `bust-final-0130` scores 0 for all four bust runs: 3 busts after 25 cards, 0 avoidable busts, reference check OK.
- In undo mode, deck `undo-final-0781` scores 0 on the board (3 busts after 16 cards).
- Source: `BENCHMARK_RESULTS.csv`, rows with `score` = 0.

**The laptop-sleep artefact in Latest's bust run (FIXES.md F6).**
- **What happened (confirmed by the pmset log quoted in F6):**
  - The laptop went into clamshell sleep on battery at 12:40:36, 23 s into Latest's run. It slept in bursts until 13:10:08.
  - All 7 worker threads stalled at once. As a result, **48 games each recorded at least one "decision" longer than 10 s; their slowest decisions range from 10.0 s to 909.8 s.** (Source: `BENCHMARK_RESULTS.csv` → `original_max_decision_ms` > 10,000 for exactly 48 Latest rows; `BENCHMARK_SUMMARY.json` → `modes.bust.latestRetime.originalTimingTimeouts` = 48.)
- **Under the original timings these 48 games would count as timeouts and score 0.** Latest's bust headline mean would then read 8,323.55 instead of 8,770.65. (Computed for this draft from `BENCHMARK_RESULTS.csv`, by setting the 48 games to 0.)
- **Why this is an artefact and not an engine failure:**
  - The engines' simulation path does not read the clock. `chooseForSimulation` passes infinite deadlines, and search budgets are counts of nodes and states (FIXES.md F6, from code reading).
  - **Confirmed by re-run.** Latest was played again on the identical 1,000 decks, with the machine awake on AC power (`results/final-retime/`). The re-run produced **0 decks with any move difference and 0 decks with any record difference** (`BENCHMARK_SUMMARY.json` → `modes.bust.latestRetime`: `decksWithMoveDifferences: []`, `decksWithRecordDifferences: []`, `decisionIdentical: true`). Its timings replace the sleep-inflated ones. The original file is kept.
- No other engine's run overlapped the sleep. Last Gen ended at 12:40:13. Experimental and the parity copy ran from 13:22 to 14:05, and Undo from 14:05 to 14:13 (FIXES.md F6; `results/final/run.out`).
- **Disclosure.** The method said "no re-runs" (BENCHMARK_METHOD.md §4). This re-run replaced timings only. Every move and score is identical, so no result was selected from several attempts.

**The 10-second margin was thin under benchmark load.**
- The slowest valid decision of any bust engine was 8,912.6 ms (Last Gen HEAD copy). That is about 89 % of the timeout limit.
- These times were measured with 7 worker threads (BENCHMARK_METHOD.md §3) on an Apple M1 with 8 cores, 4 performance + 4 efficiency (ENVIRONMENT.txt).
- **Hypothesis:** the slowest "decisions" include the between-cards endgame pre-solve, which `chooseForSimulation` runs after choosing. In the stress run, this pre-solve took 6,433–8,766 ms when it hit its 2,000,000-state budget (`stress/STRESS.md`, "Warm re-runs"). That is the same range as these maxima. Idle-machine latency is reported in the server section.

**Other integrity checks (all passed):**
- **Engine files were unchanged during the run** (`results/final/run.out`; `engine-files-before.sha256` = `engine-files-after.sha256`).
- **Undo-mode results do not depend on tracing.** The Undo run repeated without traces is identical on all 1,000 decks, with a mean of 8,398.05 both times. (Checked for this draft: `results/final-notrace/undo-none-notrace.json` vs `results/final/undo.json`, all non-timing fields.)
- **No hidden-information leak was detected.** A bounded test cannot prove that none exists.
  - The prefix-sharing test found 0 violations in 300 engine-pair tests on 120 distinct deck pairs: 60 tests each for Latest, Experimental, Last Gen's HEAD copy (`optimal6`), the Undo engine arm `none`, and the non-shipping peek arm `always`; the three bust engines share 60 deck pairs and the two Undo arms another 60 (`hidden-info/results.json` → `byEngine`; `report/03-validation-hidden-info.md` §4b). The 8 anchor games were reproduced (`anchors`).
  - Each pair shares its first cards and then differs. In the other four arms, the engines made the same decisions on every shared card. In the peek arm `always`, 11 pairs differed on the last shared card (`divergedAtLastSharedCard` = 11). This is allowed, because a peek legally reveals the next card (BENCHMARK_METHOD.md §7).
  - The historical 6c036de build of Last Gen was not tested.
  - 4 base decks were skipped because no partner deck could differ after the shared cards (`hidden-info/results.json` → `skippedBaseDecks`).

---

### 2. Regressions: the largest score gaps between engines

#### 2.1 Method

**What was fixed in advance and what was added later.**
- BENCHMARK_METHOD.md §9, written before any game was played, predeclared the approach: first divergent decision, exact endgame when ≤ 12 cards remain, otherwise paired rollouts with a fixed continuation policy and seed. It named three lists: the ten largest Experimental − Latest losses and gains, the ten largest Latest − Last Gen losses, and every failure.
- **Added during the audit:** the ten largest Latest − Last Gen gains and the whole Experimental − Last Gen list.
- **Set in `regressions/investigate.ts`, not in the method:** the rollout count (300), the continuation policy, the verdict thresholds and the own-objective diagnostic. The same continuation policy was already used in the smoke run (40 rollouts; `regressions/smoke.json` → `run.settings`), generated before the final benchmark run finished.
- The added lists, the rollout count and the continuation policy are logged as FIXES.md F13.

**Which decks were examined.**
- For each bust-mode pair, we took the ten decks with the largest realised loss and the ten with the largest realised gain (`BENCHMARK_SUMMARY.json` → `pairs[].largestLosses` and `largestGains`). That is 3 pairs × 20 = 60 cases.
- One tie: four decks share +2,900 at the cut-off for Experimental vs Latest. Three were investigated. The fourth, `bust-final-0809`, was not investigated against Latest. It does appear in the Experimental vs Last Gen list (Δ -46.8, not confirmed). (Tie found for this draft from `BENCHMARK_RESULTS.csv`.)
- Undo mode has only one engine tier, so there are no tier-vs-tier regressions to investigate (`BENCHMARK_SUMMARY.json` → `modes.undo.unsupported`).
- Undo mode does have one supplementary comparison: the same engine with Undo recovery on (shipping, arm `none`) vs off (arm `base`) (`modes.undo.pairs[0]`). Mean paired difference −9.9 [−29.5, +9.05]; 11 decks are 1,000 or more points worse; the largest loss is `undo-final-0990`, −5,050 (3,600 vs 8,650). **Its largest swings were not investigated.** A possible regression in the shipping Undo-recovery feature is therefore not ruled out.

**Step 1. Find the first real difference.** This is the first card where the two engines' moves lead to positions that are *not* just the same columns in a different order. In all 60 cases, both games were identical up to that card: no cosmetic swaps came first, and both replays reproduced the common position (`regressions/final-*.json` → `divergence.cosmeticBefore` = [], `integrity.ok` = true).

**Step 2. Evaluate the two moves in expectation from that position.** "Expectation" means the average final score over all possible orders of the unseen cards.

- **Exact solve (when at most 12 cards remain after the decision, i.e. at most 13 including the current card; `regressions/final-*.json` → `method.exact`).** The endgame solver computes the exact expected final score of each move. It averages over every possible order of the remaining cards and assumes the best average-score play afterwards.
  - It uses a **plain expectation objective**: no bust penalty, no safe-only restriction and no 9,000 bonus.
  - This is deliberately *not* either engine's production objective. Latest and Experimental play their endgames for expected score + 1,500 × P(final ≥ 9,000), using safe moves only (REGRESSIONS-final-*.md, "Method").
  - **An exact verdict is a proof, but a narrow one.** It proves which of the two moves has the higher expected final score under that objective, given only what a player could know. It does not prove that either move is the best move available.
- **Rollouts (more than 12 cards left after the decision).** We played 300 paired rollouts from the position.
  - **Common random numbers:** each rollout uses one random order of the remaining cards, and both moves are tested on the same 300 orders.
  - **Continuation policy:** after the two moves, play continues under one fixed policy, `optimal@nodes=300+eg=6+egx=inf+egp=0`. This is Latest's value model and safety rules, but with a 300-node search (production uses 8,000 nodes; `ENGINE_MANIFEST.json` → `engines[].search.nodeBudget`) and an exact solver for the last 6 cards. So the rollouts do not reflect full Latest-strength play.
  - Results are reported as the mean difference with a 95 % Student-t interval.
- **Caveat on rollouts.** The continuation plays like Latest for both moves. The rollouts may therefore misjudge a move that sets up a plan only Experimental's own value model would follow.
  - So a rollout verdict is about **the immediate decision under one fixed, Latest-like continuation**. It is **not a proof**, and it is not each engine's own later play.
  - **Hypothesis:** this may work against Experimental's moves. The size and direction of any such bias were not measured. Treat all three "confirmed" rollout verdicts below as conditional on this continuation.

**Step 3. Verdict.**
- A move is "confirmed" better or worse only if the exact difference is at least 0.5 points, or the 95 % interval excludes 0.
- **Multiple comparisons:** for the two Experimental pairs (rollouts only), about 1 false "confirmed" verdict per 20 cases is expected by chance alone (REGRESSIONS-final-Experimental-*.md, "Summary per pair"). The two Experimental lists share 16 of their 20 decks, with identical evaluations, so they are largely the same evidence. The Latest vs Last Gen verdicts are exact and have no sampling error.

**Integrity.** In every case, both replays re-played legally, ended correctly and reproduced their recorded scores (REGRESSIONS-final-*.md, "Integrity").

Last Gen cases use the HEAD copy's replays (`replays/final/bust/optimal6.jsonl`), because 6c036de cannot write replays. None of the 60 cases uses deck 0153, the only deck where the copies differ.

In the tables below:
- **Card # (left)** = the card number of the first real difference, with the cards left including that card in brackets.
- **Δ E[final]** = expected final score of the newer engine's move minus the older engine's move. Brackets give the 95 % interval.

#### 2.2 Experimental vs Latest: ten largest losses and ten largest gains

Source: `regressions/REGRESSIONS-final-Experimental-Latest.md` and `final-Experimental-Latest.json`. All 20 first differences fall outside the exact window, so all 20 were evaluated with 300 rollouts.

| deck | realised gap | card # (left) | method | Δ E[final] [95 % CI] | verdict |
|---|---:|---|---|---|---|
| bust-final-0678 | -7,850 | 19 (34) | rollouts | -727.3 [-1,001.5, -453.1] | **confirmed: Experimental worse** |
| bust-final-0114 | -5,900 | 4 (49) | rollouts | -18.5 [-131.3, +94.3] | not confirmed |
| bust-final-0897 | -5,600 | 15 (38) | rollouts | +85.5 [-108.9, +279.9] | not confirmed |
| bust-final-0872 | -4,500 | 27 (26) | rollouts | +57.7 [-89.4, +204.8] | not confirmed |
| bust-final-0383 | -4,350 | 11 (42) | rollouts | +115.5 [-65.4, +296.4] | not confirmed |
| bust-final-0034 | -3,600 | 15 (38) | rollouts | +127.3 [-22.2, +276.8] | not confirmed |
| bust-final-0270 | -3,550 | 3 (50) | rollouts | +3.2 [-96.0, +102.3] | not confirmed |
| bust-final-0473 | -3,550 | 5 (48) | rollouts | +88.8 [-38.8, +216.5] | not confirmed |
| bust-final-0404 | -3,450 | 2 (51) | rollouts | -98.5 [-203.6, +6.6] | not confirmed |
| bust-final-0026 | -3,350 | 29 (24) | rollouts | -19.5 [-103.4, +64.4] | not confirmed |
| bust-final-0367 | +4,100 | 5 (48) | rollouts | -7.7 [-105.0, +89.7] | not confirmed |
| bust-final-0783 | +3,900 | 3 (50) | rollouts | -30.3 [-127.5, +66.9] | not confirmed |
| bust-final-0821 | +3,600 | 5 (48) | rollouts | -30.2 [-147.1, +86.7] | not confirmed |
| bust-final-0879 | +3,600 | 18 (35) | rollouts | +1.8 [-67.1, +70.8] | not confirmed |
| bust-final-0969 | +3,600 | 8 (45) | rollouts | -49.7 [-176.9, +77.6] | not confirmed |
| bust-final-0209 | +3,350 | 2 (51) | rollouts | +44.8 [-53.8, +143.5] | not confirmed |
| bust-final-0223 | +3,300 | 27 (26) | rollouts | +305.7 [+134.5, +476.8] | **confirmed: Experimental better** |
| bust-final-0326 | +2,900 | 13 (40) | rollouts | +532.8 [+367.3, +698.3] | **confirmed: Experimental better** |
| bust-final-0442 | +2,900 | 6 (47) | rollouts | -9.7 [-149.1, +129.7] | not confirmed |
| bust-final-0663 | +2,900 | 5 (48) | rollouts | -20.3 [-124.0, +83.3] | not confirmed |

Summary: 1 confirmed worse, 2 confirmed better and 17 within noise. The realised gaps sum to -11,550. The expected first-decision gaps sum to **+351.5**. (Source: REGRESSIONS-final-Experimental-Latest.md, "Summary per pair".)

#### 2.3 Experimental vs Last Gen: ten largest losses and ten largest gains

Source: `regressions/REGRESSIONS-final-Experimental-Last_Gen.md` and `final-Experimental-Last_Gen.json`. All 20 were evaluated with 300 rollouts.

16 of these 20 decks are also in the Experimental vs Latest list, with identical first differences and identical evaluations. The reason is that Latest and Last Gen play the same moves until the last 12 cards (§2.5). The four decks that appear only here are marked †.

| deck | realised gap | card # (left) | method | Δ E[final] [95 % CI] | verdict |
|---|---:|---|---|---|---|
| bust-final-0678 | -7,850 | 19 (34) | rollouts | -727.3 [-1,001.5, -453.1] | **confirmed: Experimental worse** |
| bust-final-0114 | -5,900 | 4 (49) | rollouts | -18.5 [-131.3, +94.3] | not confirmed |
| bust-final-0897 | -5,600 | 15 (38) | rollouts | +85.5 [-108.9, +279.9] | not confirmed |
| bust-final-0872 | -4,500 | 27 (26) | rollouts | +57.7 [-89.4, +204.8] | not confirmed |
| bust-final-0383 | -4,350 | 11 (42) | rollouts | +115.5 [-65.4, +296.4] | not confirmed |
| bust-final-0034 | -3,600 | 15 (38) | rollouts | +127.3 [-22.2, +276.8] | not confirmed |
| bust-final-0270 | -3,550 | 3 (50) | rollouts | +3.2 [-96.0, +102.3] | not confirmed |
| bust-final-0473 | -3,550 | 5 (48) | rollouts | +88.8 [-38.8, +216.5] | not confirmed |
| bust-final-0001 † | -3,500 | 9 (44) | rollouts | +60.2 [-128.9, +249.3] | not confirmed |
| bust-final-0404 | -3,450 | 2 (51) | rollouts | -98.5 [-203.6, +6.6] | not confirmed |
| bust-final-0367 | +4,100 | 5 (48) | rollouts | -7.7 [-105.0, +89.7] | not confirmed |
| bust-final-0783 | +3,900 | 3 (50) | rollouts | -30.3 [-127.5, +66.9] | not confirmed |
| bust-final-0446 † | +3,850 | 3 (50) | rollouts | -9.8 [-96.7, +77.0] | not confirmed |
| bust-final-0821 | +3,600 | 5 (48) | rollouts | -30.2 [-147.1, +86.7] | not confirmed |
| bust-final-0879 | +3,600 | 18 (35) | rollouts | +1.8 [-67.1, +70.8] | not confirmed |
| bust-final-0969 | +3,600 | 8 (45) | rollouts | -49.7 [-176.9, +77.6] | not confirmed |
| bust-final-0209 | +3,350 | 2 (51) | rollouts | +44.8 [-53.8, +143.5] | not confirmed |
| bust-final-0223 | +3,300 | 27 (26) | rollouts | +305.7 [+134.5, +476.8] | **confirmed: Experimental better** |
| bust-final-0427 † | +3,100 | 19 (34) | rollouts | -63.8 [-190.6, +63.0] | not confirmed |
| bust-final-0809 † | +3,000 | 5 (48) | rollouts | -46.8 [-146.4, +52.7] | not confirmed |

Summary: 1 confirmed worse, 1 confirmed better and 18 within noise. The realised gaps sum to -10,450. The expected first-decision gaps sum to **-192.2** (REGRESSIONS-final-Experimental-Last_Gen.md, "Summary per pair").

#### 2.4 Latest vs Last Gen: ten largest Latest losses and ten largest gains

Source: `regressions/REGRESSIONS-final-Latest-Last_Gen.md` and `final-Latest-Last_Gen.json`. **All 20 first differences fall inside the 12-card window, so all 20 were solved exactly.** Exact results have no sampling error, so there is no interval.

The last two columns are the **own-objective diagnostic**. It re-solves the position exactly with each engine's own endgame objective and asks whether that objective prefers the move the engine actually played. Margins are in objective units. For Latest, these include the 1,500 × P(≥ 9,000) term, so they are not plain points.

| deck | realised gap | card # (left) | method | Δ E[final] (plain, exact) | verdict | Latest's objective prefers Latest's move? | Last Gen's objective prefers Last Gen's move? |
|---|---:|---|---|---:|---|---|---|
| bust-final-0456 | -2,150 | 41 (12) | exact | +100.0 | Latest better | yes (+179.5) | **no (-100.0)** |
| bust-final-0556 | -1,800 | 47 (6) | exact | -29.2 | Latest worse | yes (+70.8) | yes (+29.2) |
| bust-final-0272 | -1,500 | 43 (10) | exact | +77.8 | Latest better | yes (+74.4) | **no (-77.8)** |
| bust-final-0585 | -1,500 | 42 (11) | exact | +195.5 | Latest better | yes (+197.7) | **no (-195.5)** |
| bust-final-0258 | -1,400 | 42 (11) | exact | +88.1 | Latest better | yes (+114.3) | **no (-88.1)** |
| bust-final-0352 | -1,400 | 43 (10) | exact | **-834.5** | Latest worse | **no (-800.6)** | yes (+834.5) |
| bust-final-0724 | -1,300 | 43 (10) | exact | -57.0 | Latest worse | yes (+209.4) | yes (+57.0) |
| bust-final-0200 | -1,250 | 42 (11) | exact | -1.3 | Latest worse | yes (+19.7) | yes (+1.3) |
| bust-final-0059 | -1,150 | 42 (11) | exact | -9.3 | Latest worse | yes (+183.2) | yes (+9.3) |
| bust-final-0308 | -1,150 | 45 (8) | exact | -86.7 | Latest worse | yes (+222.9) | yes (+86.7) |
| bust-final-0813 | +2,750 | 41 (12) | exact | +201.8 | Latest better | yes (+171.4) | **no (-201.8)** |
| bust-final-0572 | +1,900 | 42 (11) | exact | +281.6 | Latest better | yes (+308.8) | **no (-281.6)** |
| bust-final-0904 | +1,500 | 43 (10) | exact | +264.4 | Latest better | yes (+275.8) | **no (-264.4)** |
| bust-final-0446 | +1,400 | 41 (12) | exact | -1.6 | Latest worse | yes (+1.5) | yes (+1.6) |
| bust-final-0249 | +1,150 | 42 (11) | exact | -50.5 | Latest worse | yes (+264.7) | yes (+50.5) |
| bust-final-0027 | +1,000 | 41 (12) | exact | +54.3 | Latest better | yes (+55.9) | **no (-54.3)** |
| bust-final-0522 | +1,000 | 43 (10) | exact | -7.1 | Latest worse | yes (+5.1) | yes (+7.1) |
| bust-final-0625 | +1,000 | 44 (9) | exact | -31.8 | Latest worse | yes (+569.9) | yes (+31.8) |
| bust-final-0639 | +1,000 | 41 (12) | exact | +11.3 | Latest better | yes (+55.5) | **no (-11.3)** |
| bust-final-0903 | +1,000 | 41 (12) | exact | +166.1 | Latest better | yes (+248.4) | **no (-166.1)** |

Summary: Latest's move is better in plain expectation in 10 cases and worse in 10. The realised gaps sum to -900. The expected first-decision gaps sum to **+331.7** (REGRESSIONS-final-Latest-Last_Gen.md, "Summary per pair"; diagnostic margins from `final-Latest-Last_Gen.json` → `cases[].ownObjectives[].ownMoveMargin`). No move at any of these 20 first differences busts.

Note on the last column: Last Gen's own objective *is* the plain expectation (`ownObjectives[role=old]`: no bust penalty, no safe-only rule). Its column is therefore the plain Δ with the sign reversed (`ownMoveMargin` = −`evaluation.diff` in all 20 cases). It is not separate evidence. The own-objective diagnostic adds information only for Latest.

#### 2.5 What the regressions show

**1. Latest and Last Gen play identical moves until the last 12 cards on all 1,000 decks (confirmed for Last Gen's HEAD copy).** They are not the same engine: their search configurations differ (`stress/STRESS.md`, "Engines": search config sha256 `35c6ae6dc4cbe20f…` vs `0def6ce4e6e6399e…`).
- All 20 first differences above are at cards 41–47.
- **Against the HEAD copy:** across all 1,000 decks, Latest's move list is identical to the HEAD copy's on 716 decks. On the other 284 decks, the first difference is always at card 41–49, inside the 12-card exact window. (Computed for this draft from `replays/final/bust/optimal.jsonl` vs `optimal6.jsonl`, literal move comparison.)
- **Against the historical Last Gen (the reported result):** revision 6c036de cannot write replays, so its moves were recorded only for decks 143–153 (`results/parity153/lastgen-moves.jsonl`). On decks 143–152 they equal the HEAD copy's. On deck 0153, Latest's moves equal the HEAD copy's, but the historical engine's moves differ from both at card 43, also inside the window (FIXES.md F7). On the other 999 decks the historical run's 28 recorded result fields match the HEAD copy's (`BENCHMARK_SUMMARY.json` → `modes.bust.parityLastGenHistoricalVsHeadCopy`), but outside decks 143–153 its moves were not recorded.
- Inside the window the two engines play **different endgame objectives** with the same budget of 40,000 states per decision plus 2,000,000 pondered (`final-Latest-Last_Gen.json` → `classification.newEndgame` and `oldEndgame`):

| engine | endgame objective | allowed moves |
|---|---|---|
| Latest | expected score + 1,500 × P(final ≥ 9,000) | safe moves only (never bust when a non-busting move exists) |
| Last Gen | plain expected score | every legal move |

**2. Latest's own objective accounts for 9 of its 10 plain-worse moves; the other 11 cases rest on a hypothesis.**

| case | count | Δ for Latest (plain) | confirmed | hypothesis |
|---|---|---|---|---|
| **Latest's move worse, but preferred by its own objective** | 9 of 10 "worse" cases | -1.3 to -86.7 points each; -274.5 in total ⁴ | Latest's own objective prefers the move it played in all 9 (exact computation; whether the in-game solve made the choice is not logged) | — |
| **Latest's move worse, not preferred by its own objective: deck 0352** | 1 | -834.5 | Both objectives prefer Last Gen's move | Latest's in-game exact solve did not finish within its budget, so the regular search decided |
| **Latest's move better** | 10 | +11.3 to +281.6 each; +1,440.9 in total ⁴ | In every case Last Gen played a move with lower plain expectation. Because Last Gen's objective is the plain expectation, this is the same fact, not extra evidence | Last Gen's in-game solve did not finish within its budget |

⁴ Sums of the rounded per-case values in the table above. The total of -274.5 - 834.5 + 1,440.9 matches the report's +331.7 up to rounding.

What each row means:

- **The nine losses match Latest's objective.** Latest gives up a little plain expected score in exchange for its combined objective: the 9,000 bonus plus the never-bust rule.
  - The 9,000 part works as designed at the level of the whole benchmark: Latest reaches 9,000 or more on 50.4 % of decks, against 47.1 % for Last Gen. Only Latest reached 9,000 on 43 decks; only Last Gen on 10. McNemar exact p < 0.0001. The summary file rounds it to 0.0; the exact value is about 5.6 × 10⁻⁶ (computed for this draft: two-sided exact binomial test, 10 of 53 discordant decks). (`BENCHMARK_SUMMARY.json` → `modes.bust.pairs[0].binaryOutcomes["score>=9000"]`.)
  - How much of each of the nine losses comes from the 9,000 bonus and how much from the safe-moves-only rule was **not separated** (not measured).
- **Deck 0352 is the one large Latest error in this sample that its own objective does not explain.** Latest did not play the move its own objective prefers. The hypothesis is that its in-game solve ran out of budget. The audit's exact solve of that position needed 422,761 states.
- **Weak, indirect evidence for the "solve did not finish" hypothesis:**
  - In the ten cases where Last Gen missed its own best move, the audit's two-move exact solve needed 333,894 to 3,117,050 states.
  - In the ten cases where Last Gen did play its own best move, it needed 484 to 422,761 states. (Source: `final-Latest-Last_Gen.json` → `cases[].evaluation.statesExpanded`.)
  - **Why this is weak.** The two ranges overlap (0903, missed, 333,894; 0446 and 0352, played, 351,605 and 422,761). In 7 of the 10 cases where Last Gen did play its own best move, the solve also exceeded the 40,000-state per-decision budget, yet Last Gen found the move. 8 of the 10 missed positions needed fewer than 2,000,000 states. And these counts come from the audit's own solve (plain objective, only the two moves compared, a 2²² memo), not from the in-game solve. The audit's solver is "a private instance with a larger memo" (`final-Latest-Last_Gen.json` → `method.exact`), and the in-game 2,000,000-state pre-solve starts from the position before the next card is known (`stress/STRESS.md`, "Method"). So the sizes are not directly comparable.
  - The stress cases L12-low and L11-low show that the in-game budgets *can* be exhausted in 11–12-card endgames: in those two curated low-card positions, both the 40,000-state budget and the 2,000,000-state pre-solve ran out (§3). This was not shown for the regression decks themselves.
- **Why this stays a hypothesis.** The benchmark records do not log whether each in-game exact solve finished. The `fallbacks` field counts something else: searches that could not finish even one ply (`src/engine/strategyEngineV2.ts`, `SEARCH_COUNTERS`). That field is 0 for all bust engines (`BENCHMARK_SUMMARY.json` → `searchFallbacksTotal`).

**3. Realised gaps are mostly luck.**
- For Latest vs Last Gen, the 20 largest realised gaps sum to -900 points. The decisions that started them are worth **+331.7** in exact expectation, in Latest's favour.
- Once the boards differ, the cards fall differently for each engine and the later decisions also differ (not evaluated), so a single deck can swing by a thousand points or more (`regressions/final-*.json` → `cases[].note`).
- **These 20 decks were picked because their realised gaps were extreme, which means they were picked for luck.** They show *why* the engines differ. They do not estimate *how much* one engine is better. The 1,000-deck paired statistics in the quality section answer that.

**4. Experimental's differences are early and mostly within noise.**
- In the 40 cases that involve Experimental (24 distinct decks), its first differences fall at cards 2–29. The other 20 cases (Latest vs Last Gen) diverge at cards 41–47.
- Across all 1,000 decks, Experimental's move list differs from Latest's on 911 decks. The first difference falls between card 2 and card 42, and in 906 of the 911 it comes before the 12-card window. (Computed for this draft from `replays/final/bust/*.jsonl`. A literal comparison may count a harmless column swap as a difference.)
- Because the games diverge so early, the per-deck spread is large. The standard deviation of the paired difference is 1,111.78 points for Experimental vs Latest, against 298.92 for Latest vs Last Gen (`BENCHMARK_SUMMARY.json` → `pairs[].sdPairedDiff`). Single-deck gaps of several thousand points are therefore expected in the tails. They cannot be read as evidence about either engine without evaluating the decisions. In one case (0678, −7,850) the first different move was itself confirmed worse under the rollout continuation (below).
- **Confirmed cases:**
  - **`bust-final-0678` (Experimental worse, -727.3 [-1,001.5, -453.1]).**
    - Position: card 19, no Holds left, one bust already. The incoming card was a 5.
    - Experimental played it on A-7-6 (14 → 19, four cards). Latest played it on a lone ten (→ 15).
    - Under the fixed continuation, Experimental's line averaged 1.98 busts per game vs 1.86.
    - Why Experimental's value model preferred this move was **not investigated** (pending). The verdict comes from the Latest-like continuation, so it may misstate the gap in either direction (§2.1).
  - **`bust-final-0326` (Experimental better, +532.8 [+367.3, +698.3]).**
    - Position: card 13. The incoming card was an Ace.
    - Experimental played it on 7-6 (→ 14, three cards). Latest played it on a lone Ace (→ soft 12).
    - Busts per game: 0.53 vs 0.67.
  - **`bust-final-0223` (Experimental better, +305.7 [+134.5, +476.8]).**
    - Position: card 27, no Holds left. The incoming card was a 3.
    - Experimental played it on 2-T-4 (16 → 19, four cards). Latest played it on a lone ten (→ 13).
    - Busts per game: 0.80 vs 0.89. Decks with no bust: 41 % vs 31 %.
  - Both "better" verdicts come from the same Latest-like continuation. Whether that continuation favours or penalises Experimental's moves was not measured (§2.1).
- **Read these as weak evidence.** With 20 rollout cases per pair, about one false "confirmed" is expected by chance, so 3 confirmed verdicts out of 20 (1 worse, 2 better) prove little.
- In the other 17 cases of the Experimental vs Latest list, Experimental's first different move is within noise of Latest's. In six of the ten largest losses, the rollout estimate for Experimental's first different move is slightly positive, but every one of those six intervals includes 0.
- Why Experimental's value model makes its early different moves was not investigated for any case (pending).

#### 2.6 Parity case: deck `bust-final-0153` (historical Last Gen vs its HEAD copy)

Source: `results/parity153/REGRESS-0153.md`, `regress.json`; FIXES.md F7; `BENCHMARK_SUMMARY.json` → `modes.bust.parityLastGenHistoricalVsHeadCopy`.

- The frozen `optimal6` at HEAD reproduces the historical Last Gen (6c036de) in all 28 compared result fields on **999 of 1,000 decks** (moves are not among the fields). On deck 0153, the historical engine scored 11,400 and the HEAD copy 10,400.
- **Confirmed:** this is a code difference between the two revisions, not randomness. Re-running that thread block (decks 143–153, one worker) twice in each revision reproduced both scores exactly. *Which* code change causes it was not identified.
- The first difference is at card 43, with 10 cards left including it. The incoming card was a 3.
  - The historical engine played it on a lone 8 (→ 11).
  - The HEAD copy played it on a lone ten (→ 13).
- **Exact plain expectation:**

| version | move | exact expected final score |
|---|---|---:|
| historical Last Gen (6c036de) | 3 on the lone 8 | 10,352.8 |
| HEAD copy | 3 on the lone ten | 10,776.4 |

  **So the historical move is worse by 423.6 points in exact expectation, yet it scored 1,000 points more on this deck.** This is a clear example of luck outweighing decision quality on a single deck.
- **Hypothesis:** both revisions use the same objective, and the historical engine's own objective prefers the other move. Its in-game solve therefore most likely did not finish within budget, and the search decided.
- **Effect on the result:** small. As predeclared, the historical run is the reported Last Gen result. Against the HEAD copy, the Latest − Last Gen mean paired difference would be +16.1 instead of +15.1 (computed for this draft from `BENCHMARK_RESULTS.csv`).

#### 2.7 Confirmed vs hypothesis, at a glance

| finding | status |
|---|---|
| No crashes, invalid actions or timeouts in the 6,000 recorded games (4,000 evaluation + 2,000 parity/supplementary) | **confirmed**, after two after-the-fact decisions: Latest's timings replaced by a decision-identical re-run (F6), 2 Undo games classified as a recording bug (F5) |
| 48 "timeouts" in Latest's run were laptop sleep; the re-run is decision-identical | **confirmed** |
| 2 Undo games under-count `ptsHands`/`clears` because of a recording bug | **confirmed** that the mismatch is real and reproducible; the cause in `simulateBlitzGame`'s recovery branch is from code reading (**likely**, not tested with a patched run) |
| Latest and Last Gen play identical moves until the last 12 cards | **confirmed** on all 1,000 decks for Last Gen's HEAD copy; the historical build's moves were recorded only for decks 143–153 |
| 9 of Latest's 10 plain-worse endgame moves are the moves its own objective prefers | **confirmed** (exact computation); whether the in-game solve made the choice is not logged |
| Deck 0352 and Last Gen's 10 plain-worse moves come from exact solves that ran out of budget | **hypothesis** (only weakly supported by solve sizes; budget exhaustion shown only in two curated stress positions; not logged in-game) |
| Experimental's move at 0678 is worse; at 0326 and 0223 it is better | **confirmed under one fixed, Latest-like continuation**; not a proof for each engine's own play |
| The other Experimental first differences (17 of 20 vs Latest, 18 of 20 vs Last Gen) | **within noise** |
| Why Experimental's value model makes its early different moves (incl. 0678) | **not investigated** (pending) |
| Undo engine with recovery on vs off: largest swings (e.g. `undo-final-0990`, −5,050) | **not investigated** (pending) |
| Historical Last Gen vs HEAD copy on deck 0153 is a code difference | **confirmed**; the solve-budget explanation is a **hypothesis** |

---

### 3. Stress cases (curated positions, reported separately)

Source: `stress/STRESS.md` and `stress/stress-results.json`; positions in `stress/positions.ts`. The run recorded Apple M1 × 8, Node v26.9.0 and repository commit 85c682a, which differs from the engines' revision a15df05 and from the benchmark's recorded revision `5376bd5+dirty` (`BENCHMARK_SUMMARY.json` → `modes.*.engines.*.revision`). These are later commits on the same branch. This does not change the engine code: the stress run (generated 17:36:44Z, i.e. 13:36 on the machine's UTC−4 clock per `git reflog`) falls inside the benchmark window 12:23–14:13, during which the 14 hashed engine files did not change (`results/final/engine-files-before.sha256` = `engine-files-after.sha256`), and all 14 hashes equal the a15df05 hashes in `source-hashes.json` (checked for this draft).

- **These positions were chosen by hand to be hard. They are never mixed into the 1,000-deck averages.**
- The machine was running the benchmark at the same time, so **wall-clock times here are indicative only**. Use them to rank positions, not as latency figures.
- Every decision is "cold": the endgame memo was cleared first.
- In this run, "Last Gen" is the frozen HEAD copy `optimal6`. Its recorded results match the historical engine's on 999 of 1,000 benchmark decks (§2.6).

#### 3.1 What was tested

29 positions and 79 engine decisions: 25 bust-mode positions × 3 engines, plus 4 undo-mode positions × 1 engine. There were also 8 checks of the app's in-game Undo.

**Coverage by mode.** The awkward-Ace, crowded-column, scarce-move, exhausted-resource and late-deck positions use the bust rules ("(Triumph rules)" in STRESS.md) and ran for the three bust engines only. **Awkward-Ace, exhausted-resource and late-deck stress cases: bust mode only; not run for the Undo engine.** The Undo engine got only U1–U4, at 30, 38, 33 and 32 cards left with 0, 0, 0 and 1 busts (STRESS.md, U1–U4 boards; "Per-engine summary": 4 decisions for `blitz-optimal-8-v1`). Its slowest real decisions are at 11–12 cards left (`server/results/profile-undo-latest.json` → `slowest[].cardsRemaining`), a range no Undo stress position covers.

| category | positions | what it probes |
|---|---|---|
| Awkward Aces | A1–A4 | soft totals, several Aces in one column, five-card 21 |
| Crowded columns | C1–C4 | all columns at 15–19, against small cards or a ten-heavy deck |
| Scarce legal moves | S1–S4 | one safe move; every plain move busts but one Hold is left; forced bust; the only safe move is a clear |
| Exhausted resources | E1–E4 | no Holds left and 2 busts, so the next bust ends the game; one forced game over |
| Late-deck search | L12-tens, L12-low, L11-tens, L11-low, L6-low, L6-tens, L3-target, L3-low, L1-last-card | the 12-card exact-endgame window, the 9,000 target, the last card |
| Undo-mode edge cases | U1–U4 | wild card with every column full, wild on an empty board, forced bust with and without an undo recovery |
| App in-game Undo (`src/engine/session.ts`) | UNDO-1, -1w, -2, -3, -3k, -3b, -4, -5 | Undo after a clear, after a wild clear, after a bust; two presses in a row; the remembered next card; Undo in bust mode |

#### 3.2 Per-engine summary

Source: STRESS.md, "Per-engine summary".

| engine | decisions | illegal moves | avoidable busts | forced busts taken | exceptions | median ms | max ms (wall) | max CPU ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Latest (`optimal`) | 25 | 0 | 0 | 2 | 0 | 6.4 | 144.4 | 134.9 |
| Experimental (`optimal@m=maze-lin-v1c`) | 25 | 0 | 0 | 2 | 0 | 5.1 | 142.0 | 123.6 |
| Last Gen (`optimal6`, HEAD copy) | 25 | 0 | 0 | 2 | 0 | 5.5 | 192.8 | 139.8 |
| Undo engine (`blitz-optimal-8-v1`) | 4 | 0 | 0 | 2 | 0 | 37.1 | 67.7 | 64.6 |

**Confirmed (STRESS.md, "Reading of this run"):**
- No illegal move, no avoidable bust and no exception.
- No engine's list of candidate moves kept a busting move when a safe one existed.
- Each decision equals the best of the values the engine reported.
- The only busts taken were the four forced ones: S3 and E2 in bust mode (E2 ends the game), and U3 and U4 in undo mode.
- The engines' internal game model agreed with the app's rules engine on the outcome of every legal move.
- The three bust engines chose the same move in 24 of 25 positions.

**Slowest decisions and why** (STRESS.md, "Slowest decisions"):

| engine | position | cards left | wall ms | CPU ms | reason |
|---|---|---:|---:|---:|---|
| Last Gen | L11-low | 11 | 192.8 | 119.9 | exact solve stopped at its 40,000-state budget, then the search ran (depth 3, 3,221 nodes) |
| Last Gen | L12-low | 12 | 152.1 | 139.8 | same budget stop, then the search (depth 2, 3,285 nodes) |
| Latest | L12-low | 12 | 144.4 | 134.9 | same budget stop, then the search (depth 2, 3,285 nodes) |
| Experimental | L12-low | 12 | 142.0 | 123.6 | same budget stop, then the search (depth 2, 4,386 nodes) |
| Latest | L11-low | 11 | 119.6 | 109.6 | same budget stop, then the search (depth 3, 3,221 nodes) |
| Experimental | L11-low | 11 | 108.4 | 98.9 | same budget stop, then the search (depth 3, 3,221 nodes) |
| Latest | C1-crowded-ten-two-stays | 31 | 93.6 | 74.4 | mid-game search, 14,016 nodes (tactical budget × 1.75) |

**Confirmed in two curated bust-rules positions (L12-low, L11-low), for the three bust engines only: the exact solver did not finish, so the move came from the search.**
- In L12-low and L11-low, the exact solver uses up its 40,000-state budget. The regular search then runs as well, so the decision pays for both.
- Even the benchmark's 2,000,000-state between-cards pre-solve does not finish these positions. It took 6,433–8,766 ms before stopping ("budget hit"). After the pre-solve, every engine chose the same move as when cold.
- So in these two positions the "12-card exact window" did not apply in practice. How often this happens in real games was **not measured**.
- In the two ten-heavy stress positions (L12-tens, L11-tens), the exact solve finished in 3,096–17,115 states (about 5–45 ms). This is not a general rule: some ten-heavy regression positions needed 333,894–1,641,426 states in the audit's solve (§2.5; decks 0903, 0639, 0027), although that solve is set up differently.
- This is one plausible mechanism for the budget hypothesis in §2.5. It is not shown to apply to the regression decks, several of which are ten-heavy rather than low-card (`final-Latest-Last_Gen.json` → `cases[].position.remainingDeck`).

#### 3.3 Noteworthy positions

- **A1 (A+A+9). All three engines turn down an immediate soft-21 clear worth +400.**
  - Instead they put the 9 on the empty column. Latest's values: empty column 7,901.4 vs the clear 7,753.7. Experimental: 7,845.5 vs 7,710.0.
  - A much larger check search on Latest (103,237 nodes at depth 3, against 4,946 nodes at depth 2 in the decision) kept the preference: 7,908 vs 7,683.
  - **Hypothesis:** the engines value A,A (hard 2) as a base for a five-card hand, which a ten cannot bust.
  - **Not confirmed.** A rollout comparison was not run, because of the CPU limit during the benchmark.
- **A4 (four Aces in one column, 7 incoming, streak 2). All three engines take the 21 in column 2 first (+900), not the five-card 21 in column 1 (+1,500).**
  - Search values for Latest: 9,414.1 vs 8,114.3.
  - The audit's reading is that the sequencing is sound. A,A,A,A with four cards (hard 4) is guaranteed to clear on any next card, so cashing column 2 first keeps the streak running into a guaranteed clear. The next clear then earns the +1,000 bonus for a 4th consecutive clear.
  - This is reasoned, **not exactly solved** (the position is outside the exact window).
- **L12-tens: the only position where the engines disagree.**
  - Latest and Experimental use a Hold to restart column 1 with the 4. Last Gen plays the 4 on column 1 (T,6,4 = 20).
  - **Confirmed by exact solve:** both choices are exact ties under each engine's own objective, so the order in which moves are listed decides. Latest's tie: Hold on column 1 = Hold on column 2, both 8,393.6. Last Gen's tie: column 1 = column 2 = column 3, all 8,686.4.
  - This is an objective difference, not an error.
  - Latest's exact value (8,393.6) *includes* its 9,000 bonus and is still below Last Gen's plain 8,686.4. So, by these exact solver values, the never-bust-when-avoidable rule costs at least about 290 expected points in this ten-heavy 12-card ending. Whether the same rule drives the nine "objective" cases in §2.5 was not measured.
- **Undo-mode U3 and U4: correct.**
  - **U3:** the undo-recovery planner finds the expected recovery: undo the 5, put it on column 3, and the 8 then fits on column 4 without a bust. The gain is 87 points after the 13-point time cost.
  - **U4:** correctly finds no recovery, because the previous card had no other safe column.
  - A structural check shows that in the simulator's 4-column Undo mode, the action just before a forced bust is always a plain placement, which can be undone. In the app, a restored session or a preceding game Undo can leave no undoable action on record (STRESS.md, "Structural check (undo mode)").

#### 3.4 App in-game Undo (`src/engine/session.ts`, Undo-mode rules)

Source: STRESS.md, "App-level game Undo".

| check | result |
|---|---|
| UNDO-1 Undo right after a clear | refused, as expected |
| UNDO-1w Undo right after a wild clear | refused, as expected |
| UNDO-2 Undo right after a bust | refused, as expected |
| UNDO-3b Two presses where the earlier action is a clear | first allowed, second refused, as expected |
| UNDO-4 The app's own input correction (not the game's Undo) after a clear | allowed by design; the remembered next card is dropped |
| UNDO-5 Undo in bust mode | refused, as expected (the bust mode has no Undo) |
| **UNDO-3 Two Undo presses in a row after two plain placements** | **unexpected: the second press is allowed** and rewinds both placements; only a third press is refused |
| **UNDO-3k Remembered next card after two presses** | **bug:** after the second press, the app still tells the engine "next card = 9", but the next card is now the undone 8 |

"As expected" means the result matches the app's encoded Undo rules: depth 1, no Undo after a clear, a bust or the end of the game (`src/config/blitzRules.ts`). Those three limits are **provisional** and unverified against the real game (survey-rules.md, line 125). The owner must confirm them.

**UNDO-3: the behaviour is confirmed in code. Whether it is a bug depends on the real rules.**
- **Cause:** `gameUndo` restores the previous state, and that state's action history still ends with the earlier placement. `gameUndoTarget` only checks that this last record is a plain placement. Nothing records that an Undo was just used.
- This contradicts the app's own model of Undo: `undo.depth = 1`, the calibration item "undo-boundary", and a planner that plans one step only.
- The transcribed rule ("unlimited but only reverses the latest action") is ambiguous. **Whether the real game client allows a second press is unverified. The owner should confirm the rule.**

**UNDO-3k: a definite bug in the app's session layer, whatever the rule.**
- `gameUndo` keeps the remembered next card (`knownNext`) on every press.
- After two presses, the recommendation for the 5 is computed as if the next card were the 9. The actual next card is the 8.
- **The advice is therefore based on wrong information.** This must be fixed before Undo-mode advice is sold.
- **Inference:** the 1,000 benchmark games in Undo mode are not affected. They run through `simulateBlitzGame` (BENCHMARK_METHOD.md §3; FIXES.md F5), not through the app's session layer.
