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
| Where the engine is now (28 Sep) | **Optimal `optimal-8`**: never busts on purpose (every path, including the exact endgame), plays the last 12 cards for a 9,000+ finish too. 1,000 fresh decks: 8,835 average, 52.0 % ≥ 9,000, Perfect 78.1 %, 0 avoidable busts – `sim-results/safe-streak-phase14/REPORT.md` |
| Before that | ONE engine, **Optimal** (`optimal-4` since 21 Sep, evening) = the phase-4 engine with the corrected rules and **no bust filter** – it may bust on purpose when that scores more. It is the only candidate that wins the majority of differing games against every other one; on 10,000 fresh decks: **8,803** average, median 8,900, 48.1 % of games ≥ 9,000, 15.7 % ≥ 10,000, Perfect 75.0 % (history: 8,193 before the streak rule → 8,582 phase 3 → 8,708 phase 4 on the reused test decks; phase 5 added nothing; phase 6's no-bust build `p4safe` scored 53 less on fresh decks) |
| Modes | None any more. SCORE (now Optimal) was best; HIGH-ROLL tied it, SAFE was −169, Classic −265 |
| Still unconfirmed | Whether bonuses stack (assumed highest award only). The 4th consecutive clear was settled in phase 6: **+1,000 (CRAZY RUN)**, from your 11,000 game |
| Run it | `npm run app` → http://localhost:5173 (history kept on disk, see docs/history-persistence) |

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

### The review findings from that hand-off are now FIXED (2026-09-24)

The adversarial review that was running when the work paused reported nine issues. One was refuted on
inspection; the rest are fixed, each with a regression test in `src/tests/replayHistory.test.ts` that
fails against the previous code.

| What was wrong | What happens now |
|---|---|
| A failed save could be written back later over a GOOD record – rolling a 2-move ABANDONED record back to a stale 1-move one, or resurrecting a deleted game | Only the game being recorded right now is ever written (`buildActive`); the failed copy is kept for download and retry only |
| After a refresh, the idle save could beat the database read and wipe the stored decisions, journal and correction count – while the UI said "Saved to History" | `adopt()` saves only after hydration has settled |
| Two tabs on one profile: the tab that was behind could overwrite the newer record and delete moves | Before writing, a record that is AHEAD of ours is never replaced; the status says the game is open in another tab |
| Leaving practice mode relabelled the practice game in progress as a real one, so practice hands entered the real averages | `setSource` only decides the NEXT game; a game keeps the source it started with |
| Deleting a game while its write was in flight brought it back | Deleted ids are remembered and re-checked after every await, and the game on screen cannot be deleted at all (the row says so) |
| A write's result was attributed to whichever game was active when it finished | The result is attributed to the game that was written, re-checked after the transaction |
| The game-over sheet could still read "Saved to History" while the last card was only queued | A queued change publishes "saving" immediately |
| `engineErrors` was never reset, so later records inherited earlier games' count | Reset with the rest of the per-game state |
| Undoing back to an empty board left an orphan IN_PROGRESS record | The record is removed – nothing was played |
| A finished game was labelled "in progress" beside "finished · out of lives" | It reads "on screen" |

REFUTED and deliberately not "fixed": corrupt stored rows never reaching the export's omitted list. The
app has exactly one writer and it cannot produce a row that `normaliseReplay` rejects, so the omission
machinery has nothing to report; unreadable rows are now logged to the console for the day that changes.

Checks after the fixes: 394 tests + 1 expected fail across 26 files, typecheck and build clean, and the
flows were driven again in the browser (NEW GAME archives the outgoing game, undo-to-empty removes the
record and clears the active marker, the live row cannot be deleted).

## Turn 22 — "get 9,000+ while keeping streaks and not busting" (2026-09-25)

You sent `21-Streak-Engine-Research.md`. Its central claim checked out against the code: production was
busting **0.20 times per game avoidably** — a safe move existed and the search took the bust anyway — and
the only no-avoidable-bust guard in the app protected the fallback engine, which never runs.

**What shipped: `optimal-5`.** The no-avoidable-bust rule now applies on the input path, in the
background pre-search, and — this is the part that mattered — **inside the search tree**, so the engine
no longer plans lines that depend on a bust it would refuse when the position actually arrives. The
phase-6 attempt applied the rule at the root only and cost 53 points/game; applied consistently it scored
13 points/game better than that on screening, and on the 1,000-deck final:

| On 1,000 fresh decks | optimal-4 | optimal-5 |
|---|---:|---:|
| Average | 8,813 | 8,789 (−24.9, 95 % CI −68 … +18) |
| Avoidable busts / game | 0.20 | **0.00** |
| Busts / game | 0.39 | 0.29 |
| Perfect (no-bust) decks | 75.2 % | **78.2 %** |
| Decks completed | 98.6 % | **99.2 %** |
| Games ≥ 9,000 | 46.7 % | 46.4 % |

The score difference cannot be told apart from zero at this sample size; the safety gain is clear.
Live latency is unchanged: p50 0.07 ms, p95 0.25 ms, p99 1.9 ms, 94 % of decisions answered from the
background pre-search.

**What did NOT work, reported rather than buried:** pricing busts at 250 points (−29.7 on screening),
and a safe tie-break alone, which looked like +12.3 on 300 decks and came back −21.5 on 1,000 — noise.
**No engine tried in phases 4–8 has moved the AVERAGE to 9,000**; ~8,800 with 9,000+ in about 46 % of
games is where this engine sits. The README now has a "How 9,000+ games are actually won" section with
the rule-derived reasons (streak maths, the four-clear ceiling, flexible finishers, the tens problem).

## Turn 23 — "use all the cards": test all three ideas (2026-09-26)

Measured first: the engine already scores ~44.5 of 52 cards; ~7 go unused, mostly structurally (STAYs,
lanes mid-build when the deck ends, the odd bust). Then all three ideas, criteria written first, screened on
300 fresh decks and finalised on 1,000 more:

| | 1,000-deck paired result | verdict |
|---|---|---|
| five-card sink shaping | +0.8 (CI −30.7 … +32.4) — screening's +33 did not replicate | dropped |
| choice-aware chain readiness | −9.3 (CI −36.4 … +17.9) — correct and cheap, but the model was fitted to the old numbers | dropped |
| **exact endgame from 12 cards** | **+20.0 (CI +7.3 … +32.7)**, 72 : 38 on games that differed, replicated (+18.8 in screening) | **shipped as optimal-6** |
| all three combined | +11.3 (CI −25.8 … +48.5) | dropped |

Shipping the endgame change needed one fix found by measuring the live app: the background worker has to keep
pre-searching positions with 11–12 cards left, or unfinished solves fall to a weaker synchronous search. With
that, decisions still stay inside the designed budget (worst case 37 ms vs 35 ms before; p99 29.5 ms).
Card usage did not move for any idea — the points are in grouping cards into consecutive clears, not in using
more of them. Report: sim-results/cardflow-phase9/REPORT.md.

## Turn 24 — five-card chase, "use all 52 cards", and a 26-engine tournament (2026-09-26, cloud session)

*You:* **"think of a bunch of ideas to get a very high score… what if we only got 5 card 21's… run 300 games"**
→ Phase 10. The engine was told five-card hands were worth more (or short 21s less, or nothing) and played 300
paired decks. Every version lost: −160 to −740 points/game; refusing short 21s altogether averaged ~2,000 (all
lives lost in every game). A deck can hold at most five five-card hands, and the tens need short 21s.
`sim-results/fivecard-phase10/REPORT.md`

*You:* **"think really hard, the best mathematical way… to use all 52 cards and leave no cards on the table"**
→ Phase 11, built and adversarially reviewed by a 12-agent workflow. Prediction is exactly card counting (a fair
shuffle leaves nothing else); the best play is the Bellman equation, solved exactly for the last 12 cards (from
52 it would take ~13 CPU-years). A game that scores all 52 cards has exactly one shape (fifteen 3-card 21s +
Ace-ten + a five-card 14); even with the whole order known only ~24 % of decks allow it; the engine never did
it. Rewarding card use made the engine use 0.4 more cards and score less. `sim-results/fullclear-phase11/REPORT.md`

*You:* **"test a bunch of engines and strategys and give me the best one out of all"**
→ Tournament: 26 engines on the same 300 decks, top 3 to a 1,000-deck final on fresh decks, rules committed
before any result. Winner by average: `p4open` (production without the no-avoidable-bust rule), 8,814 vs 8,765,
+48.9 (95 % CI +7.9 … +89.9), fewer bad games, but 3 pp fewer Perfect decks and deliberate late busts. It does not
pass the pre-declared bar, so it was put to you as a score-vs-no-bust choice.
`sim-results/tournament/REPORT.md`

*You:* **"So what do you think now, what was the best engine and the one with a high win rate"** → `p4open`: it wins
57 % of the decks that differ against production, 66–68 % against the other finalists, and has fewer bad games;
recommended. **"Give me full detailed analytics"** → the threshold table (≥ 9,000 ≈ 50 %, ≥ 10,000 ≈ 16 %, under
6,000 1.1 % vs 2.6 %), score composition, hands, busts, card flow. **"make a simulator test for players that use
Triumph"** → a 10-level opponent ladder on 500 decks (`sim-results/triumph/head-to-head.md`): we beat a novice
99.6 %, a player who slips on 5 % of cards 69 %, a strong engine 50 % (17 % ties), a near-perfect player 50/50;
against a fixed opponent score: 8,000 → 77 %, 9,000 → 50 %, 10,000 → 15 %.

*You:* **"also with the new engine, update our app and run it"** → production is now **optimal-7** = the tournament
winner (rule off; `src/engine/strategyEngineV2.ts` OPEN_STREAK, `src/config/optimalEngine.ts`); the bust explanation
tells the truth about deliberate busts; the rule-on build stays as benchmark engine `optimal6`; seven full decks
were played in Chromium against the dev server with no errors.

*You:* **"knowing all the cards in the deck, think of the best way to get the highest score with all 52 cards… then
mathematically figure out how we can get the highest score by making great setups"** → Phase 12 (three tracks, each
adversarially reviewed). The dream game is **15,650** — 18 clears in four chains of four plus a pair, one card stranded
on purpose, no Hold, no bust; all 52 cards scored caps at 15,400 and five-card 21s only lower it. Perfect foresight
of a real deck's order: 13,148 average, 4,358 above the engine, 87 % of it chains of four. Exact setup mathematics
(ten-lanes 32 %, short lanes 8 %, finishers 100 %; chain-of-four odds per board; keep the sure lane for last) and the
engine's measured behaviour on 215 decks. `sim-results/dream/REPORT.md`.

*You:* **"Knowing this, do you think we can make an engine better"** → only the value model has real upside (retrain
on foresight labels, exact chain-odds features); +50–150 plausible, a step change is not. **"Is it even possible to
… get a high score no matter the deck"** → no: the deck caps every game (foresight itself ranges 11,900–14,050);
organisation buys the floor (99 % above 5,000), not the ceiling. **"what is our win rate"** → the opponent-ladder
table. **"add this to the app … track our win and loss rate"** → opponent score on the game-over screen, W–L–T
record in Results. **43 real games from your Notes** → 19–22–2 (44 %), your average 8,547 vs opponents 8,559 —
strong opponents; six games under 7,000 are the whole gap. Results can now import a pasted list.

*You:* **"build another engine on the side that tracks our game, wins, … what we could've made with better
decisions … runs practice games on the side"** → the **Coach** view (two builders in parallel): per recorded game
the engine line on the same deck, the exact perfect-foresight ceiling, the priced deviations and the exact last-10
loss; aggregates; challenger engines practising on fresh decks paired against production and replaying your decks,
with a ledger that says when a lead is decisive. Checked in Chromium end to end (502 tests, build clean).

## Turn 25 — "back track, update the engine to the previous one" · "git pull and update" (2026-09-27)

Production is **optimal-6 again**: the no-avoidable-bust rule back on at every ply, 12-card exact endgame
unchanged. Nothing new had reached `main`; the new work (Coach, win/loss record, results import, phase-12
research) was on the other session's branch together with the optimal-7 switch, so `main` was fast-forwarded
onto that branch and the engine flipped back surgically:

- `OPTIMAL_LIVE_SEARCH` / `OPTIMAL_PONDER_SEARCH` spread SAFE_STREAK again; `OPEN_STREAK` stays as the research
  configuration; id `optimal-6`, description and simulated distribution restored; games recorded as `optimal-7`
  show as "Legacy · Optimal (tournament build, deliberate busts)".
- The Coach's first challenger was "the previous engine (no-bust)" — meaningless once that IS production — so it is
  now **"Allow deliberate busts"** (= `p4open`, the tournament build). Practice results saved under the old
  challenger id are dropped by the ledger's normaliser; none existed on this machine.
- Tests that pinned optimal-7 (safetyFirst, ponder identity, coach engine reproduction) pin optimal-6 again.

## Turn 26 — "figure out why this opponent always wins with a higher score" (2026-09-27)

Five of our replays plus five screen recordings of the opponent playing the same decks (`Vids card/`). The recordings
were transcribed frame by frame (ffmpeg, 8 fps), verified against every on-screen score and replayed through the engine
(`scripts/opponentReplay.ts`); the report is `sim-results/opponent/REPORT.md`, criteria in `ACCEPTANCE.md` (written
before the 400-deck run).

- **Head-to-head:** he won 5–0, 9,500 vs 8,890. Same STAYs, no avoidable busts; more scoring cards (76 vs 72) and more
  streak points (9,500 vs 8,250).
- **Endgame:** exact solver – he left 0 points on the table in all five; our LIVE games left 75 (v2) and 56 (v3), because
  at 12/11 cards the decision came from the pre-search (the main-thread exact pre-solve did not finish at his 1.3–2.5 s
  pace). Fixed on branch `phase13-live` (merged): the ponder worker pre-solves the exact endgame
  (`OPTIMAL_WORKER_SEARCH`, 2.5 M states per position); the input path takes it as EXACT. Live latency (20 games, 1.5 s per card): exact-solver decisions in the window 178/228 → 189/228, no synchronous fallbacks, p99 29.5 ms, max 29.6 ms.
- **Middle game:** paired causal rollouts (`scripts/opponentRollout.ts`, 1,000 per divergence, same continuations for
  both boards) – his 36 divergent moves are worth +1,033 ± 200 over five games in expectation (+2,400 on the real orders).
  Pattern: he values low four-card lanes (12 / 18 of four cards) as assets and takes 21s when offered; our value model
  prefers T-catchers and chain set-ups there. Deeper search does not reproduce his moves; the 160k-node evaluation sides with him at 4 of the 11 (partly depth, mostly evaluation).
- **Likeness:** production agrees with him on 222/260 decisions (95/110 in the middle game); the best variant (weaker
  streak belief) 226/260. Nothing copies him – a mimic needs a different value function.
- **400 decks, predeclared:** `nodes=32000` +73.8 (SE 43.4, CI −11 … +159), `late=24x8` +11.5 (SE 26.4) vs production
  8,667 → nothing promoted. Exploratory (chosen after seeing the data): the weaker-streak-belief variants +26.8 (SE 39.9) and +65.8 (SE 52.2, perfect 81.3 % vs 77.0 %) on the same decks – not significant; a lead for a 1,000-deck fresh run.
- Also: `lateBoost` search knob (`@late=<cards>x<factor>`), `opponentFit.ts --deep` (rates a candidate's moves under the
  160k-node evaluation), `liveLatency.ts` reports the exact-endgame window by source.

## Turn 27 — "replay the games he played and see if it made the same moves; if not, keep working until it matches" (2026-09-27, evening)

Baseline (`scripts/opponentMatch.ts`): the engine plays his five 52-card orders to 42,800 (he: 47,500), agrees with 221 of
his 260 decisions and makes none of his 11 clearly-better moves. Criteria written first (`sim-results/opponent/ACCEPTANCE-2.md`),
then three families in parallel worktrees, each screened on 200 fresh paired decks, the search variants confirmed on 1,000.

- **Root lane rules** (`src/engine/laneRules.ts`, `optimal@rules=abcd` = `p14rules`): reproduces 10/11 clearly-better and
  235/260 of his moves, five decks 46,200 – the requested "engine that plays like him" – and loses **−104.5 ± 67** per game on
  fresh decks (`rules=a` −65 ± 47, `rules=ab:300` −5 ± 41).
- **Leaf-value knobs** (`@four`, `@four18`, `@gamma`): 4–5/11 reproduced, −100 ± 70 on fresh decks.
- **Search variants**: none reproduces any of the 11; 1,000-deck confirmation nodes=32000 +20.1 ± 24.3 (CI −28 … +68),
  holdsPly=2 −19.3 ± 24.3. Nothing promoted.
- **8,000-node rollouts** of the same 36 divergences: his top moves stay better in place (+315, +275, +190, +121, +115; Σ +1,281),
  so the moves are good and the generalised rules are not – the catalogue is a selected sample.
- Merged as opt-in research engines with tests (`p14rules`, `p14rules300`, `p14ab`, `p14ab300`, `leaf4`, `leaf4x`,
  `leaf18`); production unchanged. Report: `sim-results/opponent/REPORT.md` (Phase 14). Correction recorded: the 160k-node
  evaluation sides with him at 4 of the 11, not 0.


## Turn 28 — "do all the research … raise our odds with much higher scores" (2026-09-27, night)

Criteria first (`ACCEPTANCE-3.md`). Three lines in parallel worktrees, interrupted once by a usage limit and resumed.
- **Labels:** 3,333 close decisions of production's own play, 32 paired rollouts each. The +66 "ceiling" was selection noise; the
  honest split-half says a 16-rollout vote loses 16.0 ± 2.7 per close decision. The search's gaps are calibrated.
- **Large votes** (257 positions × 512 rollouts): break-even at ~64, +8.0 ± 3.5 at 256 – live-infeasible (~90 s per decision).
- **Re-ranker:** held-out null (+1.0 ± 1.3). **13-card window:** +17.0 ± 10.0 screen → −2.0 ± 4.2 on 1,000 decks. **Solver
  reductions:** exact, 1.4–1.9× fewer 13-card states, off by default. Nothing promoted.
- Then: the user's last 70 real games (opponents average 8,232; record 37–33, 52.9 %; the engine would win ≈ 60 % against those
  scores), Triumph's 1v1 fee (prize = 5/3 of the entry → 60 % break-even; section 8.1(b) of Triumph's terms bans AI assistance
  software), and bankroll odds for $30 → $200 (≈ 2 % at 52.9 % whatever the stake). All jobs stopped at the user's request.


## Turn 29 — "safer streak planning and more 9,000+ games" (2026-09-28, cloud session; merged into `main` after turns 25–28)

*You:* the SAFE-STREAK-9000 brief – **no deliberate bust when a non-busting action exists**, raise the 9,000+ rate,
protect the Perfect bonus, one strategy, predeclared gates, real benchmarks. → Done as a bounded campaign:

- **Safety everywhere.** The one gap left after optimal-6: the exact endgame solver still planned through busts the
  engine would refuse. It now has a safe-only mode; one switch (`PRODUCTION_SAFETY`) drives live, background and
  simulation; every answer passes a last net that tags `locally_forced_bust` in the replay.
- **New pieces:** an exact choice-aware streak evaluator (≤ 4 clears; keeps the flexible finisher in the [5,6] /
  [2,2,3,4] case), union coverage, a 9,000-target exact endgame, benchmark replays with an independent re-scoring
  checker, and a report with Wilson / paired-bootstrap intervals.
- **Screen** (400 decks, 7 candidates, one idea each) → finalist by the predeclared rule: the 9,000-target endgame.
  Streak / coverage shaping, chain features and discouraging five-card hands were not separated from noise.
- **Final** (1,000 untouched decks): optimal-7 8,847 / 48.9 % / Perfect 73.6 % / 221 avoidable busts; control 8,836 /
  49.8 % / 78.2 % / 0; **finalist 8,835 / 52.0 % / 78.1 % / 0**. All six gates passed (latency p99 29.6 ms) → shipped
  as `optimal-8`. Honest costs: 17 instead of 8 games under 6,000 versus busting on purpose; 80 % 9,000+ not reached.

## Turn 30 — "create a 21 Blitz preset of Optimal 8" (2026-10-04, cloud session)

*You:* the `Claude_Optimal8_21Blitz_Prompt.md` brief – a **21 Blitz** (Tether Studios / Skillz) version of Optimal 8
inside the same app: same interface and keys, the original Triumph preset and its saved games preserved, rules
transcribed with evidence, a standalone trainer only (no game-client automation). → Done in five phases, each
committed and pushed on `claude/affectionate-lovelace-nph8by`:

- **Rules + engine generalisation.** `BLITZ_RULES` (11 ranks incl. the wild black Jack, 14 ordinary tens + 2 wilds =
  52, 400 / 600 / 200 awards, 250…1,250 run bonuses, no-bust 100, empty-board perfect 1,000, 10 pts/s) with 21
  evidence records and an 11-item calibration checklist. The compact engines now run on a per-rules rank count with a
  fixed table stride; the wild row is generated by one function; the terminal awards by another, shared by the
  simulator, the exact solver and the game engine. Triumph verified **bit for bit** (paired benchmark before/after).
- **Planning with information.** A known next card conditions the root of the search and of the exact solver
  (verified against brute force); a one-step game Undo and an **undo recovery** of forced busts; three peek policies
  (none / always / selective value-of-information) in a simulator whose only read of an undealt card is the peek
  itself (tested).
- **Evaluator.** `blitz-lin-v1`, trained under the Blitz rules by the existing pipeline (hold-out R² 0.76; one-ply
  greedy +468/game over the heuristic on 4,000 decks); the Triumph model stays available as a labelled fallback.
- **App.** Menu → Game: **Triumph 21 / 21 Blitz**; `B` wild, `J` red Jack, `N` "saw the next card", `Z` the game's
  Undo; NEXT indicator; the recovery shown as three steps; replay schema v2 (preset, GAME_UNDO / OBSERVED_NEXT journal
  entries, knownNext, wild clears); each preset keeps its own saved session and history. Checked in a real browser
  (Playwright) against the production build.
- **Benchmark.** `scripts/blitzBenchmark.ts` – identical seeded Blitz decks, four arms, paired differences with 95 %
  intervals, board / terminal / time points split out, latency, replay traces. Numbers and caveats (ASSUMED time model,
  PROVISIONAL rule fields): `HANDOFF.md`, `sim-results/blitz/`.

## Turn 29 — 21 Blitz: "the A that's supposed to bust magically goes into slot 4" (2026-10-04, Windows PC, Blitz branch)

Reproduced: C1 10,7 · C2 7,10 · C3 5,10 · C4 3,10; an A went to C1 as recommended; the next card, a ten, busts every
column. Blitz's one-step Undo lets the engine ask "undo the A, put it on C4, then bust C1 with just 10+7?" – by its own
numbers worth about +72 (keeping the A), so the app silently REWROTE the previous placement, and the panel, which checks
"did it bust?" before "was it a recovery?", still said "undoing the previous card would not help". The real game and the
app's board diverged.

Fix: the undo recovery is now ADVISORY. `enterCard` always puts the bust on the board as played and attaches a
`recoveryOffer` (the three real-game actions, and whether the card busts anyway); the panel shows them with an
**I DID THE UNDO** button; only `acceptRecovery` (session + gameStore) rewrites the last two actions and tells History
(two game undos, the re-placement, the card). Every other action drops the offer. Tests: `src/tests/blitzApp.test.ts`
(offer + accept, the still-busts case above, declined / not undoable / safe card). Verified in the browser both ways.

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

### Maze knowledge engine – offline numerical knowledge for Optimal-8 (2026-10-05, cloud session)
You asked for a research project that computes the game's "maze" of futures offline and teaches it to the engine.
Done in `maze/` (a separate repository could not be created from the cloud session): rules verified, Optimal-8 frozen as
the baseline, an exact Rust solver that matches the app's to the point, 8,711 labelled decisions, four refitted value
models, dev ablations on 800 decks, and the predeclared final on 1,000 reserved decks: **maze-lin-v1c +49.8 points,
95 % [−23.9, +118.7] – inconclusive**, so Optimal-8 stays the default and the maze engine is an opt-in menu switch
("Maze knowledge engine (experimental)"). Same speed, fewer busts (Perfect 80.9 % vs 78.5 %). A 5,000-deck confirmation
of the same frozen model is predeclared and resumable (`maze/docs/REPORT.md` Part 3, `maze/docs/WINDOWS.md` §9).
Everything ran on the cloud container, none on your desktop. Start at `maze/HANDOFF.md`.

## Where things are

| You want… | Look at |
|---|---|
| To play | `npm run app` → http://localhost:5173 (Menu ☰ → Replay with scoring timeline, Results; the Simulation Lab appears with the developer toggle) |
| The rules and every scoring constant | `src/config/gameRules.ts` (Triumph) · `src/config/blitzRules.ts` (21 Blitz, with evidence and open questions) |
| The 21 Blitz preset: engine config, time model, planner, benchmark | `src/config/presets.ts`, `src/config/blitzEngine.ts`, `src/engine/blitzPlanning.ts`, `scripts/blitzBenchmark.ts`, `docs/blitz/DESIGN.md`, `HANDOFF.md` |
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
| The opponent study (five recorded head-to-heads, rollouts, 400-deck run) | `sim-results/opponent/REPORT.md` |
| The maze knowledge project (datasets, models, final report) | `maze/README.md`, `maze/HANDOFF.md`, `maze/docs/REPORT.md` |
