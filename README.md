# 21 Strategy

A local-first, zero-latency strategy companion for the timed 4-column "21" card game.

**See card → tap it → the app instantly says `PLAY C3` (or `HOLD C3 → PLAY C3`) → place it → next card.**

Every decision is computed in your browser with deterministic TypeScript. No server, no API, no LLM, no network,
no loading spinner.

> **Current state (2026-09-20, phase 3).** The real game pays streak bonuses – 2nd consecutive scoring card
> **ON A ROLL +250**, 3rd **ON FIRE +500** – and the default **SCORE** engine now plays for them (BUILD → ARM →
> FIRE): streak-aware learned value + a search that pays the bonus inside the tree. On 10,000 identical, untouched
> test decks it averages **8,582 vs 8,193** for the previous engine (+390 ± 23), median 8,750, **41 % of games
> ≥ 9,000** (was 23.5 %), 75 % perfect runs. Live decisions: mean 21 ms, never above 50 ms. Full report:
> [Streak upgrade report](#streak-upgrade-report-phase-3--build--arm--fire). The phase-1/2 sections below are the
> project history and were measured **before** the streak rule was known (zero streak bonus), so their absolute
> scores are ~1,000 lower than real play.

```bash
npm install
npm run dev          # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the app |
| `npm test` | All unit / property / consistency tests (Vitest) |
| `npm run typecheck` | TypeScript strict check |
| `npm run build` | Production build (typecheck + Vite) |
| `npm run bench` | Decision-latency benchmark on 10,000 realistic positions |
| `npm run sim -- --games 10000 --policy fast` | Multi-threaded Monte-Carlo simulation (`fast`, `expectimax`, `expectimax-live`, `greedy`, `random`) |
| `npm run tune -- --games 20000` | Weight tuner (coordinate descent on paired decks, validated on fresh decks) |
| `npx tsx scripts/referee.ts` | Checks the engine against Monte-Carlo rollouts on hand-picked positions |
| `npx tsx scripts/pairedBenchmark.ts --engines old,new --set test --games 10000` | OLD vs NEW (or any ablation engine `A,B,C,C2,D,E,F`) on identical decks: full metric table, chain metrics, paired CI |
| `npx tsx scripts/examples.ts --from sim-results/paired/final-test-10k.json` | Decks where NEW beats OLD the most, with the critical move |
| `npx tsx scripts/timeline.ts --engine new --set test --index 17 [--all]` | Scoring-event timeline of one game (base, streak before → after, bonus, total) |
| `npx tsx scripts/reconcile.ts` | Reconstructs the two observed real games from the scoring model |
| `scripts\trainStreakModels.cmd` · `pwsh scripts/tuneLoop.ps1` | Retrain the value models / re-tune the V1 weights under the configured rules |
| `pwsh scripts/detached.ps1 -Name x -Command "…" -Launch` | Run a long job detached (log + exit marker in `sim-results/logs/`) |

---

## Playing

* **One tap per card.** Tapping a card button (or typing it) records the card, removes it from the deck, runs the
  strategy, shows the move **and applies it**, all in the same input event. There's no confirm or submit button.
* **You put it somewhere else?** Tap the column you actually used. The *most recent card* moves there and the
  game is recalculated from the snapshot taken before that card (score, clears, lives, streak, perfect-run flag). It
  is not counted as a new card.
* **After a recommended Hold** (`HOLD C1 → PLAY C3`):
  * tap **another** column → "I held C1 as told, but the card went there" (the Hold is kept);
  * tap **C3 itself**, or the **I DIDN'T HOLD** button → "I played C3 without holding" (the Hold is refunded and
    the outcome – usually a bust – is recomputed);
  * held a *different* column than told → Undo, `HOLD` + that column, re-enter the card, then tap where it went.
* **Undo** restores the complete previous state (immutable snapshots).
* **Hold** (manual): `HOLD`, then tap the column to clear. Recommended Holds are shown as `HOLD C3 / THEN PLAY → C3`.
* **New Game** needs a second tap within 2.5 s.
* Errors never touch state, e.g. `NO 7s REMAINING` when a fifth 7 is entered (tens allow 16).
* The game (with its full undo stack) is saved to `localStorage` when the browser is idle after each move –
  about 50 KB for a whole deck, never on the input path – and restored on reload after a full consistency check.

### Keyboard (no focus needed; held keys and Ctrl/Cmd/Alt shortcuts are ignored)

| Key | Action |
|---|---|
| `A` | Ace (`1` is deliberately unbound so typing "10" can't enter two cards) |
| `2`–`9` | 2–9 |
| `0` or `T` | 10 / J / Q / K |
| `Q` `W` `E` `R` | Move the most recent card to C1–C4 (or pick the column in Hold mode) |
| `H` | Hold mode |
| `Backspace` / `U` | Undo |
| `Esc` | Cancel Hold mode / close menu |
| `Space` / `Enter` | Practice mode: enter the dealt card |

### Menu (☰)

Play · **Simulation Lab** · **Replay** · Practice deck (tap or auto-deal) · 3-minute practice timer ·
Strategy (Fast / Expectimax, depth) · explanation · remaining deck · sound/haptics (off by default) ·
developer panel · the list of rule assumptions.

---

## Architecture

```
src/
  config/gameRules.ts        ← EVERY rule value + every rule assumption (single source of truth)
  config/strategyWeights.ts  ← every strategy weight (tuned by simulation)
  types/game.ts
  engine/
    handEvaluator.ts         ← the one Ace/Blackjack evaluator
    scoringEngine.ts         ← the one scoring/clearing function + streak update
    columnTable.ts           ← compact column codes; transition table GENERATED from scoringEngine
    compactGame.ts           ← allocation-free game model for search/simulation (proven ≡ gameEngine)
    gameEngine.ts            ← immutable GameState transitions + invariant checks
    session.ts               ← auto-apply, correct-last-card, undo, hold, new game
    boardEvaluator.ts        ← static board evaluation (the heuristic)
    strategyEngineFast.ts    ← Version 1 heuristic engine
    strategyEngineExpectimax.ts ← optional deeper engine (memo, pruning, time budget)
    strategyEngine.ts        ← recommendMove(): fast first, optional expectimax, reasons, confidence
    simulator.ts             ← Monte Carlo, rollouts, auto-play
    benchmark.ts             ← latency benchmark
  hooks/gameStore.ts         ← synchronous store (useSyncExternalStore): input → decision → apply in one event
  components/                ← UI only; no strategy or rule logic
  workers/                   ← Simulation Lab / deep-check / benchmark off the UI thread
  tests/                     ← Vitest
scripts/                     ← simulate / tune / bench / referee CLIs (multi-threaded)
```

Correctness guarantees built into the design:

* Rules live only in `gameRules.ts` + `scoringEngine.ts`. The fast lookup table the search uses is **generated**
  from `scoringEngine.ts`, and a test compares it with the canonical function for every reachable column under
  every rule variant.
* The allocation-free model used by the strategy and simulator is replayed against the real game engine on
  thousands of random games with random moves, Holds and busts (`compactGame.test.ts`) under every rule variant,
  including streak rules, additive stacking and non-clearing busts.
* Totals are never stored; they're always derived from the actual cards. Derived counters are computed in one
  `commit()` function and checked by `checkInvariants()` after every live move.

---

## Strategy logic

**Objective:** maximize expected final score while protecting the no-bust run.

### Static board evaluation (`boardEvaluator.ts`)

For the board *after* a candidate move and the real remaining deck, for **every rank still in the deck**
(weighted by copies ÷ cards remaining) it measures:

* how many columns could take that card without busting → **stuck risk** (no safe column: the card would force a
  Hold, or a bust if no Hold is left), **single-landing risk**, **flexibility**
* whether it would score, and the best score available → **next-card score chance**, plus extra scoring options
* column shapes by total (hard/soft tables), **empty columns**, **lone Ace** (scaled by ten-value density),
  **7-pairs** (scaled by 7s left), **3- and 4-card five-card setups** (exact two-draw probability)
* **Holds in reserve** (worth less as the deck empties)
* a principled **floor**: no position is worth less than losing every remaining life on the next cards

Transitions add real points (21 / 7-7-7 / five-card / five-card 21 / streak / perfect bonus) and a **bust cost**
(life, perfect run, game over). Choosing a bust while a safe play or Hold exists costs an extra `deliberateBust`
penalty.

### Engines

* **Fast** (`strategyEngineFast.ts`): evaluate every distinct legal move (4 plays + Hold combinations,
  duplicates removed) with the static evaluation. About 0.01 ms per decision.
* **Expectimax** (`strategyEngineExpectimax.ts`): move → every possible next rank (by remaining-deck
  probability) → best reply → … → static evaluation at the leaves. Memoized on canonical (sorted) boards + exact
  deck, iterative deepening, root pruning, predictive depth cut-off, hard deadline. If it can't finish a
  depth in time it returns the fast result (`fellBack`).
* **Live default: Expectimax depth 2, 35 ms cap.** It's the strongest option that stays inside the latency
  targets (see below). Fast is always computed first and used as the fallback.

Every recommendation carries its value, a confidence (gap to the runner-up), every alternative with a signed
term breakdown (shown in the developer panel), and plain-language reasons.

---

## Results

### Simulation (identical shuffled decks per comparison, 95% CI on the mean)

| Engine / weights | Games | Avg score | Median | Perfect runs | Games with a bust | Avg Holds used |
|---|---|---|---|---|---|---|
| Random plays | 10,000 | 388 | 400 | 0% | — | 0 |
| Naive "closest to 21" | 10,000 | 3,806 | 4,000 | 8.0% | 92.0% | — |
| Fast · hand-set starting weights | 20,000 | 4,768 | — | 9.3% | 90.7% | 2.00 |
| Fast · tuned weights | 20,000 | 6,760 | 7,000 | 66.9% | 33.1% | 1.48 |
| Expectimax d1 · tuned | 10,000 | 7,081 ±19 | 7,400 | 76.0% | 24.1% | 1.32 |
| **Expectimax d2 · tuned (live default, exact live search)** | 10,000 | **7,183 ±18** | **7,400** | **78.4%** | 21.6% | 1.29 |

Live default, 10,000 fresh decks (seed 31337): highest 8,600 · lowest 400 · deck completed 99.0% ·
avg 21s 12.7 · five-card 0.86 · five-card 21 0.50 · three-7s 0.22 · avg busts 0.28.

### Decision latency (`npm run bench`, 10,000 realistic positions, desktop CPU, Node)

| Engine | mean | median | p95 | p99 | max |
|---|---|---|---|---|---|
| Fast | 0.015 ms | 0.013 | 0.031 | 0.068 | 1.2 |
| Expectimax d1 | 0.11 ms | 0.10 | 0.26 | 0.37 | 1.0 |
| **Expectimax d2 (live default)** | **1.2 ms** | 1.16 | **2.5** | **3.0** | 4.1 |
| Expectimax d3 (adaptive) | 18.9 ms | 19.7 | 35.5 (cap) | 35.7 | 36.0 |

In the browser (production build): decision + React render + commit averaged **2.5 ms (p95 5.1 ms, p99 7.3 ms)**
over three full games.

Note: `src/tests/benchmark.test.ts` runs the benchmark in a real Node child process. Timing the same code
*inside* the Vitest runtime reads ~6× slower (its module runner defeats V8 optimisations), which is not
representative of the browser.

---

---

# Optimization report (phase 2 – learned value function)

All comparisons below are **paired** (identical shuffled decks), on deck sets that are disjoint by construction
(`src/training/seeds.ts`): TRAIN for data generation, VALIDATION for model selection, TEST for the final numbers.
Nothing was ever tuned on TEST. Every number is reproducible from the commands shown; per-game scores are saved
under `sim-results/`.

## 1. The ceiling: what the rules allow

`npx tsx scripts/clairvoyant.ts` solves each deck **exactly with the whole card order known in advance**
(dynamic programme, Holds allowed). No strategy can beat it.

| | mean | max |
|---|---|---|
| Clairvoyant bound, 20 VALIDATION decks (identical at 10 and 20 decks) | **8,420** | 8,600 |
| Old live engine on the same decks | 7,360 | |

So with the rules as configured (**streak bonus = 0**, highest award only) a 9,000 *average* is mathematically
impossible – even perfect foresight averages ~8,400 – and the old engine is ~1,000 points below that bound. Your real
9,000+ games therefore cannot come from column play alone: the real game must award streak points (or stack
bonuses). See §6.

## 2. Baseline (frozen) – V1 engines on 100,000 untouched TEST decks

`sim-results/baseline/baseline-v1-*.json`

| Engine | Mean | Median | P10 | P90 | ≥8k | ≥9k | Perfect | Deck done |
|---|---|---|---|---|---|---|---|---|
| Random plays | 384 | 400 | 0 | 1,200 | 0% | 0% | 0% | 0% |
| Naive closest-to-21 | 3,809 | 4,000 | 2,000 | 5,400 | 0% | 0% | 8.3% | 56.9% |
| V1 fast heuristic | 6,746 ± 7 | 7,000 | 5,200 | 7,800 | 8.75% | 0.00% | 66.6% | 97.1% |
| V1 Expectimax d1 | 7,081 ± 6 | 7,400 | 5,800 | 8,000 | 13.35% | 0.00% | 75.8% | 98.7% |
| **V1 Expectimax d2 (old live default)** | **7,175 ± 6** | 7,400 | 5,800 | 8,000 | 15.59% | **0.00%** | 77.8% | 99.05% |

Composition of the old engine's 7,175: 21s 5,067 · five-card 685 · five-card-21 508 · three-7s 137 · perfect 778.
Maximum score in 100,000 games: 8,600.

## 3. What was built

* **Learned value function** `V(state) = E[future score]` (`src/engine/features.ts`, `valueModel.ts`): 86
  order-invariant features per state (exact remaining-rank densities; lives / Holds / streak × cards-remaining
  interactions; column shape bins; lone-Ace, 7-pair, five-card readiness with exact two-draw probabilities;
  next-card safe-landing / scoring / stuck / forced-Hold / forced-bust probabilities; two-card scoring-chain
  probability and expected points), fitted piecewise-linearly over six cards-remaining phases by weighted ridge
  regression from Monte-Carlo rollout targets. Evaluates in ~1–2 µs. Lives and Holds are no longer fixed
  penalties: their value is whatever the data says it is in that phase, on that board.
* **Training pipeline** (`src/training/`, `npm run train`): worker-thread rollouts, fit, provenance, greedy AND
  search-based paired validation; models are versioned in `src/strategies/generated/` and never overwritten.
* **V2 search** (`strategyEngineV2.ts`): expectimax over V with a fixed-size transposition table keyed on the
  canonical (sorted) board + exact deck + Holds + busts + streak (+ banked score for non-linear profiles),
  iterative deepening, adaptive depth by cards remaining, an **exact endgame solver** (≤ 10 cards: searches to
  the end of the deck), root pruning, a time deadline (live) or node budget (simulation, deterministic), and full
  telemetry (depth, nodes, chance/decision nodes, leaf evaluations, cache hit rate, time).
* **Strategy modes** SAFE / SCORE / HIGH-ROLL (+ Classic), an in-app **results tracker** with a simulation-vs-real
  z-test, the **oracle / regret** tool (`scripts/regret.ts`), automatic **error mining** into
  `regressions/generated/` with a no-regression test, top/bottom-game analysis (`scripts/analyze.ts`), streak
  research (`scripts/streakResearch.ts`) and the clairvoyant bound.

## 4. Policy iteration – what worked and what did not (VALIDATION decks, paired)

| Model | Targets (rollout policy) | States from | Greedy vs V1 fast | **Search (n8000) vs old live d2** | Search vs score-v2 |
|---|---|---|---|---|---|
| score-v2 | V1 fast heuristic | V1 fast | +47 ± 18 | **+176 ± 27** (5k) · +180 ± 30 (3k) | — |
| score-v3 | score-v2 greedy | same | −47 ± 18 | +129 ± 31 (3k) | −51 ± 27 |
| score-v3-d1 | score-v2 depth-1 | same | −101 ± 18 | +135 ± 30 (3k) | −45 ± 27 |
| score-v4 | V1 fast heuristic | score-v2 search play, 100k states, 48 rollouts | −5 ± 18 | +162 ± 35 (3k) | −11 ± 28 (n.s.) |

* Rollouts by the model's **own** greedy / depth-1 policy made every generation worse: a rollout policy that
  spends Holds and lives freely teaches the model that they are cheap, and the next policy spends them faster
  (Holds/game 1.48 → 1.83 → 1.99). Careful V1-heuristic rollouts are the best targets found.
* More data / deployment-matched sampling (v4) did not beat v2: the fit is not noise-limited (hold-out R² 0.86,
  RMSE ≈ 250 of which ≈ 150 is rollout sampling noise).
* **Search budget matters, with diminishing returns** (score-v2, same 3,000 decks, vs the old live engine):
  2,000 nodes +91 ± 36 · 8,000 nodes +173 ± 35 · 25,000 nodes +199 ± 35 (7,378 mean, 30.6 % ≥ 8k). The live
  engine's 40 ms budget buys ≈ 8–10k nodes on a desktop, i.e. it sits at the knee of that curve; a faster leaf
  evaluation is the remaining engineering lever (≈ +25 points).

## 5. Where the points are lost – oracle regret (exact full-depth solve, VALIDATION states)

| Policy | 8 cards left: avg regret / mistakes | 10 cards left | Worst |
|---|---|---|---|
| V1 old live | 12–25 points / 9–12% | 14–17 / 11% | 600 (missed five-card setup) |
| V2 score-v2 | 12–17 / 11–12% | 5.5–10.6 / 13% | 514 |

The endgame is nearly solved by both engines; the ~1,000-point gap to the clairvoyant bound is early/mid-game
uncertainty. Mined mistakes by type (V2): five-card setups, Ace placement, Hold timing – the deployed engine solves
17 of the 33 mined positions exactly and is never worse than the mined mistake (`src/tests/regressions.test.ts`).

## 6. Streak research – the lever that decides 9k

`sim-results/streak/`, 3,000 VALIDATION decks, same decks for every row. The V1 engines read the formula live
through `GAME_RULES.streakFormula`; V2 models must be retrained per formula (`npm run train -- --streak …`).

| Streak formula | V1 fast mean | V1 d2 mean | V1 d2 median | V1 d2 ≥8k | V1 d2 ≥9k | streak pts/game |
|---|---|---|---|---|---|---|
| NONE (current config) | 6,764 | 7,179 | 7,400 | 14.4% | 0.0% | 0 |
| +100 per extra consecutive score | 7,076 | 7,552 | 7,800 | 39.8% | 0.9% | 375 |
| +25 % of the card's points per extra step | 7,116 | 7,608 | 7,800 | 42.5% | 1.4% | 431 |
| escalating +200/+400/+600… (cap 1,000) | 7,395 | **7,939** | **8,200** | 60.9% | **13.7%** | 774 |

Retraining the value model under the escalating formula (`npm run train -- --streak HYPOTHETICAL_ESCALATING_200`,
model `score-streak-esc200-v1`) and searching over it gives, on 2,000 VALIDATION decks under that formula:
**mean 8,263 ± 44 · median 8,400 · ≥ 8k 68.5 % · ≥ 9k 29.3 % · ≥ 10k 2.2 %** (streak points ≈ 1,005 per game),
against 7,939 for the old engine on the same decks – a paired **+328 ± 55 points/game**. The greedy policy alone
beats the V1 heuristic by +167 ± 31 under that rule (vs +47 under a zero bonus): the learned chain features matter
exactly when chains pay.

Under an escalating streak bonus 9k+ games become routine-ish; under a zero bonus they are impossible. **Please
confirm the real formula** – it changes the optimal strategy (chaining matters) and it is the only path to a 9k
typical score. Once set in `gameRules.ts`, one retrain produces the matching model.

## 7. Final numbers – 100,000 untouched TEST decks (paired with the baseline)

`sim-results/test/*.json` (per-game scores included). Live latency is measured in the browser, full games,
keydown → decision applied (`src/hooks/gameStore.ts` perf counters).

| | OLD (Classic, V1 d2) | **NEW SCORE** (score-v2 + search) | NEW SAFE (safe-b-v1) | NEW HIGH-ROLL (highroll-b-v1) |
|---|---|---|---|---|
| Average | 7,174.6 ± 5.6 | **7,338.4 ± 5.2** | 7,299.2 ± 5.3 | 7,331.7 ± 5.3 |
| Median | 7,400 | **7,600** | 7,600 | 7,600 |
| P10 | 5,800 | 6,200 | 6,200 | 6,200 |
| P90 | 8,000 | 8,200 | 8,200 | 8,200 |
| % ≥ 8k | 15.59 % | **28.70 %** | 27.45 % | 28.36 % |
| % ≥ 9k | 0.00 % | 0.00 % | 0.00 % | 0.00 % |
| % ≥ 10k | 0.00 % | 0.00 % | 0.00 % | 0.00 % |
| Perfect run | 77.78 % | 73.89 % | 72.00 % | 75.56 % |
| Completion | 99.05 % | 98.65 % | 98.66 % | 98.52 % |
| Busts / Holds per game | 0.290 / 1.30 | 0.405 / 1.71 | 0.422 / 1.97 | 0.383 / 1.59 |
| Composition (21 / 5c / 5c-21 / 777 / perfect) | 5,067 / 685 / 508 / 137 / 778 | 5,091 / 555 / 914 / 39 / 739 | 5,134 / 553 / 851 / 42 / 720 | 5,120 / 529 / 862 / 65 / 756 |
| Paired vs OLD | — | **+163.8 (SE 3.1, CI +157.7…+170.0)**, wins 53.6 % / losses 33.0 % | +124.6 (CI +118.3…+130.9) | +157.2 (CI +151.0…+163.4) |
| Paired vs NEW SCORE | — | — | **−39.2 (CI −44.4…−34.0)** – SCORE dominates | −6.6 (CI −11.8…−1.5) |

Under a zero streak bonus neither SAFE nor HIGH-ROLL offers anything SCORE does not: SAFE has the same P10 and
fewer perfect runs, and HIGH-ROLL's 9k+/10k+ targets do not exist, so its utility collapses to (almost) the same
policy – a marginally lower mean with no upper-tail gain (28.4 % vs 28.7 % ≥ 8k). Both profiles become meaningful
once a real streak formula makes 9k+ reachable; retrain them under it (`npm run train -- --profile … --streak …`).
| Live decision latency | mean 1.3 ms, p99 3.7 ms | search: mean 14.3 ms, median 7.3 ms, p95/p99 40.1 ms, max 40.2 ms (hard 40 ms cap; idle desktop, `scripts/probeSearch.ts`). In the browser, keydown → applied ≈ 20 ms mean, ≈ 50 ms max | same | same |

**Score composition of the top games (SCORE, TEST):** top 1 % = 8,417 average, made of 15.5 twenty-ones (6,205),
1.08 five-card 21s (1,081), the perfect bonus and essentially **no plain five-card hands**; the median band has 12.9
twenty-ones and 0.57 five-card hands. Bottom 10 % (5,641): every game busted at least once, 99 % had spent both
Holds, 13 % ran out of lives. A 10k game is not a different *kind* of game under these rules – it does not exist.

### Answers

* **Best strategy for average score:** SCORE (score-v2 + V2 search). +164 points over the old engine on 100k
  paired decks; more when the search budget is raised (+199 at 25k nodes on validation).
* **Best strategy for consistent 9k+:** none exists under the configured rules – the clairvoyant bound is 8,420 and
  no engine produced a single 9k game in 100,000 decks. Under an escalating streak bonus the retrained SCORE model
  reaches 9k in 29 % of games (validation); that is the strategy to deploy once the formula is confirmed.
* **Best strategy for chance of 10k+:** as above – impossible with a zero streak bonus (2.2 % under the escalating
  formula with the retrained model).
* **Largest weakness remaining:** the value targets. Rollouts by the careful V1 heuristic are the best targets
  found; rollouts by the model's own policies degraded it. Mid-game five-card-setup and Ace decisions carry the
  largest oracle regrets; the endgame (≤ 10 cards) is essentially solved.
* **Estimated room for improvement:** ~1,080 points to the perfect-information bound (7,338 → 8,420), of which a
  realistic expected-value optimum probably captures a few hundred; +25 is available immediately from a faster
  leaf evaluation (deeper live search). The rest of the distance to 9k is the streak rule, not the strategy.

---

# Streak upgrade report (phase 3 – BUILD → ARM → FIRE)

## 1. The discovery and the scoring model

A real match showed **fewer scoring hands beating more scoring hands**: 8,100 (≈15 scoring events, streak bonus
≈ +500) lost to 9,650 (≈14 scoring events, streak bonus ≈ +2,250). The game pays the 2nd consecutive scoring card
**ON A ROLL +250** and the 3rd **ON FIRE +500**, so *when* a hand scores matters as much as *whether* it scores.

`npx tsx scripts/reconcile.ts` enumerates every hand mix + chain layout that reproduces a final score under the
configured rules. Both observed games reconcile **exactly**, e.g.

* ours: 14 × 21 + 1 five-card 21 = 6,600 base · two 2-chains = +500 · perfect +1,000 → **8,100**
* opponent: 12 × 21 + 2 five-card hands = 6,400 base · streak +2,250 · perfect +1,000 → **9,650**

What the 4th+ consecutive score pays is **not determined** by those totals (all three hypotheses – repeat +500,
0, restart the table – fit), so it stays a switchable assumption (`streakBeyondTable`, default `REPEAT_LAST`).
`npx tsx scripts/timeline.ts --engine new --set test --index 17` prints the scoring-event timeline of any game
(card #, hand, base points, streak before → after, bonus, running total); the Replay screen shows the same table
for real games.

## 2. What changed in the engine

| Requirement | Implementation |
|---|---|
| Objective = expected FINAL score incl. streak, specials, STAY, completion, Perfect | unchanged objective, but the transition function (`compactApply`) now pays the streak bonus, so every search tree, rollout and training target includes it |
| Streak state in search; bonuses as transition rewards, not leaf guesses | streak length is part of the search state and TT key; `STEP.streakBonus` is added at the ply where the chain fires |
| Chain readiness from exact remaining counts, no double counting | `src/engine/chainReadiness.ts`: unique scoring-out cards, distinct ranks, placements (separate), armed / premium-armed / dead lanes, redundancy, exact P(next scores), P(next two), P(next three) with the deck updated recursively and the scoring lane cleared between steps, expected base points and expected streak bonus per chain position |
| Adaptive depth | horizon extensions when a card scores at the search horizon (the chain is followed instead of being cut), a 1.75× budget in tactical positions (live streak, ≥ 2 armed lanes, premium candidate, ≤ 16 cards, lock danger), exact solve for the last 10 cards |
| Strategic STAY | every STAY is searched at the root **and** at the first reply ply; deeper plies keep forced-only Holds (cost) |
| Special hands in chains | five-card / five-card 21 / 777 outs enter the chain model with their real points and as premium-armed features |
| Learned value retrained under the real rules | `streak-base-v1` (old features), `streak-chain-v1` (+ chain/flex features), `streak-full-v2` (+ special-in-chain); targets = rollouts under the real streak rule |
| Centralised weights + tuner | V1 weights re-tuned with objective mean + ½ median + 600·P(≥9k) + 250·P(perfect) (`scripts/tuneLoop.ps1`): fast engine 7,664 → 7,846 on fresh decks |
| Explanations | armed lanes, scoring outs, P(2-chain), P(3-chain), perfect-run risk, and *why an immediate 21 is delayed* ("Delays the immediate +400 …: expected final score is N higher") |
| Chain metrics | 2/3/4+ chains per game, isolated %, points per scoring event, STAY timing, % ≥ 8k … 10k in every simulation report and the Lab |

Regression: `src/tests/streakStrategy.test.ts` builds board `6 | 10 | – | –` + Ace with an actual remaining deck
(one more Ace and one 10 → delaying is worth exactly +250; and a 6-card unknown-order deck where an exact oracle
says delaying is worth +244 in expectation). The search derives the delayed move; nothing is hard-coded, and under
the old belief (no streak bonus) the same search takes the immediate 21.

## 3. Ablation – 3,000 identical VALIDATION decks, real rules (`sim-results/paired/ablation-validation.json`)

| | A · OLD | B · streak in search | C · retrained value | C2 · + chain features | D · + adaptive depth | E · + strategic STAY | F · + specials in chains (NEW) |
|---|---|---|---|---|---|---|---|
| Average | 8,213 | 8,476 | 8,532 | 8,543 | 8,559 | 8,544 | 8,555 |
| Median | 8,350 | 8,600 | 8,700 | 8,700 | 8,750 | 8,650 | 8,650 |
| Streak points / game | 861 | 1,198 | 1,292 | 1,290 | 1,310 | 1,326 | 1,331 |
| 3-chains / game | 0.37 | 0.67 | 0.75 | 0.74 | 0.78 | 0.79 | 0.79 |
| Isolated scoring events | 61.2 % | 51.6 % | 48.4 % | 48.4 % | 47.7 % | 47.1 % | 46.9 % |
| Perfect run | 75.1 % | 74.4 % | 73.5 % | 73.3 % | 73.0 % | 73.6 % | 73.9 % |
| % ≥ 9,000 | 22.9 % | 36.6 % | 39.2 % | 39.3 % | 40.8 % | 40.0 % | 40.0 % |
| % ≥ 10,000 | 1.9 % | 5.4 % | 7.2 % | 6.8 % | 7.5 % | 8.1 % | 8.2 % |
| Paired vs A (SE) | — | +263 (14) | +319 (20) | +330 (20) | +346 (20) | +331 (22) | +343 (22) |

Honest reading: **knowing the rule inside the search tree is worth ≈ +260, retraining the value function under
it another ≈ +55.** Chain features, adaptive depth, strategic STAY and special-hand chain weighting are each within
the noise of this sample on the *mean* (±20); what they move is the upper tail (≥ 10k: 5.4 % → 8.2 %) and the
streak income (+130/game over B), paid for with slightly fewer five-card 21s and ~1 pp fewer perfect runs.

Also measured on validation (paired with F, `sim-results/paired/`):

* **Policy iteration with search rollouts** (`streak-pi2-v1`: value targets from the V2 search at 400 nodes instead
  of the V1 heuristic; 34 min of data generation): 8,560 vs F 8,555 – no gain, not adopted. The piecewise-linear
  value function looks saturated around 8,550 at this search budget.
* **Late-game exact solver threshold 8 / 10 / 12 cards:** identical play at the 8,000-node simulation budget – the
  full-depth iteration is always attempted last and completes only when the budget allows (83 % of positions with
  ≤ 6 cards, 6–8 % with 7–10), so the threshold is not the binding constraint; the budget is.
* **3 × search budget** (24,000 nodes): +65 ± 49 and +1.9 pp perfect runs over F – more search still helps a little.

## 4. FINAL – OLD vs NEW on 10,000 identical, untouched TEST decks

`npx tsx scripts/pairedBenchmark.ts --engines old,new --set test --games 10000` → `sim-results/paired/final-test-10k.json`
(per-deck scores of both engines included). OLD = the previous live SCORE engine (score-v2 + search, believing
streaks pay nothing). NEW = `streak-full-v2` + streak-aware search. Both are scored with the real rules.

| | OLD ENGINE | NEW ENGINE | Δ |
|---|---|---|---|
| Average score | 8,193 ± 21 | **8,582 ± 23** | **+389.6** (SE 11.9, 95 % CI +366 … +413) |
| Median score | 8,350 | **8,750** | +400 |
| P10 / P90 | 6,750 / 9,350 | 7,050 / 9,900 | +300 / +550 |
| Perfect % | 73.8 % | **75.2 %** | +1.4 pp |
| Streak points / game | 858 | **1,341** | +483 |
| 2-chains / game | 2.20 | 2.46 | +0.26 |
| 3-chains / game | 0.36 | **0.79** | ×2.2 |
| 4+ chains / game | 0.03 | 0.11 | ×3.7 |
| Isolated scoring events | 61.0 % | 46.7 % | −14.3 pp |
| Points per scoring event | 518 | 542 | +24 |
| % ≥ 8,000 / 8,500 | 64.5 % / 46.1 % | 73.3 % / 59.2 % | |
| **% ≥ 9,000** | 23.5 % | **41.3 %** | +17.8 pp |
| % ≥ 9,500 / 10,000 | 7.5 % / 1.7 % | 22.5 % / 9.0 % | ×3 / ×5 |
| Highest score | 11,000 | **11,700** | |
| 21s / five-card / five-card 21 / 777 per game | 12.72 / 0.70 / 0.91 / 0.06 | 12.99 / 0.78 / 0.65 / 0.04 | |
| Busts / STAY per game | 0.41 / 1.71 | 0.39 / 1.73 | |
| Head to head | | wins 64.6 % · ties 3.0 % · loses 32.3 % | |

The NEW engine does **not** score more hands (14.45 vs 14.39 scoring events per game) – it scores them *together*.
It trades a quarter of a five-card 21 per game (−265 points) for +483 streak points and +109 from extra 21s.
A 9,000 **average** is still not what the deck supports with this engine (8,582); 9,000+ happens in 41 % of games.
One game in three is still lost to the OLD engine on the same deck: delaying is a bet on the cards to come.

### Five decks where NEW beats OLD by the most (both engines bust-free, so the gap is pure timing)

`npx tsx scripts/examples.ts --from sim-results/paired/final-test-10k.json` (output saved next to the JSON; the
script first prints the full paired distribution – P5 −1,550 · median +400 · P95 +2,300 – so these are clearly the
best cases, not typical ones). Replay any of them with `scripts/timeline.ts --set test --index N --engine new|old --all`.

| TEST deck # | OLD → NEW | Streak bonus OLD → NEW | Critical move |
|---|---|---|---|
| 8350 | 7,500 → 11,300 | 500 → 3,500 | Card 49 (Ace), board 17 · 17 · 10 · 8(3 cards). Ace + 10 is an immediate 21, but only 3 cards remain and all three would then score in a row: NEW plays the Ace on the 8 instead (soft 19, 4 cards), leaving 3 armed lanes and **3 of 3** outs → cards 50–52 fire 21 → five-card hand (+250) → 21 (+500) = 2,350 instead of 400 + one isolated hand. |
| 5364 | 6,850 → 10,550 | 250 → 2,750 | Card 43 (10), board 16 · 18 · 11 · empty. The 10 on the 11 is +400 now; NEW opens the empty lane with it instead → 4 armed lanes, 7 of the last 9 cards score; the next two cards score back to back (+250). |
| 5607 | 7,500 → 11,050 | 500 → 3,250 | Card 27 (10), board soft 11 · 9 · 13 · empty. Ace + 10 = 21 is declined; the 10 goes on the 9 (19, waits for a 2) and the Ace stays armed for the remaining 10s (3 armed lanes, 13 of the 25 unseen cards score) → cards 28–30 score three in a row (21, +250, +500 = 1,950). |
| 2159 | 7,500 → 10,800 | 500 → 3,000 | Card 7 (10), board 4 · 11. OLD cashes the 11 for an isolated +400 and is left with **0** armed lanes; NEW starts a third lane, keeps the 11 armed and by card 11 has four armed lanes (21 of 41 cards score) – the whole mid-game then fires in chains. |
| 7198 | 8,500 → 11,700 | 500 → 3,500 | Card 43 (10), board 8 · 11 · 16 · 12(4 cards). Instead of 10 on 11 (+400), the 10 goes on the 8 (18): 4 armed lanes and **9 of 9** remaining cards score → cards 44–47: 21 → 21 (+250) → 21 (+500) → five-card hand (+500) = 3,250 points in four cards. |

## 5. Latency

Live SCORE budget is 28 ms, × 1.75 (= 49 ms) in tactical positions. Idle desktop, 30 full games
(`scripts/probeSearch.ts --model streak-full-v2 --deadline 28`): **mean 20.7 ms · median 15.7 ms · p95 = p99 = max
49 ms**, 8–13 k nodes per decision – the same search effort the simulations use (8,000 nodes × 1.75 tactical), so
the simulated numbers are representative of live play. Classic (V1 Expectimax d2) after the chain-readiness
optimisation: mean 3.8 ms, p99 12 ms.

## 6. Limits and what is still assumed

* The 4th+ consecutive scoring card is assumed to pay +500 again. If it pays 0 (or restarts at 0 → 250 → 500) the
  4+ chains above (0.11/game) are over-valued by ≤ 55 points/game; switch `streakBeyondTable` and retrain.
* **Largest measurable leak: the last 8–10 cards.** Against an exact oracle (`scripts/regret.ts`, real rules, no
  root pruning) the 8,000-node search still loses ≈ 22 points per decision with 8–10 cards left (mistake rate
  18–24 %, worst 660): an exact solve from 10 cards averages 2.3 s, far beyond the 50 ms ceiling, so the endgame is
  only solved exactly from ≈ 6 cards. 21 of those mistakes are now oracle-verified fixtures in
  `regressions/generated/` (the deployed engine is exact-optimal on 9 of them and never worse than the mined
  mistake on the rest). A faster exact endgame (better move ordering, chance-node pruning) is the clearest next step.
* Values are learned from rollouts of the V1 heuristic; the search corrects much of its bias but not all of it.
  The five-card-21 trade-off in particular is decided by a linear value function and may be slightly too eager.
* SAFE and HIGH-ROLL were retrained under the real rule (`safe-c-v1`: −2 × every point below 7,500;
  `highroll-d-v1`: +1,000 / +3,000 / +5,000 at 9k / 10k / 11k) and measured against NEW SCORE on 2,000 paired TEST
  decks (`sim-results/paired/modes-test-2k.json`): SAFE 8,406 (−169 ± 44, same P5/P10, fewer perfect runs) and
  HIGH-ROLL 8,565 (−10 ± 37, ≥ 10k 8.9 % vs 9.2 %). **SCORE dominates both** – neither profile buys what its name
  promises, so SCORE stays the default and the only recommended mode.

## Rule assumptions that need your confirmation

All of them live in `src/config/gameRules.ts` (`RULE_ASSUMPTIONS`, also shown in the app menu):

1. **Streak formula** – OBSERVED in two real matches (2026-09-20) and now the default (`streakFormula: 'ON_A_ROLL'`,
   `streakBonusTable: [0, 250, 500]`): the 2nd consecutive scoring card pays **ON A ROLL +250**, the 3rd
   **ON FIRE +500**. Both observed finals (8,100 and 9,650) reconcile to the point (`npx tsx scripts/reconcile.ts`).
   **Still an assumption:** what the 4th, 5th… consecutive scoring card pays. `streakBeyondTable: 'REPEAT_LAST'`
   (+500 again) is assumed; `'ZERO'` and `'RESTART'` are switchable. Neither observed game contained a 4-chain, so
   the totals cannot distinguish them – if you ever see a 4th consecutive score, note the bonus it shows.
2. **Streak definition**: consecutive cards that each score/clear; a non-scoring placement or a bust resets it;
   a Hold (STAY) does not.
3. **Combo stacking**: exclusive. 7-7-7 = 600 (not 600 + 400); five-card 21 = 1,000 (not 1,000 + 800 + 400).
   Switchable to `ADDITIVE`.
4. **Soft 21** (A+10, A+A+9 …) counts as 21 and clears immediately.
5. A column **clears on reaching five cards** (scoring 800/1,000).
6. A **busted column is emptied** (the busting card is discarded with it).
7. A **Hold scores nothing**, costs no life and **does not forfeit** the perfect-deck bonus.
8. Cards left in columns at the end of the deck **score nothing**.
9. Three 7s can only ever be exactly [7,7,7], so it is always also a 21.

### Plugging in the real streak rule

Every scoring constant is configuration in `src/config/gameRules.ts`: hand values (`score21`, `scoreThreeSevens`,
`scoreFiveCard`, `scoreFiveCard21`, `perfectDeckBonus`), the streak table (`streakBonusTable`, `streakBeyondTable`),
the reset rules (`streak.resetOn…`) and the stacking mode. To change the streak rule edit the table (or add a
function to `STREAK_RULES` and point `streakFormula` at it). The live game, the search tree (streak bonuses are
real transition rewards inside the tree), the chain-readiness model, the simulator and the workers all read the
same rule. Afterwards re-run `pwsh scripts/tuneLoop.ps1` (V1 weights) and `scripts\trainStreakModels.cmd` (value
models) – learned values are only valid for the rules they were trained under.

---

## Known strategy weaknesses (V1)

See the final report in the chat for the full list with evidence. The headline items:

* **Over-values keeping a "ready" column.** A 4-card column that scores on any next card is valued above cashing
  it in. In `[2,3,4,2 | A] + 10` the engine takes the plain 21 (+400) instead of the five-card 21 (+1,000);
  rollouts say that costs about 770 points. Kept as a failing regression test (`it.fails`).
* The static evaluation is a hand-designed feature sum whose weights were tuned by coordinate descent, so it is a
  local optimum. Some tuned weights (e.g. `losePerfectRun = 0`) show that overlapping features absorbed each
  other's roles.
* Expectimax leaves use the same evaluation, so deeper search only partly corrects its biases. Depth 3 doesn't
  fit the live budget.
