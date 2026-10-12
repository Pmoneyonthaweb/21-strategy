## 52 Card Undo – results

Mode id `undo`. Product name "52 Card Undo". In the repository this is **21 Blitz**, rules version **r56d027b6**
(`src/config/blitzRules.ts` `BLITZ_RULES`). The mapping from product name to repo mode is **INFERRED**: the product
names do not appear anywhere in the repository, and 21 Blitz is the only mode with an in-game Undo. **The owner must
confirm it.** (src: `ENGINE_MANIFEST.json` → `modes.undo.mappingStatus`; `survey-rules.md` §8)

Deck set: `undo-final-1000`, 1,000 fresh decks, set hash `348d5cb7…6b46`. The 2,050 audit decks were compared with
7,893,806 known decks: every seeded deck stream the repo uses, over whole index ranges and regenerated in both deck
makeups, plus every saved deck file, also checked with wild cards folded to tens. That is a superset of the decks the
repo actually used for training, tuning or earlier tests. There were 0 matches, so these are validation results, not
exploratory ones. (src: `BENCHMARK_SUMMARY.json` → `modes.undo.deckSetHash`; `decks/INDEPENDENCE.txt`, per-stream
lines and last line; `ENGINE_MANIFEST.json` → `decks.independence`)

Paths below are relative to `product-audit/` unless they start with `src/`, `docs/` or `HANDOFF.md` (repo root).

### Bottom line

- **Only one engine can play this mode.** It is `blitz-optimal-8-v1@a15df05`, assigned to the Latest tier. It exists
  only on the working branch and is not on `origin/main`. Last Gen and Experimental are **unsupported** here. So no
  tier comparison is possible, and paid tiers **cannot differ** in this mode today.
- **The engine ran cleanly.** 1,000 of 1,000 games finished with 0 crashes, 0 timeouts and 0 invalid moves. An
  independent rules scorer reproduced every game's score. In 38 shipping-arm games this needed a reconstruction of
  an unrecorded re-placement column. Two games have short breakdown counters because of a simulator recording bug, but
  their scores are correct (§5).
- **Strategy quality (board score, no time award):** mean **8,398**, median **8,475**, SD 1,631.
- **The Undo recovery feature** (when every placement of the current card busts, undo the previous card and place it
  elsewhere) cuts the share of games with a bust from 48.9 % to 47.9 %. It was used in 40 games. In 34 it avoided the
  bust; in 6 the current card still busted after the re-placement (§3).
- **It shows no measurable gain in mean score:** −9.9 points, 95 % interval [−29.5, +9.05], so any gain is at most
  about 9 points. This is a supplementary comparison of the same engine with recovery on and off, and it assumes the
  player accepts every recovery offer (§3).
- **The timed score is a model output, not a measurement.** It rests on an ASSUMED 2.0 seconds per card. The app
  itself has **no game clock** and shows no time award.
- **One bug and one unconfirmed behaviour in the app's game Undo.** A second Undo in a row is allowed, which
  contradicts the app's own one-step model; the real game's rule is unconfirmed. After that second Undo the engine is
  told the wrong next card, which is a bug either way (§6).
- **The live recovery planner has no time or node limit.** Its cost per forced bust was **not measured**. Bound it
  before serving this engine from a backend (§6; `survey-tooling.md` §0.6).
- **Many Blitz rule details are PROVISIONAL or ASSUMED:** 6 of the 21 recorded rule items are PROVISIONAL (for example
  "a bust clears the column", the early-end time scaling and the Undo limits), the whole time model is ASSUMED, and all
  11 calibration items are still open. The other rules were transcribed from a source page the repo never fetched. No
  real Blitz game has been recorded in the repository, so all numbers here are conditional on the written rules.
  (src: `src/config/blitzRules.ts` `BLITZ_RULE_EVIDENCE`, lines 121–143: 14 TRANSCRIBED, 6 PROVISIONAL, 1 INFERRED;
  `survey-rules.md` §4, §7)

---

### 1. Which engines exist for this mode

| Tier | Engine ID | Status in `undo` | Why |
|---|---|---|---|
| Last Gen | `optimal-6@6c036de` | **unsupported** | The code at 6c036de has a 10-rank card alphabet (no wild card), no Blitz rules and no undo/peek planning, so it cannot represent this deck. No earlier Blitz engine has ever existed. |
| Latest | `blitz-optimal-8-v1@a15df05` | **supported – the only engine** | The Optimal-8 search family under Blitz rules. |
| Experimental | `optimal-8-maze-v1c@a15df05` | **unsupported** | The maze model is tagged with the bust-mode rules (r130489e2). The search refuses it under Blitz rules, and the app's maze toggle is bust-mode only. The Blitz-trained model `blitz-lin-v1` did not beat the fallback model and was never promoted (see below). The selective-peek planner is not in the app. |

(src: `ENGINE_MANIFEST.json` → `engines[*].modesUnsupported.undo` and `unsupported[]`; `survey-versions.md` §4)

**What this means for the tiers.** Anyone who gets the Undo mode gets the same engine. In the audit's prototype API,
the Undo engine is offered to the Latest and Experimental tiers and not to Last Gen. (src: `PRIVACY_AND_API.md`,
entitlement list, lines 103–104)

**About the Undo engine** (src: `ENGINE_MANIFEST.json` → engine `blitz-optimal-8-v1@a15df05`; `survey-versions.md` §4)

- **Search.** It uses the bust-mode Latest search settings, minus the 9,000-point endgame target
  (`BLITZ_SIM_SEARCH`, `src/config/blitzEngine.ts`). Its configuration has not changed since commit a32412d.
- **Leaf model.** It uses **`streak-full-v2`** (sha256 `59ddfa02…ca1d`) as a **labelled fallback evaluator**. This
  model was trained under the bust-mode (Triumph) awards. The Blitz-trained `blitz-lin-v1` did not beat it: paired
  **−110 ± 152** on 400 development decks (158 wins / 185 losses), so it was not promoted. That range (−262 to +42,
  editor arithmetic) includes zero, so "worse" is not established. The two runs also used different thread counts (2 vs 3), and
  results in this code depend on the thread layout. This is the repo's own earlier result, not re-measured here.
  (src: `survey-versions.md` §4; `results/final/undo.json` → `evaluator`; `HANDOFF.md` "Evaluator comparison";
  `survey-tooling.md` §0.3, §2)
- **Branch.** Blitz exists only on this working branch. It is **not on `origin/main`**. [V] (src: `survey-rules.md` §0)
- **Rule status.** Many Blitz rule fields are **PROVISIONAL**, and the time model is **ASSUMED**. All 11 items of
  `BLITZ_CALIBRATION_CHECKLIST` are still open. (src: `ENGINE_MANIFEST.json` → `modes.undo.mappingStatus`;
  `survey-rules.md` §7)
- **Known gap.** The benchmark simulator does not run the 2,000,000-state endgame pre-solve between cards that the
  live app worker performs (2,500,000 states). Simulated endgame decisions may therefore be weaker than live ones.
  (src: `ENGINE_MANIFEST.json` → `engines[engineId=blitz-optimal-8-v1@a15df05].knownGap`; `survey-tooling.md` §0.4)

---

### 2. Results of the shipping engine (arm `none`)

**What arm `none` is.** It is the shipping behaviour, meaning the behaviour the app on this working branch uses
(Blitz is not on `origin/main`, §1). The engine never suggests a peek at the next card. When every placement of the
current card would bust, and the previous placement can still be undone, the engine considers undoing that placement
and putting the previous card elsewhere. This "forced-bust Undo recovery" is described in §6.

In the app the recovery is only an *offer*. The benchmark assumes the player **accepts every offered recovery**: the
simulator applies every recovery plan it finds. (src: `BENCHMARK_METHOD.md` §3; `survey-tooling.md` §2 "Which arm the
app ships"; `survey-rules.md` §3; `src/engine/blitzPlanning.ts`:276-284, the plan is applied directly;
`server/README.md` "Undo semantics", item 3)

**Board score.** The board score is the cards and bonuses earned on the board, with **no time award**. It is the
strategy-quality result.

| Measure | Latest – `blitz-optimal-8-v1@a15df05`, arm `none` |
|---|---|
| Games attempted / finished without failure | 1,000 / 1,000 |
| Failures: exceptions / timeouts (> 10,000 ms per decision) / invalid actions | 0 / 0 / 0 |
| Slowest single decision (wall time, under benchmark load) | 492.9 ms |
| Games re-checked by the independent scorer | 1,000 |
| **Board score: mean** | **8,398.05** |
| Median | 8,475 |
| Standard deviation | 1,631.4 |
| Minimum | 0 |
| P10 / P25 | 6,900 / 7,700 |
| P75 / P90 | 9,350 / 10,205 |
| Maximum | 12,350 |
| Busts per game | 0.663 |
| Games with at least one bust | 47.9 % |
| Busts per game: 0 / 1 / 2 / 3 | 521 / 333 / 108 / 38 games |
| Forced busts per game (every placement busts) | 0.663 |
| Avoidable busts per game | 0.0 |
| Deck completion (all 52 cards played) | 96.2 % |
| Bust-out (game ended by the 3rd bust) | 3.8 % |
| Perfect (board empty after the last card; +1,000) | 22.3 % |
| No-bust award (0 busts at deck end; +100) | 52.1 % |
| Recovery considered per game (forced bust after a reversible placement) | 0.697 (697 times) |
| Undos per game / recoveries per game | 0.04 / 0.04 (40 games, one each) |
| Recoveries that avoided the bust | 34 of 40 (in 6 the current card still busted; derived, see §3) |
| Peeks | 0 |
| Holds | not part of this mode (rules: 0 Holds) |
| Wild clears per game | 1.956 (both wilds cleared in 969 games, one in 18, none in 13) |
| Clears per game (recorded) | 15.674 (true value 15.676; see §5) |
| Longest streak, mean | 2.942 |
| Longest streak: 0 / 1 / 2 / 3 / 4 / 5 | 1 / 16 / 248 / 521 / 203 / 11 games (6 is the rules maximum; never reached) |
| Streak points per game | 1,645.75 |
| Board score split: hand points / streak points / end awards | 6,476.2 (recorded; 6,477.2 true) / 1,645.75 / 275.1 |
| Time-up endings | 0 |

Sources:

- `BENCHMARK_SUMMARY.json` → `modes.undo.engines.latest`: all summary statistics, rates, per-game counts and failures.
- `BENCHMARK_RESULTS.csv`, rows with `engine_id` = `blitz-optimal-8-v1@a15df05 (arm none)`: the distributions
  (busts, wild clears, longest streak).
- `results/final/undo.json`, arm `none` records: the board-score split and the recovery count.
- `failureRules` in the same summary: the timeout threshold.
- `survey-rules.md` §2: the maximum streak of 6.

**How to read it**

- **Failed games and completed-only statistics.** A failed game would score 0 in the headline (`failureRules`). None
  failed, so the completed-game-only statistics are identical to the headline (`completedOnlyScore`).
- **"Finished" versus "completed".** "Finished without failure" (1,000) is not the same as "deck completed" (962). In
  38 games the third bust ended the game early. That is a normal ending under the rules: the game keeps the points
  earned and gets no end awards.
- **The 0-point game is real.** It is deck `undo-final-0781`: three forced busts within the first 16 cards and no
  clears. Arm `base` scored the same 0. (src: `results/final/undo.json`, record 781 in both arms)
- **Every bust was forced.** The engine never chose a bust when a safe placement existed (avoidable busts 0.0).
- **The score split adds up.** End awards: 1,000 × 22.3 % Perfect + 100 × 52.1 % no-bust = 275.1. The split sums to
  the mean board score once the 1,000 hand points missing from two misrecorded games are added back (§5).
- **Engine version.** Every one of the 1,000 games was played by `blitz-optimal-8-v1@a15df05`.
  - The result rows carry the working-tree label `5376bd5+dirty`.
  - The 14 files hashed before and after the run (12 engine, rules and model files plus repo `scripts/engines.ts` and
    `scripts/pairedBenchmark.ts`) are identical to each other, and identical to
    the frozen a15df05 hashes. These files include `blitzPlanning.ts`, `blitzRules.ts`, `blitzEngine.ts` and
    `streak-full-v2.ts`.
  - The uncommitted edits in the working tree touch no engine, rules or model file.
  - **Gap in the run-time hash list.** Seven other engine source files listed in `source-hashes.json`
    (`compactGame.ts`, `columnTable.ts`, `wildScoring.ts`, `cards.ts`, `gameEngine.ts`, `scoringEngine.ts`,
    `handEvaluator.ts`) were not hashed before and after the run. Editor check afterwards: their copies in the same
    working tree (still commit 5376bd5) hash equal to the a15df05 values. This was checked after the run, not during it.
  - (src: `results/final/engine-files-{before,after}.sha256` compared with `source-hashes.json` key `HEAD_a15df05`;
    `ENGINE_MANIFEST.json` → `note`; editor sha256 check of the working tree against `source-hashes.json`)

---

### 3. Supplementary: Undo recovery on (shipping) vs off (arm `base`)

> **Supplementary – not a tier comparison.** This is the **same engine** on the **same 1,000 decks**, with the
> forced-bust recovery switched off (`base`). It shows what the recovery feature is worth. It says nothing about Last
> Gen or Experimental.
> (src: `BENCHMARK_SUMMARY.json` → `modes.undo.pairs[0].note`)

**Side by side**

| Measure | Shipping (`none`, recovery on) | `base` (recovery off) |
|---|---|---|
| Games / failures | 1,000 / 0 | 1,000 / 0 |
| Board score: mean / median / SD | 8,398.05 / 8,475 / 1,631.4 | 8,407.95 / 8,500 / 1,623.25 |
| Min / P10 / P25 / P75 / P90 / max | 0 / 6,900 / 7,700 / 9,350 / 10,205 / 12,350 | 0 / 6,945 / 7,737.5 / 9,350 / 10,200 / 12,350 |
| Busts per game | 0.663 | 0.675 |
| Games with at least one bust | 47.9 % | 48.9 % |
| Deck completion / bust-out | 96.2 % / 3.8 % | 96.4 % / 3.6 % |
| Perfect / no-bust award | 22.3 % / 52.1 % | 22.7 % / 51.1 % |
| Undos (= recoveries) per game | 0.04 | 0 |
| Clears / wild clears per game | 15.674 / 1.956 | 15.678 / 1.956 |
| Longest streak / streak points | 2.942 / 1,645.75 | 2.945 / 1,649.25 |

(src: `BENCHMARK_SUMMARY.json` → `modes.undo.engines.latest` and `.latest-arm-base`)

**Paired comparison** (shipping minus base, identical decks)

| Statistic | Value |
|---|---|
| Mean paired difference | **−9.9** |
| 95 % paired-bootstrap interval | **[−29.5, +9.05]** (10,000 whole-deck resamples, seed 20261007, percentile) |
| Median / SD of the difference | 0 / 310.99 |
| Wins / ties / losses | 16 / 964 / 20 |
| Shipping worse by ≥ 1,000 points / ≥ 500 points | 11 decks (1.1 %) / 12 decks (1.2 %) |
| Shipping better by ≥ 1,000 points / ≥ 500 points | 7 decks (0.7 %) / 10 decks (1.0 %) |
| Largest loss | deck `undo-final-0990`: 3,600 vs 8,650 (−5,050) |
| Largest gain | deck `undo-final-0421`: 7,800 vs 3,850 (+3,950) |

(src: `BENCHMARK_SUMMARY.json` → `modes.undo.pairs[0]`; the 1,000-point threshold is predeclared in
`BENCHMARK_METHOD.md` §5)

**Wins/ties/losses count the decks on which one engine scored more than another engine on the identical deck. They
are engine-versus-engine comparisons, not win rates against customers or against opponents on any third-party
platform.** (Here both "engines" are the same engine with recovery on and off.)

**Yes/no outcomes** (exact McNemar test on the decks where the two arms disagree)

| Outcome | Shipping | Base | Only shipping / only base | p |
|---|---|---|---|---|
| Any bust in the game | 47.9 % | 48.9 % | 0 / 10 | **0.002** |
| Perfect | 22.3 % | 22.7 % | 4 / 8 | 0.388 |
| Board score ≥ 9,000 | 34.7 % | 34.9 % | 4 / 6 | 0.754 |
| Board score ≥ 10,000 | 13.2 % | 12.9 % | 4 / 1 | 0.375 |
| Bust-out (3 busts) | 3.8 % | 3.6 % | 3 / 1 | 0.625 |

(src: `BENCHMARK_SUMMARY.json` → `modes.undo.pairs[0].binaryOutcomes`)

**What is confirmed**

- **The recovery fires rarely.** It was taken in 40 of 1,000 games. In the other 960 games both arms scored exactly
  the same. All 36 decks with different scores are recovery games; the other 4 recovery games tied.
  (derived from `BENCHMARK_RESULTS.csv`, `recoveries` and `score` per deck)
- **It removes some busts.**
  - Across the 40 recovery games: 51 busts with recovery vs 63 without. Games with any bust: 30 vs 40.
  - Over all decks, the any-bust share falls by one point, and the effect is one-directional: 10 decks lost their bust,
    and no deck gained one (p = 0.002).
- **Not every recovery avoids the bust.** In 34 of the 40 recoveries the bust was avoided. In 6 (decks 0007, 0150,
  0202, 0421, 0614 and 0737) the engine re-placed the previous card and the current card still busted.
  - Why: after the re-placement the moves are recomputed, and nothing requires a safe one. The engine takes the undo
    whenever its own estimate of the rearranged position beats accepting the bust by more than the 13-point time
    cost. (src: `src/engine/blitzPlanning.ts`:61-73 `planUndoRecovery`, :276-284)
  - Derived: 697 recovery checks − 40 recoveries = 657 busts accepted without a recovery, yet 663 forced busts were
    recorded. In each of the 6 decks, `recoveries` = 1 and `recoveriesConsidered` = `forcedBusts`.
    (src: `results/final/undo.json`, arm `none` records)
  - Example, deck 0007: the 10th card (a ten) busted every column. The engine undid the 3 and moved it to column 0;
    the ten still busted every column (totals 28 / 27 / 22 / 30). (src: `reference/verify-final.csv` line 4009;
    `replays/final/undo/blitz-optimal-8-v1__none.jsonl`, deck 0007; column totals are editor arithmetic)
  - Deck 0421, the largest single gain (+3,950), is one of these 6.
- **It does not raise the mean board score.**
  - The 95 % interval includes 0 and leans negative.
  - On the 40 recovery games, the mean board change is −247.5 per game. This is descriptive only; no interval was
    computed for this subset.
  - The mean timed score is also 10.3 points lower (9,155.98 vs 9,166.26). That figure is a plain difference of means
    under the assumed time model, with no interval.
  - (derived from `BENCHMARK_RESULTS.csv`; `BENCHMARK_SUMMARY.json` displayed-score means)
- **The repo's earlier study agrees.** It found −8 (−38 … +22) for the same comparison on its own 1,000 decks, on the
  displayed score. (src: `HANDOFF.md`, "Final run – 1,000 held-out decks"; cited in `survey-rules.md` §3)

**Hypotheses, not tested**

- **Small sample.** With only 40 affected games, the cards that come after a recovery may dominate the outcome.
- **Estimate error.** The recovery decision relies on the engine's own value estimates, which come from a
  bust-mode-trained fallback model, minus a 13-point time charge. Errors in those estimates could make a recovery look
  better than it is.
- **Not investigated.** The large single-deck losses (for example deck 0990, −5,050) were **not** traced move by
  move in this audit.

**Business reading.** The recovery helps players avoid a bust in about 1 game in 100. It is not a score feature.
Do not market it as one on this evidence.

---

### 4. Timer: what the timed score includes and excludes, and what the app enforces

**The rule.** A game has a **180-second clock**. The player earns **10 points for each second left** (TRANSCRIBED).
(src: `survey-rules.md` §5)

- **Completed deck:** award = floor(10 × max(0, seconds left)).
- **Early ending (third bust):** the award is scaled by cards played ÷ 52 (PROVISIONAL).
- **Time-up:** ends a simulated game with no end awards (PROVISIONAL).

(src: `BENCHMARK_SUMMARY.json` → `modes.undo.timerSensitivity.basedOn`; `survey-rules.md` §5)

**How the simulator spends time.** It charges **fixed, ASSUMED** times. Nothing in it is a measured delay.

| Delay | In the timed score? |
|---|---|
| Per card | Yes, a fixed **2.0 s** (ASSUMED). It stands in for all reading, thinking and input time. |
| Per Undo / per re-place | Yes, a fixed **0.5 s / 0.8 s** (ASSUMED). That is 1.3 s = 13 points per recovery. |
| Clock during an Undo | Assumed to keep running (calibration item `undo-restores`, open). |
| Engine computation time | **No.** |
| Network round-trips | **No.** |
| Animation | **No.** |
| Real human input speed | **No. Not measured.** The 2.0 s figure is an assumption, not an observation. |

(src: `BENCHMARK_SUMMARY.json` → `modes.undo.timeModel (ASSUMED)`; `BENCHMARK_METHOD.md` §8; `survey-rules.md` §3, §5)

**Engine time.** For scale only: the engine's wall time per game in the benchmark was 1,596.58 ms on average. That
was measured with 7 games running in parallel, so it is not a latency figure. Under the time model this time costs the
player nothing. The live per-move latency is reported in the server-requirements section.
(src: `BENCHMARK_SUMMARY.json` → `decisionMsPerGame (wall, under benchmark load)`)

**Displayed (timed) score – CONDITIONAL on the assumed time model**

| Measure | Shipping (`none`) | `base` (supplementary) |
|---|---|---|
| Mean | 9,155.98 | 9,166.26 |
| Median | 9,228.5 | 9,260 |
| SD | 1,639.2 | 1,631.28 |
| Min / P10 / P25 | 455 / 7,660 / 8,460 | 455 / 7,705 / 8,497.5 |
| P75 / P90 / max | 10,110 / 10,965 / 13,110 | 10,110 / 10,960 / 13,110 |
| Mean time award | 757.9 | 758.3 |
| Mean simulated game time | 102.8 s | 102.8 s |
| Games where the clock ran out | 0 | 0 |

(src: `BENCHMARK_SUMMARY.json` → `displayedScoreTimed (CONDITIONAL …)`, `timeAwardMean`, `timeUpGames`; mean game time
from `results/final/undo.json` → `timeSec`)

The minimum of 455 comes from deck 0781. That game ended after 16 cards (32 simulated seconds), and its time award was
scaled for the early end.

**Sensitivity to the assumed seconds per card** (0.5 s per Undo and 0.8 s per re-place kept)

| Seconds per card | Mean time award | Mean displayed score | Games where the clock would expire |
|---|---|---|---|
| 1.0 | 1,267.9 | 9,666.0 | 0 |
| 1.5 | 1,012.9 | 9,411.0 | 0 |
| **2.0 (recorded run)** | **757.9** | **9,156.0** | 0 |
| 2.5 | 502.9 | 8,900.9 | 0 |
| 3.0 | 247.9 | 8,646.0 | 0 |
| 3.4 | 43.9 | 8,442.0 | 0 |

(src: `BENCHMARK_SUMMARY.json` → `modes.undo.timerSensitivity.rows`. The 2.0 s row reproduces the recorded award
exactly: `checkAtRecordedModel`, 757.932 = 757.932.)

- **Each extra 0.5 s per card costs about 255 points per game** (differences between adjacent rows).
- **The table only holds while the clock does not run out.** At about **3.46 s per card** (180 s ÷ 52 cards), a full
  game passes 180 s. The game would then be cut short, and the board score would change too. That case needs a
  re-simulation, which was **not done**.
- **Human input speed was not measured.** The rows are what-ifs, not a forecast of real timed play.

**Does the app enforce the clock?** No, as far as the code shows. [V] (src: `survey-rules.md` §5)

- **No game clock.** The app computes no game clock and no time award. The preset flag `features.timeAward` is
  declared but never read. There is no `TIME_UP` ending.
- **Optional practice timer.** The app has a 3-minute practice timer (`startTimer`, default 180,000 ms).
  When it runs out, the app only records a summary and notes it in history; **the game continues**. The summary
  includes the average gap between card inputs. The survey describes this timer under the bust mode; whether it is
  offered in the Blitz preset was not checked. (src: `survey-rules.md` §5; `src/hooks/gameStore.ts`:691-732,
  `startTimer(durationMs = 180_000)`, and `endTimerIfRunning` records `avgInputIntervalMs`;
  `src/replay/historyService.ts`:319-326, "The game itself keeps going")
- **Consequence.** In the app today, a "52 Card Undo" game is **not time-limited** and shows no time award. The timed
  score in this section exists only in the simulator.

---

### 5. Recording and telemetry checks

**The independent scorer.** It is a Python rules scorer written only from the written rules documents
(`reference/rules_ref.py`; 33 tests in `reference/test_rules_ref.py`, saved run `reference/unittest.log`: "Ran 33
tests", OK). It re-played all 2,000 Undo games (src: `reference/verify-final.csv`). In this mode it is the only
per-game rules check: the predeclared re-play through the app's own rules engine covers the Bust replays only, because
the app has no batch re-player for Blitz traces (`FIXES.md` F15).

| Arm | OK | OK by reconstruction | Breakdown mismatch only |
|---|---|---|---|
| `base` | 1,000 | – | – |
| `none` (shipping) | 960 | 38 | 2 |

- **Deck, legality and ending checks passed.** For all 2,000 Undo replays, no row has the status `DECK_ERROR`,
  `ILLEGAL` or `TERMINAL_ERROR`. So the dealt cards equal the deck file (no repeated or missing cards), every move is
  legal (including that a recovery only undoes a plain placement of the previous card), and each game ends exactly at
  the third bust or after the last card. (src: `reference/verify_replays.py` docstring, list of checks and statuses;
  `reference/verify-final.csv`, status column of the 2,000 `undo` rows)
- **Breakdown counters short in two games (FIXES F5).**
  - Affected decks: `undo-final-0287` and `undo-final-0985`. In each, the recovery re-placed the previous card and that
    re-placement completed a hand.
  - Cause: the simulator (`simulateBlitzGame`, recovery branch, `src/engine/blitzPlanning.ts`) applies that move but
    does not add its hand points and clear to the counters.
  - Deck 0287: hand points recorded 6,400 vs 6,800 in the reference; clears 14 vs 15.
  - Deck 0985: hand points recorded 5,800 vs 6,400; clears 15 vs 16.
  - **The score, busts, end awards, time and legality all agree.** The two games keep their verified scores. They are
    classified `OK_SCORE_BREAKDOWN_MISRECORDED` in `BENCHMARK_RESULTS.csv`.
  - Effect on §2: clears per game is understated by 0.002, and hand points by 1.0 per game. The score is not affected.
  - The engine bug is **reported, not fixed** (engine code is out of scope).
  - [I] The 600-point gap on deck 0985 matches the five-card award, not the 400 for a 21. FIXES F5 says "here a 21";
    that wording probably fits only deck 0287. The conclusion is unchanged.
  - Not checked: whether the app's own recovery path (`session.ts` `acceptRecovery`) has the same counting gap.
  - In `reference/verify-final.csv` these two games keep the status `MISMATCH` (fields `ptsHands`, `clears` only).
    The reclassification to `OK_SCORE_BREAKDOWN_MISRECORDED` happens in `BENCHMARK_RESULTS.csv`.
  - (src: `FIXES.md` F5; `reference/verify-final.csv`, engine `blitz-optimal-8-v1__none`, index 287 and 985, file
    lines 4289 and 4987)
- **38 games verified by reconstruction.**
  - The trace records *that* a recovery happened, but not *where* the previous card was re-placed. The verifier
    therefore tries each legal alternative.
  - In 34 games exactly one alternative reproduced the record. In 3 games, two did; in 1 game, three did. In those 4
    games the trace cannot tell which column was used, but the recorded result is reproduced either way.
  - **Recommendation:** record the re-placement column in the trace.
  - (src: `reference/verify_replays.py` docstring; `reference/verify-final.csv` `notes`)
- **Determinism and repeatability.** The engine is deterministic and has no random seed. Results depend on the
  7-thread block layout, because a worker's endgame memo carries over across its block of decks; they reproduce only
  with the same layout. (src: `BENCHMARK_METHOD.md` §1, §3; `results/final/undo.json` → `layout`)
- **Repeatability check, which also shows that recording traces does not change decisions.** Arm `none` was re-run on
  the same decks with the same 7-thread layout and traces switched off. All 24 non-timing fields of all 1,000 game
  records are identical, and the mean board score is 8,398.05 in both runs. (src:
  `results/final-notrace/undo-none-notrace.json` compared record by record with `results/final/undo.json` arm `none`;
  `COMMANDS.md` §8)
- **Replays.** Full per-card traces of every Undo game (4,204,504 and 4,264,678 bytes per 1,000 games, about
  4.2–4.3 KB per game, auditor arithmetic; no compact Undo format was built) are kept in
  `replays/final/undo/blitz-optimal-8-v1__{none,base}.jsonl`.

---

### 6. What Undo does, and what it reveals

**Two different "undo" buttons in the app** (src: `survey-rules.md` §3)

| | Input correction ("FIX INPUT" in Blitz; key ⌫/U) | **Game Undo** ("GAME UNDO"; key Z; Blitz only) |
|---|---|---|
| Purpose | Fixes a typing mistake | A move in the game |
| Depth | Unlimited, back to an empty game | One step: only the latest action |
| Allowed after | Anything, even a finished game | Only a **plain placement**. Refused after a clear (wild clears included), a bust or the game end. |
| Next card already seen | Forgotten (`knownNext` cleared) | **Kept** (`knownNext` kept) |
| Time cost | None | Simulator only: 0.5 s Undo + 0.8 s re-place (ASSUMED) |

**The rule as written.** "Undo is unlimited but reverses only the latest action; seeing the next card before undoing
is permitted" (TRANSCRIBED, `src/config/blitzRules.ts`:140).

- The code encodes this as `undo {depth:1, afterClear:false, afterBust:false, afterTerminal:false}`.
- The three "after" limits are PROVISIONAL.
- `gameUndo` restores the position before the placement exactly: score, streak, busts and deck counts. The undone
  card goes back into the player's hand.
- (src: `survey-rules.md` §3)

**Information: Undo does not rewind randomness.**

- **The deck order is fixed.** Nothing is reshuffled. In the simulator, the same card is dealt again after a recovery
  (`blitzPlanning.ts`:276-284). In the app's practice mode, the same card is expected again. In real play the player
  types the cards they see.
- **A revealed card stays known.** Placing a card reveals the next card. After an Undo, that next card is still known.
- **So a "peek" is legal under the transcribed rule.** The player places a card, looks at the next one, then undoes.
  This buys one card of look-ahead. Under the assumed time model it costs 1.3 s (13 points) if the move is changed.
  The rule was transcribed from a source page the repo never fetched, so the owner must confirm it (§7).
- **Unenforced detail.** A code comment says the undone card is "remembered as the next card to enter". No such
  field exists, and in real play nothing forces the player to re-enter that card. [I]
- (src: `survey-rules.md` §3–§4)

**How the shipping engine uses Undo** (arm `none`)

- **No peeks.** The engine never peeks, and the app never suggests a peek. If a player peeks on their own and types in
  the next card (key N), the engine uses it. That case has no benchmark arm and was not measured. (src:
  `survey-tooling.md` §2)
- **Recovery only.** Recovery triggers when every placement of the current card X busts and the previous card P was a
  plain, reversible placement. The engine then compares two values:
  - accepting the bust;
  - undoing P and putting it elsewhere, knowing that X comes next.

  It recommends the undo only if it is worth more than 13 points (the assumed time cost). X has already been revealed,
  so this uses only information the player legitimately has. (src: `survey-rules.md` §3, `planUndoRecovery`)
  The re-placement does not have to make X safe: in 6 of the 40 benchmark recoveries X still busted (§3).
- **In the simulator, every forced bust can be checked for recovery.** In 4-lane Blitz, the action just before a
  forced bust is always a plain placement, because a clear or a bust leaves an empty lane, and any card is safe on an
  empty lane. In the app it is different: right after a game Undo, or in a restored session, the previous action may
  not be on record. (src: `stress/STRESS.md`, "Undo mode" paragraph and "Structural check (undo mode)")
- **Stress cases behave as expected.**
  - U3: the engine finds the expected recovery: undo the 5 and re-place it, so the 8 avoids the bust. The engine's
    own estimate of the gain is 87 points after the time cost (search values 5,663.2 vs 5,563.2 minus 13; not an
    exact evaluation).
  - U4: no recovery is offered, because the previous card had no other safe lane.
  - Both forced busts are accepted legally.
  - (src: `stress/STRESS.md` §6)
- **Hidden-information test passed.** Pairs of decks shared their first k cards (k = 10 to 50) and differed after
  that.
  - Shipping arm `none`: **60 pairs, 0 violations**. In every tested pair, all decisions on the shared prefix were
    identical. The pair records do not say whether a recovery happened on the prefix. That the recovery reads only
    the current card is established by reading the code (`survey-rules.md` §4), not by this test.
  - Peek research arm `always`: also 0 violations in 60 pairs. In 11 pairs the decision changed at the last shared
    card. That is allowed: a peek there reveals the next card, which is the first card that differs between the two
    decks.
  - Both undo anchor games reproduced. Three undo base decks at k = 50 were skipped because no partner deck could
    differ.
  - (src: `hidden-info/results.json` → `byEngine.undo/none`, `byEngine.undo/always`, `anchors`, `skippedBaseDecks`)
- **Not in the product.** The repo's earlier research found that a *selective* peek planner was worth +117
  (+8 … +227) points on its displayed score. That result depends entirely on the assumed time model. The planner is
  **not in the app** and was **not benchmarked in this audit**. (src: `HANDOFF.md` "Final run"; `ENGINE_MANIFEST.json`
  → `unsupported[1]`)

**App game Undo: one bug and one unconfirmed behaviour found by the stress suite** (src: `stress/STRESS.md`,
"App-level game Undo – one confirmed behaviour and one bug"; `survey-rules.md` §3)

| Case | Result | What happens |
|---|---|---|
| Undo after a clear, a wild clear or a bust (UNDO-1, 1w, 2, 3b) | as expected | Refused with `INVALID_STATE`; game unchanged |
| Game Undo in bust mode (UNDO-5) | as expected | Refused: "this game has no undo" |
| **Two Undo presses in a row (UNDO-3)** | **unexpected** | The 2nd press is **allowed** and rewinds a second placement. Only the 3rd press is refused. |
| **Next card after two presses (UNDO-3k)** | **bug** | The app still reports the old next card (9). The real next card is now the undone 8. When the 5 is re-entered, the engine is told "next = 9", so its advice is based on the **wrong next card**. |

- **Why the second press is allowed.** After one Undo, the Undo button checks the latest remaining action. If that
  action is also a plain placement, it allows another Undo. Nothing records that an Undo was just used.
- **Unverified.** Whether the real game allows a second press is open. The transcribed rule ("unlimited but only the
  latest action") is ambiguous.
- **The stale next card is a bug either way.**
- **The prototype API differs.** The audit's prototype API refuses a second Undo in a row. (src: `server/README.md`,
  "Differences")

**Open risk: no time limit on the live recovery planner.** [V code; size of risk not measured] When the app
computes a recovery, it runs the live search configuration with no node limit and no deadline (`nodeBudget` Infinity;
`rootValuesForSimulation` passes `Infinity` deadlines). That includes an uncapped exact endgame solve when 12 or fewer
cards remain. This runs on the input path at each forced bust.

- (src: `survey-tooling.md` §0.6; confirmed by reading `src/hooks/gameStore.ts` `recoveryPlanner` →
  `src/engine/strategyEngineV2Live.ts` `planUndoRecoveryLive` → `src/engine/blitzPlanning.ts` `planUndoRecovery` →
  `src/engine/strategyEngineV2.ts` `rootValuesForSimulation`)
- `server/README.md` calls this path "clock-bounded". That description should be reconciled with the code.

---

### 7. Caveats and what the owner must confirm

1. **Mode mapping.** Confirm that "52 Card Undo" is 21 Blitz: 14 tens and 2 wild black Jacks, 0 Holds, one-step
   Undo, 180 s clock. (src: `survey-rules.md` §8 lists 10 questions)
2. **Undo boundaries.** Confirm when Undo is allowed: after a clear, a bust or the last card? Can it be pressed twice
   in a row? Does the clock keep running? Is looking at the next card before undoing (a "peek") really allowed? These
   answers decide whether UNDO-3 is a bug or a missing rule.
3. **Provisional rules.** All Blitz numbers depend on PROVISIONAL rule fields. Examples: Perfect does not require
   zero busts; a bust empties the column; the early-end time scaling. One further field is INFERRED: a wild on an
   empty column clears. The transcribed rules, including the Undo and peek rule, come from a source page the repo
   never fetched. No real Blitz game has been recorded in the repository. The independent scorer checks the code
   against the *written* rules, not against the real game. (src: `survey-rules.md` §4, §7, §9;
   `src/config/blitzRules.ts` `BLITZ_RULE_EVIDENCE`)
4. **Simulated, not live.** These are simulator results. The live app's endgame pre-solve and recovery planner differ
   from the simulator (§1, §6).
5. **Recovery acceptance.** The benchmark assumes the player accepts every recovery the app offers.
6. **Timed scores.** These are conditional on 2.0 s per card. Measure real per-card times before using any timed
   number in marketing.
7. **Unbounded live recovery planner (to fix).** The live app's Undo-recovery planner has no time or node limit. Its
   cost per forced bust was not measured. Bound it before serving this engine from a backend. (src:
   `survey-tooling.md` §0.6; §6 above)
