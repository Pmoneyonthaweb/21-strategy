# Engine audit – final report

**52 Card Bust and 52 Card Undo · three engine tiers (Last Gen, Latest, Experimental)**

Date: **2026-10-07**. Repository: `21-strategy`, branch `claude/affectionate-lovelace-nph8by`, engines frozen at
`a15df05` (Last Gen at `6c036de`). Results are **benchmark revision 2** (§5.2). This is the main document. The
detailed, fact-checked sections are linked in §8. This version includes the checks and file corrections completed
after the first draft ([F] F14–F16): the statistics did not change.

---

## 1. Scope, engines and machine

### 1.1 What was done

- Located the three engines and wrote a version manifest ([M]). Last Gen was recovered in a separate, detached
  worktree of `6c036de` that the audit never modified (`COMMANDS.md` §0).
- Documented the rules of both modes and checked every saved replay with an independent Python rules scorer ([R3]).
  The 3,000 final and 75 smoke Bust replays were also re-played through the app's own rules engine (`applyCard`), as
  predeclared ([F] F15; §5.1).
- Ran a smoke test: 25 decks each for Last Gen, Latest, Experimental, Last Gen's HEAD copy and both Undo arms =
  **150 smoke games, 0 exceptions, 0 timeouts, 0 invalid actions** (`results/smoke/analysis/BENCHMARK_SUMMARY.json`
  `gameCounts`, `failures` = []). Their 125 saved replays all passed the independent scorer (75 bust OK; Undo arm
  `base` 25 OK; arm `none` 23 OK + 2 by reconstruction; [R3] §2c). The 75 bust smoke replays also passed the app's
  rules engine with 0 mismatches (`reference/appReplay-smoke.json`). The historical Last Gen smoke run saves no
  replays.
- Then ran the final benchmark: **1,000 fresh decks per supported engine and mode**. Two of the six engine/mode
  combinations are unsupported, so that is 3 bust engines + 1 undo engine = **4,000 evaluation games**, plus 1,000
  parity games for Last Gen and 1,000 supplementary Undo games: **6,000 recorded games** in total ([S] `gameCounts`).
- Ran a hidden-information test, investigated 60 regression cases and 29 curated stress positions ([R3], [R4]).
- Measured server cost per engine, the combined memory footprint, and concurrency with a local API prototype
  (10 load-test runs, 33 user levels; 271 completed and 96 abandoned simulated sessions) ([R5], [R6] §4).
- Inspected a fresh browser build for exposed engine code and estimated hosting cost from official prices read on
  2026-10-07 ([R6], [H]).

### 1.2 What was not done

- **No membership site, login or entitlement system was built.** The audit's API prototype has no authentication and
  listens on 127.0.0.1 only ([R6] §3).
- **Nothing was deployed, ordered or purchased.** Prices are quotes read from provider pages ([H]).
- **No third-party game platform was contacted.** Their live terms were not checked ([R6] §6).
- **No model was trained or retrained.** No engine, rules, model or app file was changed ([F] header).
- Nothing ran on a cloud host, on Linux or on x86. No real human playing speed was measured.

### 1.3 Engines and modes

| Tier | Engine ID | Script name | Bust | Undo |
|---|---|---|---|---|
| Last Gen | `optimal-6@6c036de` | `optimal` in the 6c036de worktree | supported | **unsupported** |
| Latest | `optimal-8@a15df05` | `optimal` | supported | – |
| Latest (Undo mode) | `blitz-optimal-8-v1@a15df05` | `blitz` | – | supported (**the only engine**) |
| Experimental | `optimal-8-maze-v1c@a15df05` | `optimal@m=maze-lin-v1c` | supported | **unsupported** |

- **Modes.** `bust` = "52 Card Bust" = the repository's Triumph 21, rules `r130489e2`. `undo` = "52 Card Undo" = the
  repository's 21 Blitz, rules `r56d027b6`. The product names do not appear in the repository, so **this mapping is
  INFERRED and the owner must confirm it** ([M] `modes.*.mappingStatus`).
- **"Last Gen (HEAD copy)"** = `optimal6`, HEAD's frozen copy of Last Gen. Revision 6c036de cannot save replays, so
  this copy supplied Last Gen's replays, its hidden-information and stress tests, its server profile and the
  combined footprint, and it is the prototype's Last Gen engine. It matches
  the historical build's results on 999 of 1,000 decks ([F] F7).
- **Revision strings in the result files.** The engines are frozen at `a15df05`, but [CSV] `revision` and [S]
  `modes.*.engines.*.revision` record `5376bd5+dirty` for all 5,000 final rows run at HEAD, and the smoke results
  record `85c682a+dirty` ([R3] §2f). HEAD moved during the runs (`maze/` files only). All 24 files in
  `source-hashes.json` (20 engine, rules and model files, 3 runner scripts and the lockfile) are byte-identical to
  `a15df05` ([M] `frozenAt.finalRuns`; [R1] §6). "+dirty" means
  the pre-existing, uncommitted UI edits listed in `ENVIRONMENT.txt`, none on the engine path. `optimal6@HEAD` (the
  [CSV] `engine_id` and [S] `lastgen-headcopy.engineId`) means HEAD's frozen copy of optimal-6, run at
  `5376bd5+dirty`. "HEAD" is not a hash; read it as "the `a15df05` engine files".

**How the tiers were chosen (audit recommendation; the owner must confirm).** The repository does not name the three
tiers, so this mapping is the audit's choice, not a repository fact.

- **Last Gen = `optimal-6@6c036de`.** `6c036de` is the first parent of the main-line merge `991da58` "Ship optimal-8"
  (PR #5): the engine main shipped immediately before Latest ([M] `engines[0].why`; survey-versions.md §1).
- **The alternative, optimal-7 (`d4295d0`), was not benchmarked.** It was production on main for about 13 hours
  (`d4295d0` → `ea2f27f`) and is the immediate predecessor on the branch line. The repository's own data (not re-run
  here) says it busts on purpose: about 0.19–0.22 avoidable busts per game, 221 in 1,000 games. Its frozen
  comparison gives optimal-8 − optimal-7 = −12.3 [−55.9, +31.2] (repository data, not re-run), i.e. optimal-7's mean
  is level with or slightly above Latest's (survey-versions.md §1; `sim-results/safe-streak-phase14/REPORT.md` line 22,
  "Finalist − frozen baseline"; repository evidence, not audited).
- **Experimental = `maze-lin-v1c`**, the model behind the app's Experimental toggle. The newer research model
  `maze-lin-v2a` is not in the app and failed its own predeclared criterion: C − B = +24.0 [−1.8, +50.2]
  ([M] `notIncluded[1]`). A newer name does not mean a stronger engine.
- The owner confirms this in §3.8 item 9.

### 1.4 Machine

One laptop for everything: Apple M1, 8 cores (4 performance + 4 efficiency), 8 GB, macOS 27.0.1 (build 26A434),
arm64, Node v26.9.0, npm 11.19.1, tsx v4.23.13, vitest 5.0.1 (`ENVIRONMENT.txt`, `server/results/machine.txt`).

- **Lockfile:** the repository-root `package-lock.json`, tracked in git, sha256
  `d1198ea57f11921020ee47e3b3184f95c046ff8845f0f093948731af7424aa7c` (re-checked with `shasum`; identical at
  6c036de per [M] `environment`). `scripts/package.sh` copies it to `product-audit/package-lock.json.copy`, so the
  package contains it (§7.1). The 6c036de worktree used HEAD's `node_modules` through a symlink (`COMMANDS.md` §0).
- **Python:** **Python 3.9.6**, standard library only, for the independent scorer (`reference/*.py`),
  `scripts/analyze.py` and `scripts/md2html.py` (`ENVIRONMENT.txt` `python3`, a line added after the report draft,
  so the file's `captured` time of 16:02 UTC does not date it; the unit-test log `reference/unittest.log`, written at
  21:23 EDT, records the same version).

- The benchmark ran 7 games at once (7 worker threads). The server profiles ran one thread each.
- The load generator, the solo reference replays and the API server all ran on this laptop. With `--workers 7` the
  8 cores were oversubscribed ([R5] §1.4).
- **How fast a cloud vCPU is compared with one M1 core was not measured.** Every server time in this report is an M1
  time.

**Source key** (paths under `product-audit/`): [S] `BENCHMARK_SUMMARY.json`; [CSV] `BENCHMARK_RESULTS.csv`;
[M] `ENGINE_MANIFEST.json`; [BM] `BENCHMARK_METHOD.md`; [F] `FIXES.md`; [H] `HOSTING_ESTIMATE.md`;
[PA] `PRIVACY_AND_API.md` (superseded wherever [R6] §7 corrects it); [R1]–[R6] = `report/01…06`; [P-Latest],
[P-Exp], [P-LastGen], [P-Undo] = `server/results/profile-{bust-latest,bust-experimental,bust-lastgen,undo-latest}.json`;
[LT] = `server/results/lt-*.json`.
"Auditor arithmetic" marks a number computed from the cited files; it is not a predeclared result.

---

## 2. Executive summary

1. **No engine failed.** All 6,000 recorded games finished with 0 crashes, 0 invalid moves and 0 timeouts. The
   independent scorer reproduced the score of all 5,000 saved replays (38 by reconstruction; 2 have a wrong points
   breakdown from a simulator bug). The app's own rules engine re-played all 3,000 saved Bust replays with 0 score
   mismatches and 0 illegal moves (Undo cannot be re-played that way). Two classifications were made after the run
   and are disclosed. They change the headline scores of 50 games, so the reported results are labelled **benchmark
   revision 2** (§5.2).
2. **52 Card Undo has one engine.** Last Gen and Experimental cannot play it. The Latest and Experimental tiers get
   the same Undo engine (`blitz-optimal-8-v1@a15df05`). No Last Gen Undo engine exists, and the audit prototype gives
   Last Gen customers no Undo mode at all ([R6] §3, §6 item 2). Whether Last Gen customers get no Undo access or the
   only Undo engine is an owner decision (§3.8 item 9a).
3. **Latest vs Last Gen (Bust): same average, more 9,000+ games.** Mean +15.1 points, 95 % interval [−3.75, +33.7].
   Latest reaches 9,000 or more on 50.4 % of decks vs 47.1 % (a secondary test, p ≈ 5.6 × 10⁻⁶). It also uses about
   one-third less CPU per game than Last Gen's HEAD copy.
4. **Experimental vs Latest (Bust): no measurable difference on 1,000 fresh decks.** Mean −7.65 [−78.4, +60.15].
   Single games swing far more: the per-deck difference has an SD of 1,111.78 points vs 298.92 for Latest − Last Gen.
   The repository's earlier +53 to +59 points was **not replicated**; this test was too small to confirm or rule it out.
5. **Default engine: Latest** for 52 Card Bust and the Undo engine for 52 Card Undo. **Do not promote Experimental.**
   The audit changed no default; the owner decides.
6. **Paid Experimental access is not justified by a benefit demonstrated in this audit.** If sold now, sell it as an
   unproven preview, not as a stronger engine.
7. **Nothing can be sold as tiers yet.** A fresh build of the current source contains every engine and both models'
   complete 618-weight arrays. Whether and where a build is deployed was not checked (no deploy configuration was
   found; the older local `dist/`, built from `33c3913`, holds Latest's model but no Experimental model). There is no
   backend and no login. Tiers cannot be enforced until the engines move to a server. Copies already downloaded stay
   in the browser's service-worker cache and keep running offline [inference], so moving the engines later cannot
   withdraw them ([R6] §1).
8. **Hosting: one small always-on VPS.** 2 vCPU for the two smaller usage scenarios (Hetzner CX23 **$8.39/month** if
   orderable; otherwise Vultr **$18.00** or DigitalOcean **$21.60**), 4 vCPU for the largest (Hetzner CX33
   **$12.59**). Both Hetzner plans were marked "not available" on 2026-10-07. No cloud host was tested; without
   Hetzner, the price data has no tested and orderable fixed-price 4-vCPU option. Railway's usage-billed containers
   would run the same design for about $5.00–$8.57 per month, but their backups were not checked and abuse raises
   the bill (a candidate, §3.6). Membership and auth costs are excluded.
9. **The capacity limit is collisions, not average load.** Monthly compute is tiny (3.5–35 CPU-hours at M1 speed), but
   a bust game has multi-second endgame pre-solves (single decisions up to 4.3–5.4 s on one M1 core just after the
   benchmark, with the 1-minute load average at 5.2 falling to 1.7, so other work was likely running, [R5] §1.4;
   single pre-solves up to 8.8 s in curated stress positions on a loaded machine). With 2 workers, 25 players who
   started together saturated the server although the workers were only 25–29 % busy.
10. **Start with caps:** 10 active games on 2 vCPU, 25 on 4 vCPU, 1 active game and about 30 games per day per
    account, a bounded queue that answers "busy, retry", and no deadline-based Experimental fallback.
11. **Memory is not a constraint** (at most 390 MiB with 2 workers, 587 MiB with 4). **CPU speed on a cloud host was
    not measured**, so a 1.5-hour verification on the chosen host is a precondition for launch.
12. **Bugs found:** the app's game Undo accepts a second press in a row and then tells the engine the wrong next card;
    the Undo simulator under-counts the points breakdown after a recovery; the app's live Undo-recovery planner has no
    time or node limit.
13. **The results rest on the repository's rules.** In Undo mode, 6 of 21 rule items are PROVISIONAL, the clock model
    is ASSUMED, and no real Undo game has ever been recorded. The owner must confirm the rules and the mode mapping.
14. **On a shared server, moves can depend on other users' traffic.** 37 of 203 checked bust sessions got at least
    one different (legal) move than the same game replayed alone. No data leaked between sessions. Cache integrity
    under concurrency was argued from the code, not tested directly (§6).
15. **Legal risk to check:** the repository's own notes say section 8.1(b) of the Triumph platform's terms bans AI
    assistance software. This audit did not check the live terms.

---

## 3. Answers to the eight questions (brief §13)

### 3.1 Is Latest measurably better than Last Gen in each mode?

**52 Card Bust: No on average score. Yes on the share of games reaching 9,000 (a secondary test).**
**52 Card Undo: cannot be compared – Last Gen does not support this mode.**

Evidence (Bust, 1,000 identical fresh decks, [S] `modes.bust.pairs[0]`):

- Mean paired difference **+15.1** points, 95 % paired-bootstrap interval **[−3.75, +33.7]**. The interval includes
  zero, so there is no measurable difference in average score. The test is precise: ±18.7 points.
- Wins / ties / losses for Latest: **115 / 803 / 82** (engine versus engine on identical decks, not a win rate
  against people; §4.3). Latest scored ≥ 1,000 points worse on 17 decks (1.7 %) and
  ≥ 1,000 points better on 10 (1.0 %).
- **Score ≥ 9,000:** 50.4 % vs 47.1 % (+3.3 percentage points). Only Latest reached it on 43 decks, only Last Gen on
  10. Exact McNemar p ≈ 5.6 × 10⁻⁶ ([R1] §2, auditor arithmetic). This test was **not predeclared** ([F] F10). It
  still passes a Bonferroni correction over all 12 bust-mode secondary tests (0.05 / 12 ≈ 0.004).
- Perfect, any-bust and bust-out rates are identical (76.4 %, 23.6 %, 0.8 %). Score ≥ 10,000: 15.1 % vs 15.6 %,
  p = 0.42.
- **Computing cost:** same node and state budgets. Measured CPU per game on one M1 thread (25 smoke games): Latest
  **4.46 s**, Last Gen's HEAD copy **6.71 s** (ratio 0.66, auditor arithmetic; [P-Latest], [P-LastGen]
  `perGame[].cpuMs`). Latest's gain is therefore not bought with more computation ([R1] §4).

Why (likely, not proven): the two engines play identically until 12 cards remain. On all 1,000 decks, Latest's moves
equal the HEAD copy's on 716 decks; on the other 284 the first difference is at card 41–49 (literal move
comparison; may include harmless column swaps; [R4] §2.5). In that
window Latest maximises expected score **plus a 1,500-point internal bonus for finishing at 9,000 or more**, and never
busts when a safe move exists. Last Gen maximises plain expected score ([M] `search.endgameTarget`). The bonus is a
search setting, not a game rule. In the 20 investigated cases, 9 of Latest's 10 moves that were worse in plain
expectation were the moves its own objective prefers ([R4] §2.4).

- **Confidence:** high for "no measurable mean difference" and for the 9,000-rate gain on these decks. Medium for the
  cause: the bonus, the safe-only rule, endgame-solve budgets and code changes between the revisions were not
  separated.
- **Caveats:** whether 9,000 matters commercially (a prize line, a leaderboard tier) is for the owner to say. The
  results describe the deterministic node-budget configuration that a server would use, not the app's current
  in-browser, time-limited search, whose strength was not measured ([R1] §4).

### 3.2 Is Experimental better on average, more variable, or currently worse?

**Better on average: not demonstrated. Worse on average: not demonstrated either. More variable game by game: yes.**
**52 Card Undo: unsupported.**

Evidence (Bust, 1,000 identical fresh decks, [S] `modes.bust.pairs[1]`):

- Mean paired difference Experimental − Latest **−7.65**, 95 % interval **[−78.4, +60.15]**; median 0.
- Wins / ties / losses **370 / 276 / 354**. Experimental scored ≥ 1,000 points below Latest on **121 decks (12.1 %)**
  and ≥ 1,000 above on **137 (13.7 %)**.
- **Variability.** Its own score spread is like Latest's (SD 1,377.63 vs 1,351.36). What differs is the outcome of a
  given deck: the SD of the per-deck difference is **1,111.78** points, about 3.7 times the 298.92 of Latest − Last
  Gen (auditor arithmetic). Experimental's moves differ from Latest's on 911 of 1,000 decks, on 906 of them before
  the last 12 cards (literal move comparison; may include harmless column swaps; [R4] §2.5). Same search, different
  position-scoring model: once the boards differ, luck dominates single games.
- **Style:** busts per game 0.297 vs 0.315; Perfect 78.2 % vs 76.4 % (p = 0.14); bust-outs 11 vs 8 (p = 0.51). None
  is significant.
- **First-decision checks** on the 20 largest swings: 17 within noise, 1 confirmed worse (deck 0678, −727.3
  [−1,001.5, −453.1]) and 2 confirmed better (0326, +532.8; 0223, +305.7), under a fixed Latest-like continuation.
  About 1 false "confirmed" in 20 is expected by chance ([R4] §2.2).
- **Computing cost:** identical search configuration (`searchSha256` `35c6ae6d…`) and CPU per game 4.34 s vs 4.46 s,
  paired difference −114 ms [−724, +496] over 25 smoke games ([R1] §4, auditor arithmetic).
- **This is Experimental alone.** The benchmark path has no fallback to Latest ([M] Experimental `fallback`; [R6]
  §5): 1,000 games, 0 exceptions, 0 timeouts, 0 invalid actions. "Experimental with Latest fallback" was measured only
  as a separate load-test arm, for latency and fallback counts, not for score (§3.7).

**The repository's earlier, larger evidence** (its own pipeline and decks; not re-run by this audit, [R1] §3):

| Deck set | Decks | Experimental − Latest | 95 % interval |
|---|---:|---:|---|
| final2-5000 (repository) | 5,000 | +58.8 | [+28.1, +91.0] |
| final4-5000 (repository) | 5,000 | +53.2 | [+22.0, +85.0] |
| **bust-final-1000 (this audit)** | 1,000 | **−7.65** | **[−78.4, +60.15]** |

- This audit's test resolves about ±69 points. A gain of +50 points (about 0.6 % of the average score) is below that.
  Detecting +50 with 80 % power needs about 3,900 paired decks (auditor arithmetic, [R1] §3).
- The gap to the repository's 5,000-deck results is 1.7 standard errors (p ≈ 0.09): not a significant
  contradiction, but **no independent replication**. A pool of all three gives +50.0 [+28.9, +71.2], with 91 % of the
  weight from the repository's own runs, so **it must not be cited as an audited benefit** ([R1] §3).

- **Confidence:** high that any average difference on these decks is small (within about ±70 points). Low on whether
  the repository's +50 is real.

### 3.3 Are any engines invalid, unstable, or unsupported for a mode?

**Invalid: none. Unsupported: Last Gen and Experimental in 52 Card Undo. Unstable: no crashes, but decisions can
depend on cache contents and server traffic, and the latency tail is long. Several app and simulator bugs were
found.**

**Validity** ([R3], [R4] §1):

- 6,000 of 6,000 games: 0 crashes, 0 invalid actions, 0 timeouts (> 10 s per decision). 0 avoidable busts for every
  engine.
- The independent scorer re-played 5,000 replays: 4,960 OK, 38 OK by reconstruction (the trace does not record where a
  recovered card was re-placed), 2 with a correct score but a wrong points breakdown ([R3] §2c). No repeated or missing
  card, no illegal move, no wrong ending.
- The app's own rules engine (`applyCard`) re-played the 3,000 final Bust replays (Latest, Experimental, Last Gen's
  HEAD copy): 0 score mismatches, 0 deck mismatches, 0 illegal moves, 0 wrong endings, 0 avoidable busts. Every bust
  it found was locally forced: 315 / 297 / 320, the benchmark's bust totals ([S] `appRulesEngineReplay`;
  `reference/appReplay-final.json`; [F] F15). Undo traces cannot be re-played this way (the app has no Blitz batch
  re-player), so Undo rests on the independent scorer.
- **All 1,000 reported Last Gen games are covered** by both checks: 999 indirectly, through the replays of HEAD's
  copy, whose recorded results equal the historical run's on those decks; deck 0153 directly, from its historical
  moves (D6; [F] F14).
- Two classifications were made after the run (§5.2, D1 and D3).
- Hidden information: **0 violations** in 300 engine-pair tests on 120 distinct deck pairs ([R3] §4).
- Stress: 29 curated positions, 79 decisions, 0 illegal moves, 0 avoidable busts, 0 exceptions ([R4] §3). Only 4 of
  them are Undo-mode positions; the awkward-Ace, exhausted-resource and late-deck cases ran in bust mode only (§6).

**Stability:**

- The engines are deterministic. A full re-run of Latest (1,000 decks) and an untraced re-run of the Undo engine
  reproduced every record, with the same thread layout ([R3] §5). A different layout or cold caches was not tested
  (§5.1).
- **Cache dependence.** The 32 MiB endgame cache carries over between games and can decide whether an exact endgame
  solve finishes within budget. On the shared API server, **37 of 203 completed bust sessions** got at least one
  different, legal move than the same game replayed alone; Undo sessions 0 of 68. Not a data leak: the cache holds
  only position values ([R5] §4.6).
- **Latency tail.** On one M1 core just after the benchmark (1-minute load average 5.2 falling to 1.7; other work
  was likely running; [R5] §1.4), bust decisions had a median of 3.3–3.9 ms but a maximum of 4.3–5.4 s, almost all
  in the between-card endgame pre-solve ([R5] §2.4). Under benchmark load the slowest decision
  was 8,912.6 ms (Last Gen's HEAD copy), 89 % of the 10 s limit ([R4] §1).
- The app's in-browser search runs on a 28 ms clock; there the move changed in 1 of 320 repeat calls for Latest's
  model ([R6] §1). That path was not benchmarked.

**Unsupported** ([M] `unsupported`): Last Gen (`6c036de` has no wild card, no Blitz rules, no Undo planning) and
Experimental (its model is tagged for the bust rules; the Blitz-trained model was never promoted) in 52 Card Undo.

**Bugs and defects found** (none fixed by the audit; engine code was out of scope):

| # | Where | Finding | Status |
|---|---|---|---|
| B1 | App game Undo (`session.ts`, UNDO-3) | A second Undo in a row is accepted and rewinds two placements | Contradicts the app's own one-step model; the real rule is unconfirmed ([R2] §6) |
| B2 | App game Undo (UNDO-3k) | After that second Undo the engine is told the old next card (9 instead of 8) | **Bug in any case**: advice based on wrong information ([R4] §3.4) |
| B3 | Undo simulator (`simulateBlitzGame`, recovery branch) | Hand points and clears of the re-placed card are not counted; trace omits the re-placement column | Score correct; breakdown wrong in 2 of 1,000 games ([F] F5, [R2] §5) |
| B4 | App live Undo-recovery planner | No node or time limit, including an uncapped endgame solve | Cost not measured; must be bounded before serving ([R2] §6) |
| B5 | Undo recovery feature | No score gain: −9.9 [−29.5, +9.05]; avoids a bust in about 1 game in 100 | Not a defect; do not market it as a score feature ([R2] §3) |
| B6 | Audit API prototype | Undo is accepted after a game that ended on time; the card returned to hand is not enforced | Code reading only ([R6] §3) |
| B7 | App Experimental toggle | A mis-tagged maze model falls back to Latest's model, signalled only by a small menu note | A paid backend must fail closed ([R6] §5) |

### 3.4 Which engine should be the default?

**Recommendation: Latest (`optimal-8@a15df05`) for 52 Card Bust, and `blitz-optimal-8-v1@a15df05` for 52 Card Undo
(the only option). Keep Experimental opt-in. The audit changed no default; the decision is the owner's.**

Reasons:

- Latest is never measurably worse than Last Gen on average, reaches 9,000 more often, and costs about one-third less
  CPU per game than Last Gen's HEAD copy (the historical build's CPU was not measured; §3.1).
- Experimental shows no demonstrated gain on fresh decks and much larger game-to-game swings (§3.2). A default should
  be the engine with the best evidence, and that is not Experimental.
- Latest is already the app's default preset; Experimental is an opt-in toggle that is off by default ([M]
  `appPreset`).
- **Condition:** serve Latest with the benchmarked node-budget settings, not the browser's 28 ms clock; the strength
  figures apply only to that configuration.

### 3.5 Is paid experimental access currently justified by a demonstrated benefit?

**No – not on this audit's evidence.**

- On 1,000 fresh, independent decks, Experimental − Latest = −7.65 [−78.4, +60.15]. No benefit was demonstrated, and
  no harm either.
- The repository's earlier 5,000-deck runs (+58.8 and +53.2, both with intervals above zero) make a small gain of
  about +50 points per game plausible. They were run by the repository's own pipeline on other code revisions and
  were **not replicated** here (§3.2).
- Even if real, +50 points is about 0.6 % of an average score. On about 1 deck in 4 (12.1 % + 13.7 %),
  Experimental's score on a deck differs from Latest's on the same deck by 1,000 points or more, in one direction or
  the other.
- Experimental adds nothing in 52 Card Undo (unsupported). The Latest and Experimental tiers get the same Undo engine
  (`blitz-optimal-8-v1@a15df05`). No Last Gen Undo engine exists, and the audit prototype gives Last Gen customers no
  Undo mode at all ([R6] §3, §6 item 2).

**Options for the owner:**

1. Sell the Experimental tier as access to an **unproven research preview**, with no claim of higher scores.
2. Or defer any premium until an audited test of at least about 3,900–4,300 fresh paired decks, run with the server
   configuration, shows a gain whose 95 % interval excludes zero (sizes from [R1] §3).

### 3.6 What host can actually run this privately, at what estimated cost?

**One always-on small VPS, running the measured design: one Node process, worker threads = vCPUs, sessions in
memory. Serverless is cheaper on paper but not supported by the measurements.** Game history also needs a store.
SQLite on local disk with backups is suggested, but it was **not built or measured**, and neither was database row
and index overhead ([H] Bottom line 4, §1.5, §6; [R5] §7). Prices: [H] §5, §7, read 2026-10-07, USD per month excl.
VAT, with backups, and with IPv4 where the price data has it (Vultr's IPv4 price was not found).

Usage scenarios (engine mix assumed: 40 % Latest, 20 % Experimental, 20 % Last Gen, 20 % Undo = 4.17 CPU-s per game
on the M1, [H] §2). **The load tests behind the worker counts used a lighter mix**: 40 % Latest / 30 % Experimental /
30 % Undo, no Last Gen, 3.34 CPU-s per game ([H] §1.6). The only runs with Last Gen (`lt-mix3-interactive-w2`,
`lt-mix3-burst-w2`) also saturated at 25 synchronized users, with 22 and 21 timeouts ([R5] §4.2). Capacity with Last
Gen on 4 workers is **unverified** ([H] §3, §6).

| | S1: 10 customers × 10 games/day | S2: 25 × 20 | S3: 50 × 20 |
|---|---|---|---|
| Games per month | 3,000 | 15,000 | 30,000 |
| CPU-hours per month at M1 speed (at 2.5 × slower) | 3.5 (8.7) | 17.4 (43.4) | 34.7 (86.8) |
| 99th / 99.9th percentile concurrent players (assumed 40 % of games in a 2-hour peak) | 3 / 4 | 8 / 10 | 13 / 16 |
| **Recommended** | 2 vCPU | 2 vCPU | 4 vCPU |
| Cheapest priced plan of that size | Hetzner CX23 **$8.39** | CX23 **$8.39** | Hetzner CX33 **$12.59** |
| If Hetzner cannot be ordered | Vultr $18.00 (IPv4 price not found) or DigitalOcean $21.60 (2 vCPU) | same | **no tested and orderable fixed-price 4-vCPU option in the data** (see below; Railway is a usage-billed candidate) |
| Storage per year at 400 B per game | 14.4 MB | 72 MB | 144 MB |

- **Consider starting on 4 vCPU anyway.** CX33 costs $4.20 more than CX23. On the M1, 4 workers passed 25 players
  starting together, but in a faster period of the machine; at the earlier speed the slowest answer could have been
  about 10.6 s, over the timeout (§3.7). **CX33 itself was not tested** (no cloud host was) ([H] §1.6, §7.1).
- **S3 without Hetzner.** DigitalOcean and Vultr have no 4-vCPU shared plan in the price data. Hetzner CPX21 (3 vCPU,
  US, $45.59) falls under the same Hetzner restriction on new servers, and 3 workers were never load-tested (the runs
  used 2, 4 and 7). The only other fixed-price 4-CPU plan without a documented heavy CPU cap is Render 4 CPU / 8 GB at
  $175, whose CPU sharing is undocumented. Fly.io shared-cpu-4x (about $8.78, 6.25 % baseline per vCPU) and
  Cloudflare Containers standard-4 (usage-priced, limits unverified) are in the data but unsuitable or unverified
  ([H] §4.1, §5.1 A′ and B).
- **Usage-billed candidate: Railway.** Its long-lived containers run the measured design unchanged. At the measured
  memory peaks it would cost about $5.00–$5.21 per month for S1–S2 (2 workers) and $7.12–$8.57 for S3 (4 workers)
  ([H] §5.2, auditor arithmetic there). It is not the first choice: its backups and database pricing were not
  checked, its CPU sharing is undocumented, and usage billing lets abuse raise the bill (about $20 per fully busy
  vCPU-month). It needs the same host verification ([H] §4.1, §7.1).
- **Availability:** Hetzner marked CX23 and CX33 "not available" on 2026-10-07 and has restricted new servers since
  2026-06-26. Availability was checked only for Hetzner. Both plans are listed only for EU locations in the price data.
  Network latency to players was not measured.
- **If the host is too slow** (see the verification below): dedicated vCPUs at about $50.40 (DigitalOcean) to $66
  (Fly.io) per month ([H] §5.1 B′).
- **Serverless:** AWS Lambda about $0.12–$3.22 and Cloud Run $0–$7.27 per month on paper, essentially lower bounds.
  It needs an external session store and per-environment caches that were not built or measured, and abuse becomes
  open-ended charges (about $60 per month per nonstop client on Lambda arm64) ([H] §4.3, §5.2).
- **Not included:** membership/login, monitoring, domain, TLS, email, payment fees, VAT, staff time, and data
  transfer beyond the plans' included allowances (response size was not measured; [H] §5).
- **Precondition, not a formality:** run the 1.5-hour host verification in [H] §7.5 before launch. It measures the
  host's speed against the M1 (go if at most about 1.3 times slower; approximate, because the M1's own speed varied
  by up to about 1.8 times between runs, so the caps must come from the host's own load tests), sustained throttling,
  and the real concurrency envelope. On the M1 the 2- and 4-worker tests had spare cores for the load generator and
  the main thread; a real 2- or 4-vCPU host does not. If a vCPU were 2.5 times slower, the slowest single decision
  would take 10.8–13.4 s even on an idle server ([H] §7.2). Those figures use the 25-game profile maxima (4.3–5.4 s). Rarer decisions are slower:
  single pre-solves of up to 7.16 s (Latest) and 8.77 s (Last Gen's HEAD copy) in curated stress positions, on a
  loaded machine (`stress/STRESS.md` line 78), and 8,912.6 ms for the slowest benchmark decision under 7-thread load
  ([S] `maxSingleDecisionMs`). On that loaded M1 the 8.77 s pre-solve alone took 88 % of the 10 s client timeout
  (auditor arithmetic: 8,765.7 ÷ 10,000). Its time on an idle M1 or a cloud vCPU was not measured; the host run
  includes these stress positions ([H] §7.5 step 5).
- **Decision equality on the host.** [H] §7.5 copies `product-audit/replays/smoke/` to the host and makes "profile
  `replayCheck` (decks 0–3): all decisions equal (not skipped)" a go criterion. Without those files
  `server/profile.ts` only reports `replayCheck: {skipped: true}` (`existsSync`, lines 132–134). It is the first check
  that the engine decides the same on Linux, x86 and another Node version.
- **Record sizes** ([H] §1.5): bust replay line 298.8–313.6 B per game; a compact Undo record is about 319 B as
  designed (not yet in code), about 412–413 B with the 26-field summary array. The earlier "≈ 386 B" figure could not
  be reproduced. Plan on 400–500 B per game.

### 3.7 What concurrency and usage limits should we start with?

**Cap active games by worker count, cap the queue, and limit each account.** These are starting values, not measured
optima; only the process settings exist in the prototype ([H] §7.3).

Measured envelope on the M1 (main mix 40 % Latest / 30 % Experimental / 30 % Undo, think time **2 s per card,
ASSUMED** from the repository's Blitz time model, not measured human speed; [R5] §4–§5):

| Workers | 25 players starting together | 25 players with starts evenly spaced over 110 s (4.4 s apart) |
|---:|---|---|
| 2 | **Saturated**: 24 of 25 games timed out (> 10 s); workers busy only 25–29 % on average | OK: 0 timeouts, slowest answer 2.6 s |
| 4 (interactive cadence only) | OK: 0 timeouts, slowest answer 7.2 s (measured in a faster period; could exceed 10 s at the earlier speed) | OK: slowest answer 2.6 s |
| 7 (oversubscribed) | OK: slowest 6.3 s (interactive), 6.6 s (no think time) | not run |

- **The machine's speed drifted between runs** (identical work ran up to about 1.8 times faster from about 15:24
  local time; [R5] §1.4). The 2-worker staggered run was measured in the faster period (compute max 2.6 s vs 4.3 s
  for the synchronized run), so part of the 24 → 0 difference may be machine speed. Synchronized starts still
  saturated 2 workers in the faster period with the mix3 workload (22 timeouts at 25 users) ([R5] §5).
- 2 workers with synchronized starts were OK at 10 players (slowest answer 7.6 s) ([R5] §4.2).
- **4 workers were tested with the interactive cadence and the main mix only.** No 4-worker burst run exists (no
  `lt-burst-w4` in `server/results/`). The all-engine mix (mix3, the only load test with Last Gen) and the fallback
  arm ran with 2 workers only.
- Even spacing is a best case. Random real arrivals were not measured; a scheduled event looks like synchronized
  starts.

**Starting limits:**

| Limit | Value | Basis |
|---|---|---|
| Active games per server | **10 on 2 vCPU, 25 on 4 vCPU**, or what the host run passes | [H] §7.3 |
| Queue | about 4 × workers pending requests, then answer 503 "busy, retry"; the client re-sends the same card | [H] §7.3 [A] |
| Server-side deadline | stop or discard work whose client has given up (today it keeps running) | [R5] §4.5, §7 |
| Per account | 1 active game; about 30 games per day; a minimum interval between cards | [H] §7.3 [A] |
| Sessions | expire after inactivity (today they never expire) | [R5] §7 |
| Undo | one Undo per card; the next card must be the card returned to hand | [R6] §3 |
| Experimental fallback | **off**, or on engine errors only, logged and labelled | [R6] §5 |
| Scale 2 → 4 vCPU | peak active games regularly above 8, latency alerts in normal play, or "busy" refusals | [H] §7.4 |

- **Why no deadline fallback** ("Experimental with Latest fallback", `lt-expfallback-burst-w2`, 2 workers, burst
  cadence, `--fallback-ms 2000`; [R5] §4.7, [R6] §5):
  - The deadline fired on 1 of 52, 4 of 260 and 6 of 459 answered decisions at 1, 5 and 10 users: 11 of 771 = 1.4 %
    overall (auditor arithmetic; `levels[].serverMetrics.counters`). Fallbacks caused by errors: 0 (`fallbackError`).
  - Latest's fallback answers took 4.2–12.7 s. The abandoned Experimental search kept its worker busy.
  - At 10 users 5 games timed out, so the arm saturated and 25 users was not run.
  - **The score of this arm was not measured** (16 smoke games, 5 abandoned). **No Experimental-only load arm** was
    run at the same settings, so how much of the saturation the deadline itself caused is not measured.
- **Undo players wait behind bust pre-solves.** In the load tests, Undo decisions never took more than 174 ms of
  compute (173.9 ms), yet Undo players waited up to 8.8 s in the shared queue. (Under the benchmark's 7-thread load
  the slowest Undo decision was 492.9 ms, [S] `maxSingleDecisionMs`; single-thread, 121.3 ms, §4.4.) A separate queue
  or worker for Undo would likely help (not measured; [R5] §4.2).
- Run the production server with `--blitz-audit off`; the measurements used `on`, which does extra work ([H] §7.3).

### 3.8 What must be fixed before selling access?

**Recommended API** ([R6] §3; [PA] §3 as corrected by [R6] §7). The server keeps the game state; the client sends
only the card it sees. The answer is the move plus one short sentence, labelled with `engineId@revision` and
`rulesVersion`. Never return alternatives, values, confidence, search telemetry or the endgame plan. Drop the
prototype's `timing` block (queue, compute, CPU and ponder ms, worker index, `coldEngine`), which is measurement
instrumentation. The prototype also returns `recovery` and exposes `GET /session/:id` and `/metrics` without access
control; remove or protect these (item 2).

Prioritised checklist. **P0** blocks selling any tier, **P1** blocks a specific tier or claim, **P2** should follow
soon.

| # | Priority | Item | Why (evidence) | Who |
|---|---|---|---|---|
| 1 | **P0** | **Move every engine to the server and remove it from the browser build**: search, solver, both models, the Undo engine and planner, Coach challengers (incl. the Last-Gen-equivalent `optimal6`), `reranker-v1`, the perfect-run model, Simulation Lab and debug panel, engine values in replay exports, and the provenance strings that carry a developer's local Windows file paths (9 in each of the three bundle files). Add a release check that fails if weights or engine symbols appear in the bundle | The fresh build contains the complete 618-weight arrays of Latest's and Experimental's models; the service worker caches them ([R6] §1–§2) | Developer |
| 2 | **P0** | **Accounts, membership and tier enforcement on every request**: identity provider; tier read from the account, never from a header; expiry and suspension checked per request; session ownership; remove the open `GET /session/:id` and `/metrics` | No backend exists; the prototype's tier comes from a client-set `X-Tier` header. All 7 backend checks of the brief are NOT TESTABLE ([R6] §4) | Developer |
| 3 | **P0** | **Owner confirmation of the rules**: the mode mapping; the 6 PROVISIONAL Blitz rule items and the ASSUMED time model (11 calibration items open); Undo limits (twice in a row? after a clear, bust or last card? may the next card be seen?); whether the real 52 Card Bust is timed at 3 minutes with a scoring effect. Record at least one real 52 Card Undo game | All results are conditional on the repository's written rules ([R2] §7, [R3] §1) | Owner |
| 4 | **P0** | **Fix the app's game Undo**: refuse a second Undo in a row (or adopt the confirmed rule) and clear or correct the remembered next card after an Undo (B1, B2) | B2 gives advice based on a wrong next card ([R4] §3.4) | Developer |
| 5 | **P0** | **Bound the Undo-recovery planner** with node and time limits before serving it (B4) | Unbounded search on the input path ([R2] §6) | Developer |
| 6 | **P0** | **Server resource limits**: admission cap, bounded queue with 503, cancellation of abandoned work, per-account quotas and rate limits, session expiry, anti-probing (accept only the card returned to hand after an Undo; limit and log input corrections) | None exist in the prototype; abuse fills workers or bills ([R5] §7, [H] §4.3, [R6] §3) | Developer |
| 7 | **P0** | **Capacity verification on the real host** ([H] §7.5, about 1.5 hours): speed factor, Linux, x86, the host's Node version, sustained throttling, synchronized and staggered starts and burst cadence with Last Gen in the mix, the stress positions. Run worker counts back to back (the M1's speed drifted between runs). Set the caps from the host's own results | A cloud vCPU's speed vs the M1 was not measured; the engine never ran on Linux, x86 or Node 22/24 ([H] §6) | Developer |
| 8 | **P0** | **Terms-of-use review**: the repository notes that section 8.1(b) of the Triumph platform's terms bans AI assistance software (`CHAT-README.md:596`); write the product's own terms; data retention and deletion | Not checked against the live terms ([PA] §4 item 8, [R6] §6) | Owner (legal) |
| 9 | **P1** | **Last Gen identity decision**: (a) confirm the audit's tier choice (§1.3: Last Gen = `optimal-6@6c036de`, not optimal-7; Experimental = `maze-lin-v1c`, not `maze-lin-v2a`); (b) serve the historical `6c036de` build (exactly what was benchmarked; server cost and footprint not measured) or HEAD's copy `optimal6` (profiled; its recorded results differ on 1 of 1,000 decks; moves compared only on decks 143–153: identical on 143–152, deck 0153 differs from card 43; used by the prototype). Label every answer with `engineId@revision`. Note: the cheapest tier's engine is the most expensive to serve (copy ≈ 1.5 × Latest's CPU) | [F] F7, F14; [R1] §4; [R4] §2.5; [R5] §1.2; [M] `engines[0].why`, `notIncluded` | Owner |
| 9a | **P1** | **Tier contents per mode**: confirm the prototype's table. Last Gen = bust only (`optimal6`); Latest = Latest + the Undo engine; Experimental = Latest + Experimental (bust) + the Undo engine (+ `experimental-with-fallback` in the prototype). Decide whether Last Gen customers get **no** 52 Card Undo access, or the only Undo engine (`blitz-optimal-8-v1@a15df05`) | No Last Gen Undo engine exists; `TIER_ENGINES` in `server/api.ts` gives `lastgen` bust only ([R6] §3, §6 item 2) | Owner |
| 10 | **P1** | **Experimental tier wording and behaviour**: no claim of higher scores (§3.5); no deadline fallback; fail closed if the maze model is mis-tagged (B7); persist and label every fallback | [R6] §5 | Owner + developer |
| 11 | **P1** | **Freeze the Undo engine in version control**: 21 Blitz exists only on the working branch, not on `origin/main` | [R2] §1 | Developer |
| 12 | **P1** | **Fix the Undo simulator's breakdown counters and record the re-placement column** (B3) | [F] F5, [R3] §2d–2e | Developer |
| 13 | **P1** | **Decide on shared caches**: per-session caches (identical moves to a solo game; about 32 MiB per active bust session, inference) or disclose that moves can vary with traffic | [R5] §4.6 | Owner + developer |
| 14 | **P1** | **Decide Undo recovery and input correction**: apply the recovery automatically (prototype) or only offer it (app); how a customer fixes a typo on the server | [R6] §6 | Owner |
| 15 | **P2** | Store only the compact game record plus `engineId`, `rulesVersion`, account id and time; nightly consistent SQLite backup; test one restore | [H] §1.5, §4.2 | Developer |
| 16 | **P2** | **Still open** (not run; do not cite them as done): widen the hidden-information test to the server API and the historical Last Gen; a bounded repeatability test on a separate deck subset with one fresh worker per deck, or another thread layout (state its size), to measure how cache state moves the headline means. **Done after the report draft**, with saved results: the predeclared `applyCard` re-play of the 3,000 final and 75 smoke Bust replays and the two deck-0153 games (`scripts/appReplay.ts`, same checks as the repo's `scripts/verifyReplays.ts` with the audit's deck files; `reference/appReplay-{final,smoke,parity153}.json`: 0 mismatches; Undo cannot be re-played this way); the scorer's 33 unit tests (`reference/unittest.log`: "Ran 33 tests", OK); the repo's own `applyCard`-vs-`compactApply` tests (`reference/repo-crosscheck-tests.log`: 3 files, 34 tests passed); Last Gen deck 0153 from its historical moves (`reference/verify-parity153.log`: 0 mismatches) | [R3] §4c, §5; [F] F14, F15 | Developer |
| 17 | **P2** | Consider "answer first, pre-solve after" and a separate Undo queue; run a soak test of hours | [R5] §2.5, §4.2, §7 | Developer |
| 18 | **P2** | Commit `product-audit/` (it is untracked in git) so the audit can be reproduced from a revision | [H] §7.5 | Developer |

---

## 4. Key results

### 4.1 52 Card Bust – per engine (1,000 identical decks each)

| Engine | Games | Mean | Median | SD | P10 | P90 | Busts per game | Perfect | Score ≥ 9,000 | Failures (crash / timeout / invalid) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Last Gen `optimal-6@6c036de` | 1,000 | 8,755.55 | 8,900 | 1,368.69 | 6,950 | 10,300 | 0.320 | 76.4 % | 47.1 % | 0 / 0 / 0 |
| Latest `optimal-8@a15df05` | 1,000 | **8,770.65** | 9,000 | 1,351.36 | 7,000 | 10,250 | 0.315 | 76.4 % | 50.4 % | 0 / 0 ¹ / 0 |
| Experimental `optimal-8-maze-v1c@a15df05` | 1,000 | 8,763.00 | 9,000 | 1,377.63 | 7,050 | 10,200 | 0.297 | 78.2 % | 50.5 % | 0 / 0 / 0 |

Source: [S] `modes.bust.engines.*` (`headlineScore`, `bustsPerGame`, `perfectRate`, `failures`) and
`pairs[].binaryOutcomes["score>=9000"]`. Min 0 for all (deck 0130, a genuine 0); max 12,650 / 12,650 / 13,300.
Completed-game-only statistics are identical, because no game failed. Perfect = all 52 cards with 0 busts (+1,000).
Holds used per game (2 allowed): 1.774 / 1.792 / 1.752. ¹ After the decision-identical re-timing (F6): benchmark
revision 2. Under the literal predeclared rules (revision 1) the original, sleep-inflated timings give 48 timeouts and
a mean of 8,323.55 (§5.2).

### 4.2 52 Card Undo – per engine (1,000 identical decks)

| Engine | Games | Mean board score | Median | SD | P10 | P90 | Busts per game | Perfect | Failures (crash / timeout / invalid) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `blitz-optimal-8-v1@a15df05`, arm `none` (shipping) | 1,000 | **8,398.05** | 8,475 | 1,631.4 | 6,900 | 10,205 | 0.663 | 22.3 % | 0 / 0 / 0 |
| same engine, arm `base` (recovery off; supplementary) | 1,000 | 8,407.95 | 8,500 | 1,623.25 | 6,945 | 10,200 | 0.675 | 22.7 % | 0 / 0 / 0 |
| Last Gen | – | unsupported | | | | | | | |
| Experimental | – | unsupported | | | | | | | |

Source: [S] `modes.undo.engines.*`. Perfect here means an empty board after the last card; do not compare scores
across modes. Undos per game: 0.04 (shipping arm, all of them forced-bust recoveries). The board score has no time
award. The displayed (timed) score averages **9,155.98**, but only under the ASSUMED time model; each extra 0.5 s
per card costs about 255 points ([R2] §4). The app keeps no game clock, so this timed score exists only in the
simulator. **It is not a realistic timed-play score.**

What the timed score includes and excludes ([R2] §4; [S] `modes.undo["timeModel (ASSUMED)"]`):

| Delay | In the timed score? |
|---|---|
| Per card: fixed 2.0 s, standing in for all reading, thinking and input time | Yes – **ASSUMED** |
| Per Undo / per re-place: fixed 0.5 s / 0.8 s (1.3 s = 13 points per recovery) | Yes – **ASSUMED** |
| Engine computation time | **No** |
| Network round-trips | **No** (not measured) |
| Animation | **No** |
| Real human input speed | **No** (not measured) |

**If the real 180 s clock runs while the player waits for advice** [A] (10 points per second of wait, [H] §7.2), the
measured waits would cost (auditor arithmetic: seconds × 10):

- Undo engine time per game on one M1 core just after the benchmark (1-minute load average 5.2 falling to 1.7; other
  work was likely running; [R5] §1.4): 855.3 ms mean, 1,162.7 ms max
  ([P-Undo] `perGame[].wallMs`; [R5] §2.6), about **8.6 and 11.6 points** per game.
- Under load, one Undo request waited up to 8,815.6 ms (`lt-interactive-w2.json` →
  `levels[3].byEngine.blitz.latencyMs.max`, a saturated level), about **88 points** for that one card.
- Network latency was not measured; it would add to these.

### 4.3 Head-to-head on identical decks

"Newer minus older"; paired bootstrap, 10,000 whole-deck resamples, seed 20,261,007, percentile interval ([S]
`pairs[]`).

| Pair | Mean difference | 95 % interval | Median | SD of difference | Wins / ties / losses | Newer ≥ 1,000 worse | Newer ≥ 500 worse | Newer ≥ 1,000 better |
|---|---:|---|---:|---:|---|---:|---:|---:|
| Latest − Last Gen | +15.1 | [−3.75, +33.7] | 0 | 298.92 | 115 / 803 / 82 | 17 (1.7 %) | 40 (4.0 %) | 10 (1.0 %) |
| Experimental − Latest | −7.65 | [−78.4, +60.15] | 0 | 1,111.78 | 370 / 276 / 354 | 121 (12.1 %) | 233 (23.3 %) | 137 (13.7 %) |
| Experimental − Last Gen | +7.45 | [−63.3, +76.15] | 0 | 1,126.01 | 409 / 222 / 369 | 131 (13.1 %) | 249 (24.9 %) | 142 (14.2 %) |
| Undo: recovery on − off (same engine; supplementary) | −9.9 | [−29.5, +9.05] | 0 | 310.99 | 16 / 964 / 20 | 11 (1.1 %) | 12 (1.2 %) | 7 (0.7 %) |

**Wins/ties/losses count the decks on which one engine scored more than another engine on the identical deck. They
are engine-versus-engine comparisons, not win rates against customers or against opponents on any third-party
platform.** (The repository also holds an untracked `sim-results/winrate-study`; it is the repository's own
engine-versus-engine study, not part of this audit and not a win rate against people; survey-versions.md §1.)

Secondary yes/no tests (exact McNemar; not predeclared, [F] F10): among the 12 bust-mode secondary tests, only
Latest's 9,000+ gain over Last Gen survives a Bonferroni correction (threshold 0.05 / 12 ≈ 0.004;
p ≈ 5.6 × 10⁻⁶).
Experimental vs Last Gen on 9,000+: p = 0.034, not significant after correction. In Undo mode, recovery removes a bust
in 10 games and adds none (p = 0.002, [S] `modes.undo.pairs[0].binaryOutcomes.anyBust.mcnemarExactP` = 0.00195). That
also falls below a Bonferroni threshold over all 17 secondary tests (12 bust + 5 Undo; 0.05 / 17 ≈ 0.0029, auditor
arithmetic). Its effect on the score is not measurable: −9.9 [−29.5, +9.05] ([R1] §2, [R2] §3).

### 4.4 Server cost per engine (one M1 thread, 25 smoke games each)

| | Latest | Experimental | Last Gen (HEAD copy) | Undo engine |
|---|---:|---:|---:|---:|
| Decision time p50 / p95 | 3.3 / 48.9 ms | 3.9 / 51.1 ms | 3.6 / 50.7 ms | 5.8 / 64.4 ms |
| Decision time p99 / max | 3,601 / 4,321 ms | 3,623 / 4,491 ms | 4,421 / 5,361 ms | 92.8 / 121.3 ms |
| Max without the inline pre-solve | 137 ms | 129 ms | 143 ms | (no pre-solve) |
| CPU per game, mean / max | 4.46 / 9.23 s | 4.34 / 11.26 s | 6.71 / 14.67 s | 0.87 / 1.17 s |
| Process memory after load / peak | 96.3 / 122.0 MiB | 96.5 / 128.1 MiB | 96.7 / 127.1 MiB | 97.8 / 133.7 MiB |
| Engine ready after process start | 197 ms | 188 ms | 179 ms | 179 ms |

Source: [R5] §2.1–§2.6. All four engines in one process: 159 MiB after loading, 198 MiB peak ([R5] §3.1). Model
files are about 9 KB each; a one-engine server bundle is about 88–90 KB minified.

API server with all four engines preloaded in every worker: peak RSS 309–390 MiB with 2 workers, 465–587 MiB with 4,
and up to 792 MiB with 7 ([R5] §3.2; [LT] → `serverRss.peakMB`, `serverMetrics.maxRssMB`). macOS figures may read
low ([R5] §3.2).

- **The combined footprint was measured with HEAD's copy `optimal6` only** (`server/results/footprint.json` →
  `engines` = `optimal`, `optimal@m=maze-lin-v1c`, `optimal6`, `blitz`). With the historical `6c036de` build (§3.8
  item 9 option), which runs from a separate source tree, it was **not measured**. If that build ran in a second
  process, the extra memory would be at least one base process of 64.5–64.8 MiB after imports ([P-*]
  `memory.afterImport`) plus one 32 MiB endgame cache [inference, not measured].

---

## 5. How the benchmark was run

### 5.1 Method (short)

- **Manifest.** Every engine has an ID, source revision, model file and weights hashes, a search-configuration hash
  and supported modes, including the HEAD Last Gen copy `optimal6@HEAD` added in manifest version 2 ([M]).
- **Frozen engines.** 14 files (12 engine, rules and model files plus the runner scripts `scripts/engines.ts` and
  `scripts/pairedBenchmark.ts`) were hashed before and after the final runs: identical, and equal to the `a15df05`
  hashes. Last Gen ran from a detached `6c036de` worktree that was never modified ([R1] §6, [R3] §2f).
- **Fresh, independent decks.** SHA-256 counter-mode Fisher–Yates with a 256-bit OS-random master seed (commitment
  `05a3eb78…1b89`). 2,050 audit decks compared with 7,893,806 known deck orders (3,940,000 seeded-stream positions in
  both makeups plus 13,806 deck-file decks): **0 matches**. Some smaller streams were not regenerated, so independence
  rests mainly on the new generator. No audit deck was used for training or tuning, so these are **validation**
  results, not exploratory ([R3] §3).
- **Identical decks.** Every engine of a mode played the same deck file, deck *i* against deck *i*. Set hashes:
  `bust-final-1000` `826b7688…`, `undo-final-1000` `348d5cb7…` ([M] `decks.sets`).
- **Predeclared method.** `BENCHMARK_METHOD.md` was written before any benchmark game. Engines are deterministic (no
  engine seed). 7 worker threads in fixed blocks; results reproduce only with the same block layout.
- **Repeatability.** The engines take no seed, but a move can depend on what the 32 MiB endgame cache already holds.
  Every repeat check used the same layout: Latest 1,000 of 1,000 identical, the untraced Undo run 1,000 of 1,000,
  fresh-worker anchors 8 of 8 ([R3] §5). **No repeatability test with a different thread layout or cold caches was run
  on a separate deck subset**, so how sensitive the headline means are to cache state is **not measured** ([R3] §5).
  Decisions do vary with cache state: on the shared API server, 37 of 203 bust sessions got at least one different
  move than a solo replay ([R5] §4.6). A bounded test is listed as open (§3.8 item 16).
- **Failure scoring.** A crash, an invalid move, or any single decision over 10,000 ms scores **0 in the headline**,
  and the game stays in the results. Completed-only statistics are reported separately (identical here, because
  nothing failed under revision 2; see §5.2 for the literal revision-1 reading).
- **Statistics.** Mean paired difference, wins/ties/losses, a paired bootstrap 95 % interval, "substantially worse"
  counts at 1,000 (and 500) points. An independent Python scorer re-played 5,000 replays ([R3] §2), and the app's
  own rules engine the 3,000 final Bust replays ([F] F15). Every game is a row in [CSV]; replays in `replays/`.
- **What supports the scorer, and what does not.**
  - Its 33 hand-worked tests, including the one real recorded 11,000-point game, pass: `reference/unittest.log`
    (Python 3.9.6) reads "Ran 33 tests" and "OK".
  - It agrees with the recorded scores on 5,000 replays (`reference/verify-final.csv`).
  - The link between the app's rules engine (`applyCard`) and the simulators' copy (`compactApply`) rests on the
    repository's own tests (`compactGame.test.ts`, `blitzEngine.test.ts` 300 games, `phase5Invariants.test.ts` 200
    cases) and on the audit's 29 stress positions (`stress/STRESS.md`, `compactMismatches` empty). After the report
    draft the repository tests were re-run at `5376bd5`, whose engine files equal `a15df05`: 3 files, 34 tests
    passed (`reference/repo-crosscheck-tests.log`; the log shows only the totals, and the files are named in the
    `COMMANDS.md` §4 command).
  - The predeclared `applyCard` re-play ([BM] §4, §6) is **done for 52 Card Bust**: `scripts/appReplay.ts` (the checks
    of the repository's `scripts/verifyReplays.ts`, with the audit's deck files) re-played all 3,000 final and 75
    smoke Bust replays and both deck-0153 games with 0 score, deck, legality or ending mismatches and 0 avoidable
    busts (`reference/appReplay-{final,smoke,parity153}.json`; [F] F15).
  - **Not covered:** 52 Card Undo. The app has no Blitz batch re-player, so the Undo traces were checked by the
    independent scorer alone.

### 5.2 Deviations and incidents

| # | What happened | Effect | Where |
|---|---|---|---|
| D1 | **The laptop slept** (clamshell, on battery) 23 s into Latest's bust run; 48 games recorded "decisions" of 10–910 s | Re-run once on the same decks: **every move and non-timing field identical** (1,000 of 1,000); its timings replaced the invalid ones; original kept. With the original timings the mean would read 8,323.55. A disclosed deviation from "no re-runs" | [F] F6; [R1] §6 |
| D2 | **The benchmark runner's per-game CPU field was invalid**: inside a worker thread it measures the whole 7-thread process | Not reported. CPU per game was measured instead in the single-thread server profiles ([R1] §4 now carries those figures) | [F] F4 |
| D3 | **Breakdown-counter classification** after the run: 2 Undo games with a correct score but short hand-points/clears counters were labelled `OK_SCORE_BREAKDOWN_MISRECORDED`, not invalid | Under the literal summary rule they would score 0 and the Undo mean would read 8,381.90 | [F] F5; [R3] §2e |
| D4 | **Hidden-information base decks skipped**: 4 base decks at 50 shared cards (1 bust, 3 undo) could have no different partner deck | Replaced by the next deck; every cut still has 10 pairs | [F] F8; [R3] §4b |
| D5 | **Secondary yes/no tests were not predeclared** (Perfect, ≥ 9,000, ≥ 10,000, bust-out, any bust) | Reported as secondary analyses with a multiple-test correction | [F] F10 |
| D6 | **Last Gen parity copy differs on 1 deck** (`bust-final-0153`: 11,400 historical vs 10,400 copy), reproducibly – a code difference | The historical run is reported, as predeclared. In the first draft that game was checked only by score reproduction in the 6c036de worktree (`results/parity153/`). **Now independently verified** (after the draft): its historical moves (the deck-0153 line printed by `scripts/blockMoves.ts` in the 6c036de worktree, `results/parity153/lastgen-moves.jsonl`, converted to replay format in `results/parity153/replays/lastgen-6c036de.jsonl`; same moves; `COMMANDS.md` §6) were re-played by the Python scorer (`reference/verify_parity153.py`; `reference/verify-parity153.log`: score 11,400, 27 fields compared, 0 mismatches) and by the app's rules engine (`reference/appReplay-parity153.json`: 0 mismatches). **Data-file error fixed:** the [CSV] Last Gen row for `bust-final-0153` (file line 155) had the wrong label "OK (replay of parity copy optimal6@HEAD)" (the copy scores 10,400 on this deck, line 3155); it now reads "OK (historical moves re-played independently)". [S] `modes.bust.engines.lastgen.referenceChecked` = 1000 is now accurate: 999 games through the copy's replays + 1 directly | [F] F7, F14; [R4] §2.6; [R3] §2g |
| D7 | **Equal-budget statement**: the method promised measured CPU per game from the benchmark | Rests on identical node/state budgets plus the separate profiles (25 smoke games; Last Gen as its HEAD copy). Experimental ≈ Latest (ratio 0.974); Last Gen's copy ≈ 1.5 × Latest | [F] F4; [R1] §4 |
| D8 | **Predeclared step run late:** the re-play of the final games through the app's own rules engine (`applyCard`, [BM] §4, §6) had not been run when the report was drafted. Also without a record then: a re-run of the repository's own `applyCard`-vs-`compactApply` tests, and a saved pass result of the scorer's 33 hand-worked tests | **Done after the draft for 52 Card Bust**: 3,000 final + 75 smoke replays, 0 score, deck, legality or ending mismatches, 0 avoidable busts (`reference/appReplay-{final,smoke}.json`). **Not possible for 52 Card Undo** (the app has no Blitz batch re-player): Undo rests on the independent scorer. Saved logs: `reference/unittest.log` (33 tests, OK) and `reference/repo-crosscheck-tests.log` (3 files, 34 tests passed) (§5.1) | [F] F15; [R3] §2a–§2b |
| D9 | Regression lists were widened (Latest − Last Gen gains, Experimental − Last Gen); `--rollouts 300` and a fixed continuation policy were chosen in the tool (`regressions/investigate.ts`) | Labelled in the regression section | [F] F13; [R4] §2.1 |
| D10 | Smaller fixes: deck-check path (F1), audit-tool call and type settings (F2, F3), timer-sensitivity formula (F9), untraced run restarted with 7 threads (F11), a tool alias (F12) | None changed an engine decision | [F] |
| D11 | The deck-seed commitment was recorded locally, not published | It proves the decks follow from the seed, not when the seed was fixed | [R3] §3a |

**Benchmark revision.** No fix changed an engine move. But the brief's trigger for a new revision is a fix that
changes decisions **or scoring**, and two post-run decisions changed headline scores: F6 (D1) turned 48 Latest games
from predeclared timeout failures (score 0) into scored games, and F5 (D3) turned 2 Undo games from invalid (score 0)
into scored games. **The results in this report are therefore labelled benchmark revision 2.** Revision 1 means the
literal predeclared failure rules applied to the original records. The data files now carry the label (after the
report draft; [F] F14): the `FIXES.md` header states "Benchmark revision: 2" with this explanation, [CSV] has a first
column `benchmark_revision` (= 2 on all 6,000 rows), and [S] has `benchmarkRevision`: 2. The statistics did not
change. The affected comparisons under revision 1, recomputed from [CSV] (auditor arithmetic: Latest rows with
`original_max_decision_ms` > 10,000 and Undo rows with `reference_check` = `OK_SCORE_BREAKDOWN_MISRECORDED` set to
0; same bootstrap as `scripts/analyze.py`, 10,000 resamples, seed 20,261,007, which reproduces every revision-2
interval in §4.3 exactly):

| Comparison | Revision 2 (reported) | Revision 1 (literal predeclared rules) |
|---|---|---|
| Latest mean (bust) | 8,770.65 | 8,323.55 (48 games scored 0) |
| Latest − Last Gen | +15.1 [−3.75, +33.7]; W/T/L 115 / 803 / 82 | −432.0 [−560.85, −310.1]; W/T/L 114 / 763 / 123 |
| Experimental − Latest | −7.65 [−78.4, +60.15]; W/T/L 370 / 276 / 354 | +439.45 [+303.6, +579.35]; W/T/L 406 / 258 / 336 |
| Experimental − Last Gen | +7.45 [−63.3, +76.15] | unchanged |
| Undo arm `none` mean | 8,398.05 | 8,381.90 (2 games scored 0) |
| Undo recovery on − off | −9.9 [−29.5, +9.05]; W/T/L 16 / 964 / 20 | −26.05 [−57.5, +0.5]; W/T/L 14 / 964 / 22 |

The revision-1 differences for Latest come entirely from a laptop-sleep artefact (D1): the re-run on the same decks
produced identical moves. They do not describe engine strength, which is why revision 2 is the reported result.

---

## 6. Limitations and what remains unverified

- **Rules.** The engines play by the repository's rules. Bust has one real game recorded move by move; Undo has none,
  several Undo rules are PROVISIONAL and its clock model is ASSUMED. The mode mapping is inferred ([R3] §1). A
  time-limited 52 Card Bust is not implemented; if the real 3-minute clock ends play or changes scores, the Bust results
  do not describe timed play ([R1] §5).
- **Strength results** describe the node-budget simulation path a server would run, not the app's in-browser 28 ms
  clocked search. The Undo simulator omits the live app's between-card pre-solve ([M] Undo engine `knownGap`) and
  assumes every offered recovery is accepted.
- **Experimental:** this test cannot detect a gain of about +50 points; the repository's larger runs were not re-run.
  Why its early moves differ was not investigated, nor were the largest Undo recovery swings (e.g. deck 0990, −5,050).
- **Last Gen:** replays, hidden-information test, stress cases, server profile and combined footprint used HEAD's
  copy. The historical build's server cost and its memory next to Latest and Experimental were not measured.
- **Repeatability:** no test with a different thread layout or cold caches on a separate deck subset was run, so how
  sensitive the headline means are to endgame-cache state is not measured (§5.1).
- **Rules-engine cross-checks:** done for 52 Card Bust after the report draft (§5.1, D8). 52 Card Undo games were
  re-played only by the independent scorer: the app has no Blitz batch re-player, so the predeclared `applyCard`
  re-play does not cover Undo.
- **Hidden information:** tested on the engines directly, with HEAD's copy for Last Gen; not through the server API
  and not with the historical Last Gen build ([R3] §4c; §3.8 item 16).
- **Replays:** not every game has a compact event record. The 1,000 reported historical Last Gen games
  (`optimal-6@6c036de`) have no replays; historical moves exist only for decks 143–153
  (`results/parity153/lastgen-moves.jsonl`; deck 0153's game is re-played and verified, D6). Bust replays are
  compact (298.8, 299.8 and 313.6 B per game: file bytes ÷ 1,000 lines). Undo replays are full per-card JSON
  traces (4,204,504 and 4,264,678 B per 1,000 games, i.e. 4,204.5 and 4,264.7 B per game, auditor arithmetic); a
  compact Undo format was **not** built ([H] §1.5). The Undo traces
  also omit the column where a recovered card was re-placed, so 38 games could be verified only by reconstruction
  ([R3] §2d): they are not complete event records.
- **Stress coverage:** the 25 awkward-Ace, crowded-column, scarce-move, exhausted-resource and late-deck positions
  use the bust rules and ran for the three bust engines only. The Undo engine got only the 4 Undo edge-case positions
  (U1–U4: a wild with every column loaded, a wild on an empty board, two forced busts; at 30, 38, 33 and 32 cards left,
  with 0, 0, 0 and 1 busts), although its slowest real decisions are at 11–12 cards left
  ([P-Undo] `slowest[].cardsRemaining`). No Undo-mode awkward-Ace, exhausted-resource (2 busts) or late-deck position
  was run ([R4] §3.1; `stress/STRESS.md` "Per-engine summary").
- **Server and hosting:** one 8 GB M1 laptop with the load generator on it, loopback only; identical work ran up to
  about 1.8 times faster in later runs ([R5] §1.4). **Not measured:** cloud vCPU speed, Linux, x86, Node 22/24,
  network latency and TLS, random arrivals, more than 25 players, a single worker, soak tests, worst-case CPU for
  adversarial card sequences, the score of "Experimental with Latest fallback", an Experimental-only load arm to
  compare it with, and how often shared caches change moves over long traffic. macOS memory figures may read low
  ([R5] §3.2).
- **4 workers:** tested with the interactive cadence and the main mix only. Burst cadence, Last Gen in the mix and
  the fallback arm were **not measured** on 4 workers ([R5] §7).
- **Cache corruption under concurrency: not directly tested.** Game-state isolation was tested (271 sessions, 0
  contaminated). Cache integrity is argued from the code: one endgame memo per worker thread, workers hold no session
  data (`server/worker.ts` header), and the key is an abstract position (`src/engine/endgameSolver.ts` lines 82–87,
  331–333). It is supported by 0 illegal moves and 33 of 33 identical solo control re-runs. The 37 first moves that
  differed under shared traffic were **not** checked against a fresh exact solve, so a wrong cached value is not
  excluded by measurement ([R5] §4.6).
- **Access control:** no backend exists, so the brief's seven backend checks are NOT TESTABLE; the prototype's 99 of 99
  refused tier probes test only its tier table ([R6] §4).
- **Statistics:** the ≥ 9,000 result is a secondary test; 25-game profiles give only rough CPU means.

---

## 7. Deliverables and how to reproduce

### 7.1 Deliverables index (under `product-audit/` unless noted)

| File or folder | What it is |
|---|---|
| `BENCHMARK_REPORT.md` | This final report |
| `BENCHMARK_REPORT.html` | This report, the six detailed sections, `HOSTING_ESTIMATE.md`, `PRIVACY_AND_API.md`, `FIXES.md`, `BENCHMARK_METHOD.md` and `COMMANDS.md` rendered as one HTML file by `scripts/package.sh` |
| `engine-audit-2026-10-07.zip` (repository root) | The package built by `scripts/package.sh`: all of `product-audit/` – including every saved log (`reference/unittest.log`, `reference/repo-crosscheck-tests.log`, `reference/verify-parity153.log`, the run and load-test logs) – with the HTML report and the lockfile copy, without `drafts/` (superseded) and `build-check/` (the fresh browser build, reproducible with `COMMANDS.md` §13) |
| `package-lock.json.copy` | Copy of the repository-root lockfile (sha256 `d1198ea5…`, §1.4), made by `scripts/package.sh` |
| `ENGINE_MANIFEST.json` | Engine IDs, revisions, model/search hashes, settings, supported and unsupported modes, deck sets. **Manifest version 2** (updated after the report draft; [F] F16): the Undo engine's `searchObject` and `searchSha256`, its `timeModel (ASSUMED)`, `evaluator` and `recoveryRule`; an `optimal6@HEAD` entry; `auxiliaryModels`; the corrected optimal-7 wording; `benchmarkRevision` 2 (§7.3 A) |
| `BENCHMARK_METHOD.md` | The predeclared method, written before any benchmark game |
| `BENCHMARK_RESULTS.csv` | 6,000 rows, one per game: benchmark revision, engine, revision, deck ID and hash, score, failures, reference check, counters, timings. Column dictionary in §7.3 D. The deck-0153 label is corrected (D6) |
| `BENCHMARK_SUMMARY.json` | All per-engine statistics, pairs, bootstrap intervals, binary tests, parity and re-timing checks; `benchmarkRevision` 2 (§5.2); `appRulesEngineReplay` (the `applyCard` re-play of the final Bust replays). Last Gen `referenceChecked` = 1000 is accurate (D6) |
| `HOSTING_ESTIMATE.md` | Hosting options, monthly costs for three scenarios, starting limits, host verification plan |
| `FIXES.md` | Fix and incident log F1–F16, with a type legend; header "Benchmark revision: 2". Per-fix types and the F5 wording correction in §7.3 B |
| `COMMANDS.md` | Reproduce and resume commands for every step, including the package (§7.2) |
| `PRIVACY_AND_API.md` | Browser exposure, recommended API, membership checklist. **Superseded wherever [R6] §7 corrects it** (13 corrections, e.g. weight counts, "checked-in `dist/`", "prevents position-probing", reproducible decisions regardless of load). The file itself was not edited |
| `ENVIRONMENT.txt`; `engines-head.json`, `engines-lastgen-6c036de.json`; `source-hashes.json` | Machine and runtime versions (including Python 3.9.6); engine configurations dumped at HEAD and 6c036de; sha256 of each engine, rules and model file at both |
| `hosting-prices-raw.json` | Official prices and limits with source URLs, all read 2026-10-07 |
| `survey-{versions,rules,tooling,exposure}.md` | Read-only repository surveys behind the manifest, rules, tooling and exposure findings |
| `report/01-bust-results.md` … `06-privacy-access.md` | Detailed sections (§8) |
| `decks/` | Deck files (2 smoke, 2 final), master seed and commitment, independence check |
| `results/` | Raw outputs: `final/` (benchmark runs, engine-file hashes), `final-retime/` (Latest re-run), `final-notrace/` (untraced Undo run), `parity153/` (deck 0153 investigation), `smoke/` |
| `replays/` | Bust: compact lines (≈ 299–314 B per game) for Latest, Experimental and the Last Gen HEAD copy, final and smoke, plus the re-timed Latest run; **none for the historical Last Gen** (6c036de cannot write replays), so 5,000 of 6,000 final games and 125 of 150 smoke games have replays. Undo: full per-card traces (≈ 4.2 KB per game); a compact Undo format was not built. Identifiers differ from [CSV]: bust lines carry the script name (`"engine":"optimal"`), set and index; Undo lines carry the deck ID but no engine field (the engine is only in the file name); neither carries a revision. Map them with §1.3 |
| `reference/` | Independent Python rules scorer, its 33 tests and their log (`unittest.log`), replay verifier, `verify-final.csv` and `verify-smoke.csv`; the deck-0153 check `verify_parity153.py` and `verify-parity153.log`; the app rules-engine re-play results `appReplay-final.json`, `appReplay-smoke.json`, `appReplay-parity153.json`; the repository test log `repo-crosscheck-tests.log` |
| `hidden-info/`, `hidden-info-run.log` | Hidden-information test results and log |
| `regressions/` | First-divergence investigations (tool, JSON results, three pair reports, smoke run) |
| `stress/` | Curated stress positions, runner, results and `STRESS.md` |
| `server/` | API prototype, worker, profiler, footprint, load tester, Blitz equivalence check, run scripts, `README.md` (how to read every field), `results/` (profiles, footprint, 10 load tests; `validation-*` files are tool checks, not measurements) |
| `scripts/` | Deck generator and check, benchmark runners, analysis, hidden-information test, block re-play, app rules-engine re-play (`appReplay.ts`), HTML renderer and packager |
| `build-check/dist/`; `drafts/`; `tsconfig.json` | Fresh browser build inspected for exposure; superseded section drafts (not packaged); type-check settings |

### 7.2 Reproduce and resume

- Commands are in `COMMANDS.md` for every step: decks, manifest inputs, the smoke run (the commands with the
  parameters recorded in `results/smoke/*.json`, and `analyze.py --set smoke`), the final run, the scorer's unit
  tests, the replay checks, the deck-0153 check, the app rules-engine re-play and the repository tests (§4), analysis,
  parity (§6: the deck 143–153 block runs, the `blockMoves.ts` move lists and the replay-format conversion of the two
  deck-0153 games), hidden information, the Undo trace check, regressions (§9: the per-pair commands with the
  parameters recorded in each result's `run` block), stress, server measurements (§11: `blitzEquivalence.ts`,
  `runAll.sh`, `runExtra.sh`, and the commands of the three load tests `lt-interactive-ramp-w2`, `lt-interactive-w4`,
  `lt-interactive-ramp-w4`, including `--ref-concurrency 2`), the package (§12) and the fresh build (§13).
  `server/README.md` §1–§4 explains every field; [R5] §7 gives Linux equivalents for the machine record (`runAll.sh`
  uses macOS `sysctl` and `pmset`). Run from the repository root with Node v26.9.0, Python 3.9.6 and the
  repository's lockfile. **Keep a laptop on AC power with the lid open** ([F] F6).
- **What is reconstructed, not recorded.** The parameters match the result files. Some command lines were not saved
  and are reconstructed in `COMMANDS.md`, which says so in each place: the output redirects into the `.log` and
  `.out` files, the header lines (date, `python3 --version`, `git rev-parse --short HEAD`) of the two test logs, the
  four deck 143–153 block runs, and the conversion of the two deck-0153 games to replay format (given as an
  equivalent command that reproduces both files byte for byte). The three regression processes were not run as the
  sequential loop in `COMMANDS.md` §9: the file times show that the two Experimental pairs ran at the same time
  (the order does not change their results; `COMMANDS.md` §9).
- **The gaps in the command record listed in the first draft are closed** (smoke run, three load tests, regressions,
  Blitz equivalence). `COMMANDS.md` §11 records the three load-test commands as run, apart from the output redirect,
  which is reconstructed ([R5] §7).
- **Resume:** `sh product-audit/scripts/runFinal.sh` skips finished output files; delete an incomplete output first.
  The regression tool stores finished cases in its `--out` file.
- **On a new host:** follow [H] §7.5. `product-audit/` is not committed to git; commit or copy it first, or unpack
  the package.
- **Readable package:** `sh product-audit/scripts/package.sh` (run after this report was finalised) renders this
  report and its sections into `BENCHMARK_REPORT.html`, copies the lockfile to `product-audit/package-lock.json.copy`
  and builds `engine-audit-2026-10-07.zip` at the repository root.

### 7.3 Corrections and additions to the supporting files

The first draft of this report listed corrections A–C because `ENGINE_MANIFEST.json`, `FIXES.md`, [CSV] and [S] had
not been edited after the runs. **On 2026-10-07, after that draft, A–C were applied to the files**: A in [M]
(`manifestVersion` 2, [F] F16), B in [F] (type legend; F13–F16), C in [CSV] and [S] ([F] F14). The statistics did not
change. The list below is kept as a record of what changed. D (column dictionary) still applies, now with the
`benchmark_revision` column.

**A. Manifest addenda** ([M]) – **applied** in manifest version 2

1. **Undo engine** (`engines[3]`, `blitz-optimal-8-v1@a15df05`). Version 1 gave `search` only as prose; version 2
   adds `searchObject` and `searchSha256`. The full object is in `results/final/undo.json` → `search` (the same in
   [P-Undo] `engine.search`): Latest's search object without `endgameTarget` (auditor comparison: identical keys and
   values otherwise).
   - `searchSha256` = `2fd13ed74e4a2180fa4a58a1461ee91ad4ff739ade6d33c81186c9cd7bec81d2`. Auditor computation: sha256
     of the compact JSON of that object, as `scripts/dumpEngines.ts` does. The same computation reproduces [M]'s
     `d1bbf358…` and `35c6ae6d…` and `engines-head.json`'s `0def6ce4…`; `stress/STRESS.md` line 35 lists the same
     prefix `2fd13ed74e4a2180…` for this engine.
   - `timeModel (ASSUMED)`: 180 s clock, 10 points per second left, 2.0 s per card, 0.5 s per Undo, 0.8 s per
     re-place (`undo.json` → `timeModel`).
   - `evaluator`: `streak-full-v2` used as a labelled fallback; the Blitz-trained `blitz-lin-v1` measured −110 ± 152
     against it and was not promoted (`undo.json` → `evaluator`).
   - `recoveryRule`: undo only if it gains more than 13 points = 1.3 s × 10 points per second (`planUndoRecovery`,
     `src/engine/blitzPlanning.ts` lines 61–73; [R2] §6).
2. **HEAD's Last Gen copy had no entry of its own** in version 1, only a `headEquivalent` string, although it supplied
   Last Gen's replays, the hidden-information test, the stress cases, the server profile, the combined footprint and
   the prototype's Last Gen tier. Version 2 adds the entry `optimal6@HEAD` (engine files byte-identical to
   `a15df05`; run at `5376bd5+dirty`), script name `optimal6`, model `streak-full-v2` (`weightsSha256` `6cad7fd1…`,
   as Last Gen), `searchSha256` `0def6ce4e6e6399e0294f52753d0798d886832ee024a90c435ec36a1bada82ec`
   (`engines-head.json`), bust only. Its search configuration differs from 6c036de's (`d1bbf358…`) only by an
   explicit `endgameSafeOnly: false` (auditor comparison of `engines-head.json` with `engines-lastgen-6c036de.json`).
   Shared engine code differs between the revisions, which changes 1 of 1,000 decks ([F] F7).
3. **Auxiliary model artifacts were not listed** in version 1; version 2 lists them under `auxiliaryModels`. sha256
   of the committed files at `a15df05` (auditor `shasum`; the working tree is identical; neither file is in
   `source-hashes.json`):
   - Perfect-run model `p4s`: `src/strategies/generated/perfectModel.ts`
     `3e9497a1d2091c8adfbda09d64e2ec2b5aa904b892046ea9e4ae1bec0be49d54` (code `src/engine/perfectModel.ts`
     `f660751a92f440bd0821cb83a2d2eb3f1f61b2aa75b14acfd562bce5f0bd042a`). Not decision-relevant: it feeds only an
     information-only reason line in the live engine (`src/engine/strategyEngineV2Live.ts` lines 397–404).
   - Re-ranker `reranker-v1`: `src/strategies/generated/reranker-v1.ts`
     `875b0cbc4084ebf04b3cacfcd3f3e575320aec6abbfa277f1d67dd1accba2fcd` (code `src/engine/reranker.ts`
     `fd0af76ba932fa3bb4adba0083c99d5f256cfbcb0a729390456638ad6a8a6e1b`). Off: no `rerank` key in any tier's search
     configuration ([M], `engines-head.json`, `engines-lastgen-6c036de.json`).
   - Both still ship in the browser bundle (§3.8 item 1).
4. **Wording error (corrected in version 2).** `engines[0].why` called optimal-7 "the branch-only predecessor". The
   same file's `notIncluded[0].why` and survey-versions.md §1 contradicted that. It now reads, in substance:
   "optimal-7 (production on main `d4295d0` → `ea2f27f` for about 13 h, and the immediate predecessor on the branch
   line) is recorded as an alternative, not benchmarked as a tier" (§1.3).

**B. Fix log by type.** `FIXES.md` had no type column. It now has a type legend (I integration, M measurement,
V verification/classification, A analysis, D disclosure) and types for F13–F16; the per-fix types for F1–F12 stay
in this table. **Strategy changes: none.** No engine, rules, model or app file was changed ([F] header; the 14
run-time file hashes, 12 engine, rules and model files and 2 runner scripts, identical before and after the runs,
§5.1).

| # | Type | Short description | Changed a headline score? |
|---|---|---|---|
| F1 | Integration (audit tool) | Deck-check path fixed; independence check re-run | No |
| F2 | Integration (audit tool) | Undo runner called a function with a wrong argument | No |
| F3 | Integration (audit type-check settings) | Type definitions added | No |
| F4 | Measurement | Per-game CPU field invalid inside worker threads; not reported | No |
| F5 | Verification classification (after the run) | 2 Undo games labelled `OK_SCORE_BREAKDOWN_MISRECORDED`, not invalid. **Wording correction:** FIXES says the re-placement completed "here a 21". That fits deck 0287 (400-point gap = a 21). On deck 0985 the 600-point gap matches the five-card award, not a 21 (inference, [R2] §5) | **Yes, 2 games** (revision 2, §5.2) |
| F6 | Measurement incident | Laptop slept; Latest re-run, decision-identical; timings replaced | **Yes, 48 games** (revision 2, §5.2) |
| F7 | Disclosure | Parity copy differs on deck 0153 | No |
| F8 | Integration (audit tool) | Hidden-information partner-deck generator looped; 4 base decks skipped | No |
| F9 | Analysis | Timer-sensitivity formula corrected | No |
| F10 | Analysis | Secondary yes/no tests added and labelled | No |
| F11 | Measurement | Untraced Undo run restarted with 7 threads | No |
| F12 | Integration (audit tool) | Alias for the historical engine name in the regression tool | No |
| F13 (D9; proposed in the first draft, now in [F]) | Analysis | `regressions/investigate.ts`: regression lists widened, `--rollouts 300` and a fixed continuation policy chosen in the tool | No |
| F14 (after the draft) | Verification/classification | Deck-0153 Last Gen game re-played from its historical moves; CSV label corrected; revision field added (D6, C) | No |
| F15 (after the draft) | Verification/classification | Predeclared `applyCard` re-play of the final and smoke Bust replays; saved logs of the scorer's unit tests and the repo's cross-check tests (D8) | No |
| F16 (after the draft) | Disclosure | Manifest addenda applied, manifest version 2 (A) | No |

D8 was a **predeclared step that had not been run** when the report was drafted. It was run after the draft for
52 Card Bust and is logged as F15 (§5.2).

**C. Data-file errata – fixed** ([F] F14). The [CSV] `reference_check` label of the Last Gen row for
`bust-final-0153` (line 155) now reads "OK (historical moves re-played independently)", with `reference_detail`
`reference/verify-parity153.log; reference/appReplay-parity153.json`. [S] `referenceChecked` = 1000 for Last Gen is
now accurate (D6). [CSV] has the column `benchmark_revision` and [S] the field `benchmarkRevision`, both = 2. The
statistics did not change.

**D. [CSV] column dictionary** (from `scripts/analyze.py`; labels as in [S])

| Column(s) | Meaning |
|---|---|
| `benchmark_revision` (first column) | Benchmark revision of the row's numbers: 2 on all 6,000 rows (§5.2) |
| `mode`, `tier`, `engine_id`, `role` | As in §1.3. `role` = evaluation, parity-check or supplementary |
| `revision` | The commit the result file recorded (`6c036de`, or `5376bd5+dirty` for the `a15df05` engine files; §1.3) |
| `deck_id`, `deck_sha256` | Deck and its fingerprint |
| `score` / `headline_score` | Recorded score / the score after the failure rules (0 for a failed game; revision 2) |
| `failure` | exception, timeout or invalid-action; empty in all 6,000 rows |
| `reference_check`, `reference_detail` | Independent-scorer status: OK, OK_RECONSTRUCTED, OK_SCORE_BREAKDOWN_MISRECORDED; for the historical Last Gen "OK (replay of parity copy optimal6@HEAD)" (999 rows, indirect) or "OK (historical moves re-played independently)" (deck 0153; the detail names `reference/verify-parity153.log` and `reference/appReplay-parity153.json`) |
| `busts` … `avoidable_busts` | Game counters (busts, Holds, Undos, recoveries, cards played, completion, Perfect, hand tallies, streaks) |
| `displayed_score_timed` (Undo only) | Board score + time award. **CONDITIONAL** on the ASSUMED time model; excludes engine, network, animation and real input time ([S] "displayedScoreTimed (CONDITIONAL on the assumed time model)") |
| `time_award`, `time_sec` (Undo only) | Points for the simulated seconds left, and the simulated game seconds, both under the ASSUMED model, not measured time |
| `decision_ms_total`, `max_decision_ms` | Engine wall time per game and the slowest single decision, with 7 worker threads under benchmark load ([S] "decisionMsPerGame (wall, under benchmark load)"). **Not server latency** ([F] F4; server figures in §4.4). Latest's values come from the re-timed run ([F] F6) |
| `fallbacks` (bust only) | Internal search fallbacks (a search that could not finish one ply): 0 for all. Not the Experimental-to-Latest fallback |
| `original_max_decision_ms` (Latest only) | The original, sleep-inflated values, kept for disclosure ([F] F6) |

---

## 8. Detailed sections

| Section | Contents |
|---|---|
| [01 – 52 Card Bust results](report/01-bust-results.md) | Full statistics, pairs, secondary tests, earlier repository evidence, equal-budget check with measured CPU, timer |
| [02 – 52 Card Undo results](report/02-undo-results.md) | The Undo engine, recovery on vs off, timed score, recording checks, what Undo reveals, app Undo bugs |
| [03 – Rules validation and hidden information](report/03-validation-hidden-info.md) | Rules with evidence labels, independent scorer, deck independence, hidden-information test, determinism |
| [04 – Regressions and stress cases](report/04-regressions-stress.md) | Failures, the 60 largest-gap cases, deck 0153, 29 stress positions, app Undo checks |
| [05 – Server requirements and concurrency](report/05-server-concurrency.md) | Per-engine cost, combined footprint, all 33 load-test levels, isolation, cache dependence, fallback arm. Unit note: its "MB" are MiB (bytes ÷ 1,048,576, `server/lib/util.ts` line 71); this report writes MiB |
| [06 – Backend privacy and access control](report/06-privacy-access.md) | Browser exposure, what must move server-side, API, the seven backend checks, owner decisions |
| [Hosting estimate](HOSTING_ESTIMATE.md) | Measured inputs, assumptions, scenarios, providers, monthly costs, starting configuration, host verification |
