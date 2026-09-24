# 21 Strategy – README of our chat

A readable record of the whole conversation that built this project: what you asked for, what was done, what
was found, and where everything lives. One session, 19–21 September 2026.

* **Word-for-word version** (everything you typed + every reply the app stored, 171 KB):
  [SESSION-TRANSCRIPT.txt](SESSION-TRANSCRIPT.txt)
* **Technical documentation of the app and all benchmark reports:** [README.md](README.md)
* Not recorded anywhere in these files: tool calls, raw terminal output and internal reasoning.

---

## The short version

| | |
|---|---|
| What we built | A local-only React / TypeScript app that tells you where to put each card of the timed 4-column "21" game (`PLAY C3`, or `HOLD C3 → PLAY C3`), instantly, with no server and no AI calls during play |
| Biggest finding | The real game pays **streak bonuses** – 2nd consecutive scoring card **ON A ROLL +250**, 3rd **ON FIRE +500**. You spotted it from a match you lost 8,100 to 9,650 despite scoring *more* hands. Timing matters as much as scoring |
| Where the engine is now | ONE engine, **Optimal** (`optimal-4` since 21 Sep, evening) = the phase-4 engine with the corrected rules and **no bust filter** – it may bust on purpose when that scores more. It is the only candidate that wins the majority of differing games against every other one; on 10,000 fresh decks: **8,803** average, median 8,900, 48.1 % of games ≥ 9,000, 15.7 % ≥ 10,000, Perfect 75.0 % (history: 8,193 before the streak rule → 8,582 phase 3 → 8,708 phase 4 on the reused test decks; phase 5 added nothing; phase 6's no-bust build `p4safe` scored 53 less on fresh decks) |
| Modes | None any more. SCORE (now Optimal) was best; HIGH-ROLL tied it, SAFE was −169, Classic −265 |
| Still unconfirmed | Whether bonuses stack (assumed highest award only). The 4th consecutive clear was settled in phase 6: **+1,000 (CRAZY RUN)**, from your 11,000 game |
| Run it | `npm run dev` → http://localhost:5173 |

---

## The conversation, turn by turn

### 1 · Build the app (Sep 19, 10:37 AM)

**You asked:** a 46-section specification for a complete local web app: see card → tap value → the app immediately
says C1/C2/C3/C4/HOLD. Deterministic local logic only ("I do NOT want Claude, ChatGPT, or any LLM API making
decisions during gameplay"), decisions under 20 ms, full game state (52 cards, J/Q/K/10 merged, Blackjack Aces,
3 lives, 2 Holds, 21 = +400, 7-7-7 = +600, five-card = +800, five-card 21 = +1,000, perfect deck = +1,000), undo,
corrections, practice mode, a Simulation Lab, a weight tuner, tests, benchmarks, mobile-first UI – and "Do NOT fake
the strategy", report every rule assumption.

**What was done:** the whole V1 app – game engine with a single transition function, a compact integer game model
with a generated column-transition table for speed, a hand-designed board evaluator, a fast engine and an
Expectimax engine (exact remaining-deck probabilities, transposition table, 35 ms cap), simulator + Web Workers,
tuner, replay, results tracker, keyboard input, tests and a latency benchmark.

**Notable along the way:** the weight tuner first found a degenerate setting that hoarded columns (fixed by bounding
two weights); a hand-encoded baseline move was wrong (fixed); latency measured inside the test runner was ~6× too
slow, so the benchmark now runs in a real Node process.

**Result (rules as then assumed, zero streak bonus):** live engine ≈ 1.2 ms per decision; Expectimax d2 averaged
≈ 7,190 with ≈ 78 % perfect runs.

### 2 · "Try again" / "continue" (Sep 19 evening – Sep 20, 12:46 AM)

An automated multi-agent audit of the code failed twice on a session limit; after your "Try again" the 20 findings
were triaged by hand and 15 were fixed. You then hit your usage limit; work resumed when it reset.

### 3 · Phase 2 – make it score as high as possible (Sep 20, 12:46 AM)

**You asked:** act as a game-AI / optimisation researcher: maximise final score (target 9,000) with a learned value
function, adaptive and exact search, policy iteration, SAFE / SCORE / HIGH-ROLL modes, oracle regret analysis,
error mining, strict train / validation / test deck splits, latency budgets (< 25 ms typical, 50 ms ceiling) – and
"DO NOT fake… Do not manipulate simulation results… Do not cherry-pick seeds… report the honest ceiling".

**What was done:** a V2 engine (piecewise-linear value function learned from Monte-Carlo rollouts + iterative-
deepening expectimax with a transposition table and an exact endgame), a training pipeline, paired deck sets
(TRAIN / VALIDATION / TEST, never tuned on TEST), a clairvoyant solver for the ceiling, oracle-regret tooling and
mined regression positions, strategy modes and a results tracker.

**What was found:**

* **SCORE mode beat the old engine by +163.8 ± 6 points/game on 100,000 paired test decks** (7,338 vs 7,175) and
  became the default.
* **The honest ceiling:** with a zero streak bonus even a player who *knows the whole deck order* averages only
  ≈ 8,420. A 9,000 average was mathematically impossible under the rules as configured – so your real 9,000+ games
  had to come from something the rules file did not know about. The report said: the streak rule is the lever.
* Letting the model learn from its own play made it worse; rollouts by the careful V1 heuristic were the best
  training targets. SAFE and HIGH-ROLL offered nothing over SCORE under those rules.

### 4 · "give me the whole session's results… in a text file" (Sep 20, 9:18 AM)

→ [SESSION-TRANSCRIPT.txt](SESSION-TRANSCRIPT.txt) (refreshed again at the end of the chat so it covers everything).

### 5 · "can you run the app" (Sep 20, 9:33 AM)

→ Dev server started at http://localhost:5173 and checked in the browser.

### 6 · Phase 3 – the streak discovery (Sep 20, 10:54 AM)

**You asked:** a major upgrade, *without* rebuilding: you had worked out the real rule from a match (your 8,100
with ≈ +500 streak vs the opponent's 9,650 with ≈ +2,250 streak and **fewer** 21s). New objective: maximise
expected FINAL score including streak bonuses, special hands, STAY usage, completion and the Perfect bonus –
**BUILD → ARM → FIRE**. Requirements included: all scoring constants configurable; streak bonuses as real rewards
*inside* the search tree (not leaf guesses); a chain-readiness model from exact remaining cards that never double
counts a card; adaptive depth; a late-game solver; special hands in chains; STAY searched as a real action; chain
metrics; move explanations (incl. why an immediate 21 is delayed); "DO NOT OVERFIT TO ONE GAME"; an A–F ablation;
paired OLD vs NEW on ≥ 10,000 identical seeds; a regression test for board `6 | 10 | – | –` + Ace where delaying
wins ("Do not hardcode the answer"); validate the scoring model against both observed games; five example seeds;
and "Do not stop after merely writing code… Keep iterating until the implementation works."

**What was done:**

* **Scoring model** – `ON_A_ROLL` formula with a configurable table `[0, 250, 500]`; both observed games reconcile
  to the point (yours: 14 × 21 + one five-card 21 + two 2-chains + perfect = 8,100; opponent: 12 × 21 + two
  five-card hands + 2,250 streak + perfect = 9,650). What the 4th+ score pays cannot be told from those totals, so
  it is a switch (`REPEAT_LAST` assumed).
* **Engine** – the streak bonus is paid in the game's transition function, so every search tree, rollout and
  training target includes it; a chain-readiness model (unique scoring outs, armed / premium / dead lanes, exact
  P(next 1 / 2 / 3 cards all score) with the deck updated after each card); search extensions when a card scores
  at the horizon; a bigger budget in tactical positions; STAY searched at the first reply; new value models trained
  under the real rules; V1 weights re-tuned (7,664 → 7,846).
* **Explanations & UI** – "ON A ROLL +250 / ON FIRE +500" labels, armed lanes / outs / chain probabilities per
  move, "Delays the immediate +400 …: expected final score is N higher", a scoring timeline in Replay, chain
  metrics in the Simulation Lab.
* **The `6 | 10` + Ace test** – the search derives the delayed play by itself; an exact solver confirms it is worth
  exactly +250 in the constructed deck and +244 in expectation in a six-card unknown-order deck; with the old
  belief (no streak bonus) the same search takes the immediate 21.

**Problems hit and fixed:** background jobs were being killed after 10 minutes (long jobs now run detached via
`scripts/detached.ps1`); a worker-termination call crashed Node on Windows (removed); root-move pruning made two
"exact" checks inexact (disabled for oracles); the chain model slowed the Classic engine past its latency test
(optimised: p99 20 ms → 12 ms); saved games from before the change showed `NaN` in the new timeline (fixed).

**Ablation** (3,000 identical validation decks, gain over the OLD engine): streak inside the search **+263** →
retrained value model **+319** → chain features +330 → adaptive depth +346 → strategic STAY +331 → special hands
in chains (the NEW engine) **+343**. Honest reading: knowing the rule inside the tree is the big win; the later
additions are within noise on the average and mainly lift the top end. A policy-iteration model gave no gain and
was not adopted.

**Final – 10,000 identical, untouched test decks:**

| | OLD ENGINE | NEW ENGINE |
|---|---|---|
| Average | 8,193 | **8,582** (+389.6, 95 % CI +366 … +413) |
| Median | 8,350 | **8,750** |
| Perfect % | 73.8 % | **75.2 %** |
| Streak points / game | 858 | **1,341** |
| 2-chains / game | 2.20 | 2.46 |
| 3-chains / game | 0.36 | **0.79** |
| 9k+ % | 23.5 % | **41.3 %** |
| 10k+ % | 1.7 % | 9.0 % |
| Highest score | 11,000 | **11,700** |

The NEW engine does not score more hands (14.45 vs 14.39 per game) – it scores them *together* (isolated scoring
events 61 % → 47 %). It wins 64.6 % of decks and still loses 32.3 %: delaying is a bet on the cards to come.
A 9,000 **average** is not what the decks support with this engine.

**Five decks where NEW beats OLD the most** (both bust-free; best cases, not typical – the median gap is +400):

| Test deck | OLD → NEW | Critical move |
|---|---|---|
| 8350 | 7,500 → 11,300 | Card 49, an Ace: declines Ace-on-10 for 21, plays it on a three-card 8 so **all 3 remaining cards score** → 2,350 points from the last three cards |
| 5364 | 6,850 → 10,550 | Card 43, a 10: declines 10-on-11, opens the empty lane → 4 armed lanes, 7 of the last 9 cards score |
| 5607 | 7,500 → 11,050 | Card 27, a 10: declines Ace + 10, keeps the Ace armed → cards 28–30 score three in a row (1,950) |
| 2159 | 7,500 → 10,800 | Card 7, a 10: OLD cashes its 11 for an isolated +400 and has no armed lane left; NEW builds to 4 armed lanes by card 11 |
| 7198 | 8,500 → 11,700 | Card 43, a 10: plays it on the 8 instead of the 11 so **all 9 remaining cards score** → 3,250 points in four cards |

**Latency:** 28 ms budget (49 ms in tactical positions): mean 20.7 ms, never above 49 ms.
**Biggest remaining leak:** the last 8–10 cards – about 22 points per decision against exact play; solving them
exactly takes ~2 s, far over the 50 ms ceiling. A faster endgame solver is the clearest next step.

### 7 · "run 300 tests runs to see our average score" (Sep 20, 5:00 PM)

300 brand-new decks (test decks #10,000–10,299, never used before), both engines on the same decks:

| | NEW | OLD |
|---|---|---|
| Average | **8,760 ± 117** | 8,225 ± 108 |
| Median | 8,900 | 8,350 |
| Perfect runs | 81.0 % | 74.7 % |
| Games ≥ 9,000 | 48.0 % | 18.7 % |
| Highest / lowest | 11,000 / 5,200 | 11,000 / 3,450 |

A slightly lucky batch – with only 300 games the margin is ± 117, so it agrees with the 10,000-deck figure.
Treat **8,582** as the long-run average.

### 8 · "run the app" (Sep 20, 5:51 PM)

Already running at http://localhost:5173; reset to a fresh game with the new SCORE engine selected.

### 9 · "which one for strategy mode gives the highest score" (Sep 20, 5:54 PM)

All four modes on the same 2,000 test decks (Classic measured on the spot, it had not been re-measured yet):

| Mode | Average | ≥ 9,000 | Perfect runs | vs SCORE |
|---|---|---|---|---|
| **SCORE** | **8,575** | 40.6 % | 75.1 % | — |
| HIGH-ROLL | 8,565 | 40.8 % | 73.4 % | −10 ± 37 (a tie) |
| SAFE | 8,406 | 31.8 % | 70.3 % | −169 ± 44 |
| Classic | 8,310 | 30.3 % | **79.9 %** | −265 ± 59 |

**Use SCORE.** Classic is the most cautious (most perfect runs) but earns less from streaks; SAFE does not deliver
a better worst case; HIGH-ROLL does not produce more 10k games.

### 10 · "now give me a readme file of our chat" (Sep 20, 7:07 PM)

This file, plus a refreshed [SESSION-TRANSCRIPT.txt](SESSION-TRANSCRIPT.txt).

### 11 · "for holding cards, make it more visible – I keep accidentally placing when I'm supposed to hold"

**The cause:** a Hold recommendation was actually *quieter* than a normal one – the "HOLD C3" text was smaller than
"PLAY C3", and when the hold column was also the play column (the usual case) the board showed the ordinary green
"▼ PLAY" column with no hold marker at all.

**Now, whenever the engine says Hold:**

* the recommendation panel turns into a striped, pulsing orange warning with a solid orange block:
  **✋ STOP · DON'T PLACE YET — ① HOLD C3**, then **② THEN PLAY C3** underneath;
* the column to hold turns orange (it no longer looks like a normal green play column), pulses, carries an orange
  **✋ HOLD FIRST** band across it, and the tags read **① HOLD** / **② PLAY**;
* an orange frame pulses around the whole screen until the next card, so it is visible even in peripheral vision;
* with *Sound / haptic feedback* switched on (Menu ☰) a Hold gives a long triple buzz and a lower, longer tone –
  different from every other cue.

Checked in the browser at phone size (375 px) and desktop; normal plays look exactly as before.

### 12 · Phase 4 – "find every remaining legitimate way to increase expected final score" (Sep 20, evening)

**You asked:** a 30-part brief: a fast EXACT endgame solver (highest priority), tablebase / memo, long-chain
modelling, the unverified 4th+ streak bonus as switchable hypotheses, a DYNAMIC mode, a dedicated STAY study,
special hands inside chains, regret mining, targeted learning, search profiling and speed, latency-aware budgets,
root-move confidence, a calibrated Perfect-bonus probability, board capacity, terminal-deck planning, new metrics,
an ablation where **every upgrade has to earn its place**, strict train / validation / test separation, low-score
protection, replay comparison against an oracle, and an honest final report ("If a stronger engine reaches 8,650
only, report that honestly").

**What was found first (before changing anything):** the old "exact endgame" was the generic search run to the end
of the deck. A CPU profile showed **55 % of its time was value-model work an exact solve never needs**, 24 of 40 real
10-card positions did not finish in 6 s – and checking it against brute force exposed a **real bug in the phase-3
search**: node values were absolute while the transposition key ignored the banked score, so with streak bonuses
two paths could share a wrong value (56–80 % of small test positions had a wrong value, up to 8 % a worse move).

**What was built and kept** (each validated alone on paired validation decks):

| change | effect |
|---|---|
| search values made relative (the bug fix) | +17 |
| **exact endgame solver** for the last 10 cards – lane symmetry, column equivalence classes, reduced streak, dominated-STAY pruning, persistent memo; verified on 15,600 positions × 12 rule variants against brute force with 0 mismatches; 8 cards in 7 ms, 10 cards pre-solved while you place the card ("pondering") | +77 … +103 · endgame regret 74 → 2.7 points/game |
| **provably dominated STAY moves removed** from the normal search (a STAY has no effect until a card goes to the emptied lane, so "STAY one lane, play another" can always wait) – this came out of the STAY study: STAY decisions were 3.5 % of endgame decisions but 25 % of the regret | +63 |
| **root confidence** (calibrated on 1,628 decisions: a lead > 300 after depth 1 was never overturned): obvious moves stop early, only close contenders are searched deeper, close decisions get the full budget | +28, average latency 20.7 → 11.2 ms |

**What was built, measured and rejected:** long-chain features (±0), board-capacity features (+12, not
significant, slower), refitting the late value phases on exact labels (−15), two-ply strategic STAY (+12 n.s.),
and the **DYNAMIC mode** – 8 regime/expert hybrids, 7 significantly *worse* than SCORE alone, 1 noise.

**Also added:** 4th+ streak hypotheses A–D as one-line configuration plus an in-app "★ 4th score in a row – what
bonus does the real game show?" prompt; a calibrated Perfect-bonus probability (error 1.2 pp) shown in the
explanation; an "exact endgame check" in Replay (your move vs the engine vs the provably best move); the plan for
the next card in the debug panel; new metrics everywhere (P1/P5 … P99, 4- and 5+-chains, streak bonus per hand
type, STAY timing); the oracle-gap tool.

**Final result** – frozen parameters, 10,000 test decks identical to the phase-3 benchmark:

| | phase 3 | **phase 4** |
|---|---|---|
| Average | 8,582 | **8,708** (+125.4, 95 % CI +107 … +144) |
| Median | 8,750 | **8,850** |
| ≥ 9,000 / ≥ 9,500 / ≥ 10,000 | 41.3 / 22.5 / 9.0 % | **46.8 / 27.6 / 11.9 %** |
| Perfect runs | 75.2 % | 75.3 % |
| P5 / P10 (bad games) | 6,600 / 7,050 | 6,750 / 7,200 |
| Live decision time | mean 20.7 ms | **mean 11.2 ms**, max 49 ms |

Fresh validation decks agree (+129.5). 8,700 reached; 8,800 not – the endgame is now exact, ≈ 47 points per game of
measurable search-depth regret remain, and the rest needs a better value model (the phase-5 question).

### 13 · "run whatever in the background so we can speed this up" · "do you need me for anything else"

All long jobs were queued back-to-back in detached processes (`scripts/queue*.cmd`) while code and docs were
written in between. Nothing else was needed from you.

### 14 · "push the finished project to GitHub automatically"

Git was installed, the GitHub CLI was not: it was installed with winget, you approved the browser login once, and
the finished project was pushed to a new **private** repository (URL, branch and commit are in the final chat
message). `.gitignore` excludes dependencies, build output, caches, logs, profiler dumps, `.env` files, keys and
other secrets; a secrets scan of the tracked files found nothing.

### 15 · Phase 5 – "one engine, called Optimal" (Sep 21, afternoon)

**You asked:** one production strategy called "Optimal" (a product name, not a claim that the game is solved) that
maximises expected FINAL score; remove every user-facing strategy / engine / depth / budget choice; freeze and
reproduce the phase-4 baseline; verify the rules before optimising against them; try a small non-linear value
model and better training targets; use idle time for deeper search where it earns points; prove any gain on
≥ 10,000 fresh paired decks at equal realistic compute; and if nothing beats phase 4, ship phase 4.

**What happened:**

* A read-only audit (six parallel reviewers) came first. It found no bug in the phase-4 engine's results (its
  numbers reproduce bit for bit), but several things worth knowing: a streak can never exceed 4 cards under these
  rules, so the whole unverified streak question is the 4th bonus; "no time effect" was an unlisted assumption;
  the phase-4 "oracle gap" reference was only about one ply deeper than the engine; every latency figure came
  from the old Windows desktop; the input path had no guard against an engine exception; the settings loader
  could wipe every setting.
* **One strategy:** the strategy/engine/depth/budget/weights controls are gone; the menu shows "Optimal";
  old saved settings migrate (checked in the browser); old results show as "Legacy"; the Simulation Lab is
  developer tooling behind the debug toggle; a card can no longer be dropped by an engine error.
* **Value model:** 10,500 games of the phase-4 engine as teacher (416,872 positions, 102,555 of them with exact
  endgame values) → a refitted linear model and a small neural network. Both fit much better – and both play
  **worse** (−90 and −107 points on paired validation decks): trained on the teacher's own games, they learn
  that lives and STAYs are cheaper than they are. Lower prediction error was not stronger play.
* **Search:** pre-searching every decision in the background with 4 × the nodes gave **+8 points (not
  significant)**. Root pruning was re-checked after the model change and kept.
* **So "Optimal" makes exactly the phase-4 decisions.** What is new is how they arrive: the next decision is
  pre-searched in a Web Worker while you place the card, with exactly the benchmarked phase-4 search – the answer
  is instant and identical to the benchmark on any device (a slow phone no longer searches less).
* A 10,000-deck final test was **stopped at ≈ 64 % at your request**: since Optimal makes exactly the phase-4
  decisions (identical scores on 200 fresh test decks), it could only have re-measured the baseline. The idle-
  machine latency measurements were cancelled with it. Your goal is a consistently high score: nothing in phase 5
  raised the floor (P5 / P10), and the lowest games turn out to be decks with forced busts, not worse decisions.

### 16 · Phase 6 – "safety first", the 11,000 game, 1,000 fresh decks (Sep 21, evening)

**You asked** (with `CLAUDE-SAFE-SCORE-1000-TESTS.md`): prioritise avoiding busts, use STAYs intelligently and
maximise score within that; keep one strategy called Optimal; first reproduce your recorded 11,000 game exactly;
then compare the improved engine with the current one on the same 1,000 fresh random decks, with no access to
future cards; report scores, Perfect rates, bust rates, low scores and the safety-versus-score trade-off; keep the
strongest validated policy.

**What happened:**

* **Rule fix:** your 11,000 game showed the 4th consecutive clear pays **+1,000 (CRAZY RUN)**, not +500. With it
  the game replays to exactly 11,000 and hits all nine checkpoints (10,500 under the old rule). It is now a
  regression test (`regressions/human/human-11000.json`).
* **Safety-first engine (`sf`):** never an avoidable bust (also on fallback paths), −3,000 points per expected
  further bust inside the search and the exact endgame, a "no further bust" estimate at the search leaves,
  tie-breaks that keep a STAY and safe landing spots. Same thinking time as before.
* **Your deck, played by the engines** (current card + unseen counts only): previous 8,350, filter-only 8,350,
  safety-first 7,900 – all Perfect, none near your 11,000.
* **1,000 fresh decks, all 1,000 pairs completed:** Perfect 75.7 % → **81.0 %**, busts per game 0.386 → **0.245**,
  avoidable busts 198 → **0**; average 8,766 → **8,645 (−121)**, worst 10 % 6,485 → 6,068, ≥ 9,000 47.1 % → 41.8 %.
  A real trade-off: safer, not higher. It was promoted because the criteria written before the final run put
  safety first; Optimal is now `sf`.
* Full report: `sim-results/safe1000/REPORT.md`. Not committed.

### 17 · "did we benefit?" · "which is most likely to win" · "make the best engine that doesn't bust the main engine"

* **Benefit, honestly:** the real score gains came in phases 2–4 (8,193 → 8,582 → 8,708 on the same test decks).
  Phase 5 added nothing to the score; phase 6 fixed the scoring rule, added the 11,000 regression test and a fair
  1,000-deck test, and traded points for safety.
* **Most likely to win a deck:** the previous engine had the top score on the most decks (561 of 1,000, ties
  included) and beat the safety-first engine 484 to 402 head to head – but it busts on purpose (198 avoidable busts).
* **The switch:** of the two engines that never take an avoidable bust, the filter-only one (`p4safe`) scores more
  (8,724 vs 8,645, 9,000+ in 47.1 % vs 41.8 %, 474 wins to 407) and busts a little more (0.295 vs 0.245 forced busts
  per game). **Optimal now runs `p4safe`** (`optimal-3`). Report section 10. Not committed.

---

### 18 · "pull the latest stuff from the github files, and compare everything" (Sep 21, 6:20 PM, Windows PC)

The GitHub `main` branch was 2 commits ahead of the PC (phases 5–6 from the MacBook, merged as pull request #1). The PC
had no local changes, so it was a clean fast-forward to `9f52ce2`. On the PC: 301 tests pass, the build passes, the
recorded human game replays to exactly 11,000, and the app shows the new single "Optimal" engine.

The phase-6 report itself asked for a fresh-deck confirmation (its engine was picked after the final test), so four
engines were run on 2,000 decks no phase had used: the no-bust Optimal (`p4safe`) was confirmed as the better of the
two no-bust engines (+120 vs safety-first, now significant), but it scored **53 points per game less** than the same
engine without the no-bust rule, and its worst games were worse.

### 19 · "choose the actual best one that wins the majority of the time" (Sep 21, 7:00 PM)

* Round robin on those 2,000 decks: two engines win the majority against everything else – the phase-4 engine as it
  was (planning with the old +500 4th clear) and the same engine with the corrected rules.
* A value model retrained under the corrected rule did not help (402 : 401).
* **Predeclared final on 10,000 brand-new decks:** the corrected-rules engine won **755 : 704** of the games that
  differed, **+8.6 points per game (95 % CI +1.9 … +15.3)** – practically equal, but a real edge, and it plans with
  the true scoring.
* **Shipped as `optimal-4`:** 8,803 average on those decks, 48.1 % ≥ 9,000. The price vs the no-bust build: 0.39
  instead of 0.31 busts per game, ≈ 1.8 pp fewer Perfect runs. Tests, docs and the results tracker were updated;
  games recorded with the earlier builds show as "Legacy · Optimal (no-bust build)".

## Turn 21 — "implement replay history, downloads and measured engine improvements" (2026-09-23)

You sent `CLAUDE-REPLAY-ENGINE-UPGRADE.md`. **The package it refers to was not included** – only the brief
itself was in Downloads, no `fixtures/observed-game.json`, no `reference-continuations.json`, no
`game-replay-analysis.md`, no `reference/` scripts. Everything that does not depend on that fixture was
built; the fixture-dependent parts (reproducing your 7,500 game and the three hindsight continuations)
are still waiting for those files.

**Shipped:** every game is now saved automatically with its complete replay, a History screen with
per-game *Open replay* / *Download replay* / *Delete*, and one *Download all* button that produces a single
ZIP (manifest + CSV + one JSON per game + README). One versioned schema (`src/replay/schema.ts`) is shared
by recording, history, export and the replay screen. Saving is off the input path, "Saved" is only shown
once the IndexedDB transaction has committed, and a storage failure keeps the replay downloadable instead
of claiming success.

**A real bug was found by running it, not by testing it:** pressing NEW GAME the instant a deck ended and
entering cards immediately lost the finished game, because the write queue coalesced "newest wins" across
different games while the first write was still waiting for the database handle. The queue is now per game;
there is a regression test for exactly that sequence.

**Engine study (part D):** three configuration candidates were screened on 100 fresh paired decks, and the
only one that was not clearly worse went to a predeclared 1,000-deck final. Result: **−12.4 points per game
(95 % CI −26.0 … +1.2)**, 95 % of games identical. **Nothing was promoted – optimal-4 stays.** The
risk-aware tie-break repeated phase 6's trade almost exactly: fewer busts (0.31 vs 0.50) and more Perfect
runs (+7 pp) for about 61 points per game. Criteria were written down before the runs
(`sim-results/replay-phase7/ACCEPTANCE.md`), the numbers are in `REPORT.md` beside it.

### Review findings for the phase-7 history work — FIXED (2026-09-24, not committed)

All seven findings above were fixed on branch `phase7-history-fixes`, each with a regression test that failed
before its fix (`src/tests/replayFindings.test.ts`). Two further adversarial review rounds of the fixes found
more (lost-card races around reloads, two tabs, deletion, stuck statuses); those were fixed too, and every one
of the 12 round-3 findings has its own test, checked by reverting its fix and watching the test fail
("mutation check": 12 of 12 fail). The test for round-3 finding #3 exposed one more bug, fixed the same day:
NEW GAME pressed while a restored copy was still being read back archived an untouched copy as a phantom record.

In short, the recorder now: never writes before the stored copy has been read back; guards every write
(compare-and-set on the stored revision, so a stale tab cannot roll a newer record back); keeps a per-tab
mark so a reload can tell its own board from another tab's; keeps practice games practice; lists unreadable rows
in the archive manifest; records the risk of the move actually applied (and the engine's own decision again after
tapping back to its column); resets per-game counters; deletes the record when a game is undone to empty; keeps
a game deleted from History deleted without silencing a copy that branched from it; never shows "Saved" for a
change that is not stored yet; keeps an earlier game whose copy could not be read listed, downloadable and
retryable after NEW GAME; and flushes the reload session before each history write.

Still a product decision, not a bug: the manually typed real scores (Results screen) and the engine-calculated
history stay separate; there is no per-game "what the real table said" field yet.

## Turn 22 — "run an automated engine-improvement campaign" (2026-09-24)

You asked for a predeclared, resumable campaign: minimum average 8,750, stretch 9,500, no deliberate busts, no rule
changes, paired fresh decks, one untouched final test, 6-hour budget, honest reporting. It is built
(`scripts/campaign/`), it ran, and the full report is **`sim-results/campaign/REPORT.md`**.

* **Result: nothing was promoted, and the app keeps Optimal = `optimal-4`.** Three rounds, each one focused change on
  the no-deliberate-bust engine:
  1. the rule enforced inside the look-ahead too: −53 vs the current engine
  2. 4 × search nodes: +23, not significant
  3. every STAY searched 2 plies deep: +8, not significant

  The plateau rule stopped tuning after round 3.
* **Final test** (1,000 decks generated after the freeze, run once): frozen no-bust candidate 8,788 vs current engine
  8,775, **+13.8 (95 % CI −46.9 … +76.9), a tie**. The candidate made 0 deliberate busts vs 188, averaged 0.31 busts
  per game vs 0.42, had 75.9 % bust-free games vs 73.2 %, and lost 5 games to the 3rd bust vs 12. It was lower in the
  weak tail (P10 7,095 vs 7,195) and used more compute: 4.5 × on average, 6 × at p95 (0.6 s per move on this Mac).
  On the same 1,000 validation decks, 4 × the search nodes changed nothing; the round-to-round swings came mostly from
  which development decks were drawn.
* **Targets:**
  * 8,750 reached on the final decks, but not statistically supported (the current engine also averages 8,775 there)
  * 9,500 not reached
  * the 95 % bust-free target was far off for every engine tried (73–78 %)
* **Checks:**
  * the round-3 and final candidate games (3,000) were replayed through the app's game engine with 0 problems; rounds
    1–2 relied on the 400-game rules check
  * the leakage check found 0 differences, endgame included. It ran on the frozen candidate only after the final (the
    pre-final check hit the current engine by mistake)
  * determinism: both final runs re-played from scratch reproduce 1,000 of 1,000 games (every move identical for the
    candidate), and the reused validation run of the current engine reproduced 1,000 of 1,000 under the changed code
  * two independent adversarial reviews of the tooling and the history code: 23 findings, all fixed
* **Incidents:** the Mac slept for an hour with the lid closed during round 3 (scores unaffected), and the final ran
  on a nearly empty battery (latency figures from a slower machine). Both are noted in the checkpoint.
* ZIP with all 1,000 final replays, CSV, timing, failure cases and decks:
  `sim-results/campaign/21-campaign-final-2026-09-24.zip`.
* Tests: 443 passed (+1 expected fail); build passes. Nothing is committed.

## What is still open

1. **4th consecutive score** – settled in phase 6: +1,000 (CRAZY RUN), seen in your 11,000 game. The value model
   was fitted under the old +500 and has not been retrained; the search and the exact endgame pay +1,000 exactly.
   Retraining under the corrected rule is the obvious next experiment.
2. **Stacking** – assumed highest award only (7-7-7 = 600, not 600 + 400).
3. **Endgame** – solved exactly since phase 4. Phase 5 showed that more search in the middle game adds almost
   nothing with this value model, and that the obvious ways to improve the value model (refit on the engine's own
   games, a small neural network) make play worse. A better value model needs training data that covers the
   positions the engine avoids (off-policy), not just more of the positions it plays.
4. The phase-5 and phase-6 work is **not committed**: it is in the working tree, for you to review and commit.
5. The word-for-word transcript stays local only (it is git-ignored on purpose).

## Where things are

| You want… | Look at |
|---|---|
| To play | `npm run dev` → http://localhost:5173 (Menu ☰ → Replay with scoring timeline, Results; the Simulation Lab appears with the developer toggle) |
| The rules and every scoring constant | `src/config/gameRules.ts` |
| What powers "Optimal" (one switch point) | `src/config/optimalEngine.ts` |
| The engines | `src/engine/` – `strategyEngineV2.ts` (search), `chainReadiness.ts`, `features.ts`, `valueModel.ts`, `boardEvaluator.ts` (Classic) |
| The trained models (with provenance) | `src/strategies/generated/` |
| Benchmark results, per-deck scores | `sim-results/paired/` (start with `final-test-10k.json`) |
| To re-run OLD vs NEW | `npx tsx scripts/pairedBenchmark.ts --engines old,new --set test --games 10000` |
| To replay one simulated game | `npx tsx scripts/timeline.ts --engine new --set test --index 8350 --all` |
| The example decks | `npx tsx scripts/examples.ts --from sim-results/paired/final-test-10k.json` |
| To check the scoring model against your real games | `npx tsx scripts/reconcile.ts` |
| Tests | `npm test` |
| Phase-5 lab notebook (every run, every verdict) | `sim-results/optimal/NOTES.md` |
| Phase-6 report (safety first, 1,000 fresh decks, your 11,000 game) | `sim-results/safe1000/REPORT.md` |
| Engine-improvement campaign (plan, rounds, final test, ZIP) | `sim-results/campaign/REPORT.md` · `npx tsx scripts/campaign/campaign.ts status` |
