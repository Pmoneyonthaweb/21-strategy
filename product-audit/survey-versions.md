**Engine versions and artifacts: Last Gen / Latest / Experimental (read-only audit, HEAD a15df05)**

Labels used below: **[V]** = verified from git, file contents or hashes I computed. **[D]** = taken from repo docs or commit messages, not re-checked by running anything. **[I]** = my inference. Nothing was run except reads, hashes and git commands. The names "52 Card Bust" and "52 Card Undo" appear nowhere on HEAD or on any local branch [V].

---

## 1. Production history

### Every production engine id

| id | config at the time | shipped (commit, date) | line | replaced by |
|---|---|---|---|---|
| optimal-1, optimal-2 | Never an id in `src/config/optimalEngine.ts`. They exist only as a README note at 152232e:README.md:972 ("tagged `optimal-1`") and a legacy label `['optimal-2','Optimal (safety-first build)']` (HEAD:src/hooks/realResults.ts:132) [V]. They are inside squashed PR #1 work and cannot be rebuilt from history [I]. | – | – | – |
| optimal-3 | `p4safe`: root-only no-avoidable-bust rule, tieEpsilon 1, 10-card endgame | 152232e (2026-09-21 18:14 −0400), file created; merged by PR #1 9f52ce2 | main | b6b8bbc |
| optimal-4 | `p4`: no bust filter, 10-card endgame | b6b8bbc (2026-09-21 20:08 −0400) | main | 5bf114c |
| optimal-5 (side branch) | p4safe again (`NO_AVOIDABLE_BUST`) | 85fc843 (2026-09-21 21:55 −0400) on `optimal-5-restore-no-avoidable-bust` | **never merged** (not an ancestor of main or HEAD). The id collides with main's optimal-5 [V]. | – |
| optimal-5 | `SAFE_STREAK` (rule at every ply), 10-card endgame | 5bf114c (2026-09-25 23:08 −0400) | main | b2ab45c |
| optimal-6 (1st period) | `SAFE_STREAK`, 12-card endgame, endgame solver uses the full move list | b2ab45c (2026-09-26 01:27 −0400) | main | d4295d0 |
| optimal-7 | `OPEN_STREAK` (no safety rule), 12-card endgame | d4295d0 (2026-09-26 16:12 UTC) | main, and the base of the branch line | main: ea2f27f; branch: 33c3913 |
| optimal-6 (2nd period) | same sim config as the 1st period | ea2f27f (2026-09-27 01:27 −0400) | main only | 991da58 |
| optimal-8 | `SAFE_EVERYWHERE` + safe-only endgame solver + target {9000, 1500} | branch 33c3913 (2026-09-28 06:16 UTC); main 991da58, PR #5 (2026-09-28 10:51 −0400) | both | current |

Details of the optimal-6 second period:
- The live app changed during this period but the id did not. From 8917cd7 / e3b0734 (2026-09-27 03:18 −0400, phase 13), the background worker also pre-solves the 12-card exact endgame (`OPTIMAL_WORKER_SEARCH`). It is absent at b2ab45c, d4295d0 and ea2f27f, and present at 6c036de [V].
- Phase 14/15 research settings were added on main in this period, all switched off.

Details of the branch line [V]:
- It forked from f6a4398 (optimal-7).
- From c0245f4 (03:49 UTC) to ba0d9c9, the production configs already used `SAFE_EVERYWHERE` with no target, but the id still said `optimal-7`. This is a mislabelled interim state lasting about 2.5 hours on the branch only.
- 33c3913 bumped the id to optimal-8. 811917a then merged main into the branch.

### What was production immediately before optimal-8 [V]
- **On main:** 991da58 has parents 6c036de (first parent) and 811917a. 6c036de has `id: 'optimal-6'` (optimalEngine.ts:94 at that commit). Its config is `OPTIMAL_SIM_SEARCH = {DEFAULT_SIM_SEARCH, SAFE_STREAK, endgame 12}` with no `endgameSafeOnly` and no target. Its base and safety configs are textually identical to HEAD's.
- **On the branch:** optimal-7 (d4295d0 → f6a4398 → ba0d9c9), with the mislabelled interim state described above.

### Recommendation: Last Gen = optimal-6 as of 6c036de
1. It is the first parent of the "Ship optimal-8" merge, so it is what main shipped right before optimal-8.
2. It keeps the same product promise as Latest: it never busts on purpose at the root or in the tree. optimal-7 averages about 0.19–0.22 avoidable busts per game (221 in 1,000 games in the phase-14 final; sim-results/safe-streak-phase14/REPORT.md:17), which breaks that promise.
3. optimal-7 was production on main for only about 13 hours.
4. Selling optimal-7 as "Last Gen" would be awkward: its mean is level with or higher than Latest's (frozen optimal-7 vs optimal-8: −12.3 [−55.9, +31.2]; Latest's gains are 9,000+ +3.1 pp and Perfect +4.5 pp).

**Caveat on how different the tiers really are [V from code]:** Latest minus Last Gen comes down to two endgame settings:
- `endgameSafeOnly` (true vs false), and
- `endgameTarget` {9000, 1500} (present vs absent).

`safetyTieBreak` defaults to `safetyFilter`, so it is effectively the same in both (strategyEngineV2.ts:88-91). The exact solver is only consulted when 12 or fewer cards remain (strategyEngineV2.ts:720, 1275-1277). So the two engines make identical decisions with 13 or more cards left [I, from code].

There is no committed head-to-head of optimal-8 vs optimal-6. An **untracked, uncommitted** local study (sim-results/winrate-study/REPORT.md:26, run on "33c3913+dirty", VALIDATION 610,000–611,999) reports optimal-8 − optimal6 = +9 (−3 … +22). Of 2,000 decks, 203 were wins, 1,632 ties and 165 losses. Treat these numbers as unverified.

---

## 2. Configurations, models and frozen-config tests

**Common search settings for all Triumph tiers** = `DEFAULT_SIM_SEARCH` = `p4` (strategyEngineV2.ts:284-353) [V]:
- depthSchedule [[10,99],[16,5],[24,4],[52,3]], endgameExactMaxCards 10, innerHolds FORCED_ONLY
- ttSizeLog2 17, rootPruneKeep 4, rootPruneMargin 300
- nodeBudget 8000, scoringExtensions 2, innerHoldsMaxPly 1, tacticalBudgetFactor 1.75
- relativeValues, pruneDominatedStays, confidence {300, 100, 2}
- sim endgame {maxCards 12 for all optimal-6..8, maxExpanded 40,000, ponderExpanded 2,000,000}

**Live settings:**
- `OPTIMAL_LIVE_SEARCH` (strategyEngineV2.ts:514-519): time budget instead of nodes, 28 ms (optimalEngine.ts:106), 49 ms in tactical positions, endgame 12 limited by the time budget.
- Worker `OPTIMAL_WORKER_SEARCH` (:509-512): pre-search plus endgame 12 with 2,500,000 states (:498).

**Per-tier differences:**
- **Latest (optimal-8):** engines.ts name `optimal` (:475-476), equal to `safectl@tbonus=1500` (ponder.test.ts:301). Adds `SAFE_EVERYWHERE` {safetyFilter, innerSafeMoves, safetyTieBreak true, tieEpsilon 25} (:456-464), `endgameTarget` {9000, 1500} (:474, 480). `endgameSafeOnly` defaults to `innerSafeMoves`, i.e. true (:720).
- **Last Gen (optimal-6):** HEAD name `optimal6` (engines.ts:477-482) = p4 + `SAFE_STREAK` {safetyFilter, innerSafeMoves true, tieEpsilon 25} (:409-413), `endgameSafeOnly: false`, no target. At 6c036de the name is `optimal` (also `optimal6`) (6c036de:scripts/engines.ts:459-466).
- **optimal-7:** `optimal7` / `p4open` = `FROZEN_OPTIMAL7_SIM_SEARCH` = p4 + `OPEN_STREAK` (all safety off, tieEpsilon 25) + endgame 12 (strategyEngineV2.ts:442-447, 533; engines.ts:483-485, 503-506).
- **Older engines on HEAD:** optimal-4 = `p4`, optimal-3 = `p4safe`. optimal-5 has no named engine; it would be `optimal6@eg=10` [I, untested].
- **Experimental:** `optimal@m=maze-lin-v1c` (B), `optimal@m=maze-lin-v2a` (C). Same configuration as Latest; only the leaf model changes (engines.ts:246-248).

**Value models (sha256 computed) [V]:**
- `src/strategies/generated/streak-full-v2.ts` `59ddfa02d401aea46806f486c577179a0ed883e4267a7a8dca144b9be4ffca1d` (git blob faff2df).
  - Byte-identical at every production commit from 152232e to HEAD, so optimal-3 through optimal-8 all use the same model.
  - 103 features × 6 phases. Trained 2026-09-20 (commit 6a26200) under streak table [0, 250, 500] (fourth clear +500, the old rules).
  - It has **no `rulesVersion` tag**, so the rules check in the search constructor skips it (strategyEngineV2.ts:705-706).
  - Weights sha256 `6cad7fd1…c88` per maze/docs/BASELINE.md:11 [D].
- `maze-lin-v1c.ts` `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`; model.json `b2c29f43…31c1`; weights `e7154130…206d` (MANIFEST); rules r130489e2; 103 features.
- `maze-lin-v2a.ts` `2432ca10c2a355ab4685362dfb109d6821193202ffba33f8b7142b61daa66daa`; model.json `06fc84e9…e1e9`; weights `85b9822c…541`; rules r130489e2; 103 features.
- `blitz-lin-v1.ts` `b5c046155bc81db9d8e93c33398336cb397bef0a5267c39c89e7b66e5cdb3bea`; rules r56d027b6; 113 features.

**Engine code hashes:**
- HEAD: strategyEngineV2.ts `bebc582d…6a32`, endgameSolver.ts `51fb573e…c717`, features.ts `fce27017…8200`. These match maze/docs/IDENTITIES.md [V].
- 6c036de: `c2e619e4…687c`, `ecb8308d…5afb`, `01315a62…860d`.

**Lookup tables:** none in any tier. The maze E9 ablation found 0 hits and none is used (maze/README.md:42, EXPERIMENTS.md:76-81). Only runtime tables exist: the column table, a 2¹⁷ transposition table and the endgame memo [V].

**Rules:** all Triumph tiers use `GAME_RULES` r130489e2 (pinned in blitzRules.test.ts:75). The `GAME_RULES` literal and the `rulesVersion()` function are textually identical at every production commit back to 152232e [V], so the same hash is inferred for all of them [I].

**Are the frozen configs claimed and tested to reproduce history?**
- **Claims [V]:** engines.ts:477-485 ("the engine shipped… optimal-6", "optimal-7 exactly as shipped"); strategyEngineV2.ts:528-533; maze/docs/BASELINE.md:8 (HEAD Triumph engine bit-for-bit equal to 991da58).
- **Tests [V]:**
  - ponder.test.ts:294-310: compares config fields against **HEAD constants** (structure only).
  - coachEngine.test.ts:198-226: `optimal7`, `p4open` and `optimal6` reproduce the saved tournament scores (sim-results/tournament/final-1000.json, run at da4b85f, first-period optimal-6) on **3 decks only** (470000–470002).
  - setupStats.test.ts: p4open on 3 decks.
  - rolloutTieBreak.test.ts:60-64, 97-101, 194-205: the optimal-6 config reproduces golden root values and moves taken from **5663f0e** (main, second period) on 30 positions.
  - Commit messages of f34b65c and 624600c (parent 991da58) [D]: `optimal, optimal7, optimal6 × 40 decks` before/after IDENTICAL. HANDOFF.md:62-63 and :115-116 give the command.
- **Gaps [I]:**
  - No full-game check of HEAD `optimal6` against **6c036de's code**.
  - No saved-score test pins HEAD `optimal` to 991da58 after 0fedf33, which changed strategyEngineV2.ts and endgameSolver.ts (only unit tests: blitzKnownNext.test.ts:3).
  - Results depend on how decks are split across threads (pairedBenchmark.ts:143; contiguous chunks at simulate.ts:56). An exact reproduction needs identical `--threads`, `--start` and `--games`.

---

## 3. Experimental (maze)

**Identities** (maze/docs/IDENTITIES.md:9-13; maze/HANDOFF.md:9-14) [V]:
- **A** = `optimal` (optimal-8). Baseline frozen at 98228fa.
- **B** = `optimal@m=maze-lin-v1c`, frozen at c7e2195. This is what the app ships behind the toggle "Maze knowledge engine (experimental)" (MenuSheet.tsx:120-126). Preset `triumph-maze` (presets.ts:86-104), engineId `optimal-8-maze:maze-lin-v1c`, label "Optimal · maze knowledge (experimental)" (mazeEngine.ts:14, 39). It uses `OPTIMAL_LIVE_SEARCH` / `OPTIMAL_WORKER_SEARCH` unchanged.
- **C** = `optimal@m=maze-lin-v2a`, frozen at 1f38ea7. Benchmark only, not in the app.

**Results for B** (maze/docs/REPORT.md):

| comparison | deck set | result | verdict |
|---|---|---|---|
| B − A | dev, 800 decks | +74 | selection-biased |
| B − A | final-1000 (seed 8,000,001) | +49.8 [−23.9, +118.7] | inconclusive (:54-61) |
| B − A | **final2-5000** (seed 8,100,001) | **+58.8 [+28.1, +91.0]** | all predeclared criteria pass (:128-138). Independently re-simulated with Python bootstrap [+26.5, +90.0] (VERIFICATION.md:33-35). |
| B − A | final3-1000 | +13.2 [−58.3, +85.0] | inconclusive |

- Live latency for B: p95 49.2 / 47.6 ms vs 48.9 / 47.2 ms; max 50 ms; model 9.2 kB (REPORT.md:62).
- Making B the default is left to the owner. Note that mazeEngine.ts:41 still says "only the default if it beats Optimal-8 on the reserved 1,000-deck test", which is out of date [V].

**Results for C:**
- dev-800: +71 [+7, +137] vs B.
- Consumed final2: +10.8 [−16.7, +37.7].
- final3-1000: C − B +9.8 [−48.0, +68.6]; C − A +22.9 [−55.0, +101.8]. All inconclusive (REPORT.md:197-213).
- The predeclared expectation for final4 is an inconclusive result (about 10 % power) (:187-190).

**Still running:** `maze/scripts/runV2Final.sh` → final4-5000 (seed 8,300,001, set hash 616f21a4…2e9c), engines `optimal`, `optimal@m=maze-lin-v1c`, `optimal@m=maze-lin-v2a`, 4 threads.
- **8 of 20 shards are committed** (decks 0–1,999; shard-00000 … 01750), the last being a15df05 at 2026-10-06 12:27 UTC [V].
- No local process or log was found. The local `origin/…nph8by` ref equals HEAD; I did not fetch, so a newer remote state cannot be ruled out.
- Interim final4 numbers were deliberately not computed (predeclared fixed-size test).

---

## 4. 21 Blitz

- **Only one Blitz engine has ever existed** [V]: `BLITZ_ENGINE` id `blitz-optimal-8-v1` (blitzEngine.ts:91-97).
  - `BLITZ_SIM/LIVE/WORKER_SEARCH` = the Optimal-8 configs with `endgameTarget: undefined` (:20-24).
  - Rules: `BLITZ_RULES` r56d027b6, deck [4×9, 14, 2 wild], maxHolds 0 (blitzRules.ts:39, 51).
  - Evaluator: streak-full-v2 as a labelled fallback (:46-52). It is accepted only because it carries no rules tag.
  - Config unchanged since a32412d. First appeared at 0fedf33 / a32412d (2026-10-04).
- **Experimental / not promoted:**
  - `blitz-lin-v1`: −110 ± 152 vs the fallback on 400 dev decks (blitzEngine.ts:39-45).
  - The selective-peek planner `decidePeek`: final run +117 (+8 … +227) vs base, conditional on an ASSUMED time model (HANDOFF.md:94-106). It is **not live**: only `planUndoRecoveryLive` is wired (gameStore.ts:593). The UI does not suggest peeks.
  - Benchmarking is only through scripts/blitzBenchmark.ts: arms base / none / always / selective, `--model`, VALIDATION `--start`. No `--decks` file and no search override. There is no engines.ts name for Blitz.
- **The historical Last Gen cannot run Blitz** [V]: at 6c036de, `RANKS` has 10 entries (6c036de:src/types/game.ts:6; HEAD :11 adds `W`), there are zero "wild" mentions in src, and there is no `blitz` rules extension, Blitz terminal awards, known-next or undo planning. A "Last Gen" engine for Blitz would have to be new code on HEAD (for example optimal6-style settings under `BLITZ_RULES`). It has never shipped or been measured [I].
- **The maze engine cannot run Blitz** [V]:
  - maze models are tagged r130489e2, so `SearchV2` throws under Blitz rules (strategyEngineV2.ts:705-706);
  - `mazeEvaluator` falls back when the rules differ (mazeEngine.ts:28-32);
  - the toggle is only shown when `preset.game === 'triumph'` (MenuSheet.tsx:120).
- **Mode mapping [I, owner must confirm]:** "52 Card Undo" ≈ 21 Blitz (in-game Undo exists only there, presets.ts:121). "52 Card Bust" ≈ Triumph 21 (presets.ts:82).

---

## 5. Recovering Last Gen

- **Check out 6c036de099339e83b6a4f1c2c678330caf132ad1** (detached; tree 0ee24d32). Run engine `optimal` (or `optimal6`). For sim-only work, ea2f27f is the same engine but lacks the phase-13 live worker endgame.
- **`--decks <file>` is supported** at 6c036de (scripts/pairedBenchmark.ts:25-28).
  - Format `{name, setHash, decks:[{ranks:number[]}]}` with "rank indices 0–9, 52 per deck" (6c036de:src/engine/simulator.ts:89-92). Game g plays `decks[startIndex+g]`. Only presence and length 52 are checked, not rank range (:983-986).
  - HEAD's maze deck files use this format with ranks 0..9 (checked on dev-400). Pass an absolute path, since `maze/` does not exist at 6c036de.
  - Not available at 6c036de: `--replays` (added in phase 14). The `--out` JSON and `RECORD_FIELDS` are identical to HEAD; the only script difference is `--replays`.
  - The policy RNG is seeded from `--set` (default validation), so keep it the same in both runs.
- **Dependencies:** `package-lock.json` blob 29e5dd7 is identical at d4295d0, 6c036de, 991da58 and HEAD. `tsconfig.json` is identical. `package.json` differs only by two `maze:*` npm scripts, so **node_modules can be shared** [V].
  - Caution: 6c036de's .gitignore has only `node_modules/`, which does not ignore a symlink named `node_modules`. f34b65c accidentally committed one this way. Do not commit in that worktree.
  - `gitCommit()` uses `--untracked-files=no`, so the symlink will not stamp results "+dirty".
  - Local Node is v26.9.0; the maze runs used Node 22. Whether results are bit-identical across machines is unverified [I].

---

## Draft manifest table

| tier | engine id | script name | source revision | model + sha256 | key settings | modes supported / unsupported | evidence |
|---|---|---|---|---|---|---|---|
| **Latest** | `optimal-8` | `optimal` (= `safectl@tbonus=1500`) | HEAD a15df05 (engine = main 991da58 per 40-deck checks [D]) | streak-full-v2 `59ddfa02…ca1d` | p4 + SAFE_EVERYWHERE + safe-only endgame 12 + target {9000, 1500}; sim 8k nodes / 40k / 2M; live 28 (49) ms; worker 2.5M | Triumph ✔. Blitz only via the separate engine below | optimalEngine.ts:93-125; phase 14: 1,000 decks VALIDATION 490k, mean 8,835, 9k+ 52.0 %, Perfect 78.1 %, 0 avoidable busts; vs safectl 9k+ +2.2 pp [+1.1, +3.4], mean −1.3 [−13.3, +11.0] |
| **Last Gen (rec.)** | `optimal-6` | HEAD `optimal6`; at 6c036de `optimal` | 6c036de (first parent of 991da58) | same file `59ddfa02…ca1d` | p4 + SAFE_STREAK, full-move endgame solver (12), no target; live adds the worker endgame (from e3b0734) | Triumph ✔; Blitz ✘ (10-rank code); no live preset at HEAD (Coach legacy id only, challengers.ts:64-66, 84) | Sim block: VALIDATION 450k mean 8,737; tournament 470k mean 8,765; reproduction tests on 3 decks / 30 positions only; untracked +9 (−3 … +22) vs Latest |
| Last Gen (alt., not rec.) | `optimal-7` | `optimal7` / `p4open` | d4295d0 (to f6a4398) | same | p4 + OPEN_STREAK, endgame 12 | Triumph ✔ but busts on purpose; Blitz ✘ | VALIDATION 470k 8,814; phase 14 vs Latest +12.3 mean, 221 avoidable busts per 1,000 games |
| **Experimental (in app)** | `optimal-8-maze:maze-lin-v1c` | `optimal@m=maze-lin-v1c` | HEAD (frozen c7e2195) | maze-lin-v1c.ts `9c3cfc93…a50a` / json `b2c29f43…31c1` | Latest's search unchanged, leaf model swapped | Triumph ✔; Blitz ✘ (rules guard) | B − A +58.8 [+28.1, +91.0] on final2-5000, verified; final3 +13.2 [−58, +85] |
| Experimental (candidate) | – (not in app) | `optimal@m=maze-lin-v2a` | 1f38ea7 | maze-lin-v2a.ts `2432ca10…6daa` / json `06fc84e9…e1e9` | same | Triumph only | C − B +9.8 [−48, +69] (final3); final4 at 8/20 shards |
| Blitz Latest (only) | `blitz-optimal-8-v1` | blitzBenchmark arms `base` / `none` | HEAD (since a32412d) | streak-full-v2 fallback `59ddfa02…ca1d` | Optimal-8 configs without target; maxHolds 0; known-next; live undo recovery | Blitz ✔ (r56d027b6) | final 1,000 decks (VALIDATION 610k, Blitz deck): base 9,237 ± 93; assumed time model, provisional rules |
| Blitz Experimental / Last Gen | none validated | `--model blitz-lin-v1`; arm `selective` | – | blitz-lin-v1 `b5c04615…3bea` | – | – | −110 ± 152 (not promoted); selective-peek planner not live; **no Blitz Last Gen exists** |

**Deck ranges already used (avoid for new claims):**
- Triumph VALIDATION 300k–319,999, 430k, 450k, 460k–460,299, 470k, 480k–480,399, 490k–490,999, 510k–510,399 and 520k–520,999. Also 600k–600,069 and 610k–619,999, used by the untracked win-rate study.
- Blitz VALIDATION 600k–600,399 and 610k–610,999.
- maze seeds 7,000,001 / 7,100,001 / 8,000,001 / 8,100,001 / 8,200,001 (consumed) and **8,300,001 (final4, reserved and in use)**.

This list covers what I read; it is not an exhaustive ledger.