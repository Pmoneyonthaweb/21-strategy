# 21 Strategy

A local-first, zero-latency strategy companion for the timed 4-column "21" card game.

**See card → tap it → the app instantly says `PLAY C3` (or `HOLD C3 → PLAY C3`) → place it → next card.**

Every decision is computed in your browser with deterministic TypeScript. No server, no API, no LLM, no network,
no loading spinner. The live engine decides in about **1.2 ms on average (p99 ≈ 3 ms)** on a desktop CPU and never
takes more than a hard **35 ms** cap.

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

## Rule assumptions that need your confirmation

All of them live in `src/config/gameRules.ts` (`RULE_ASSUMPTIONS`, also shown in the app menu):

1. **Streak formula**: unknown. The streak is tracked, but awards 0 points (`streak.ruleId = 'NONE'`).
2. **Streak definition**: consecutive cards that each score/clear; a non-scoring placement or a bust resets it;
   a Hold does not.
3. **Combo stacking**: exclusive. 7-7-7 = 600 (not 600 + 400); five-card 21 = 1,000 (not 1,000 + 800 + 400).
   Switchable to `ADDITIVE`.
4. **Soft 21** (A+10, A+A+9 …) counts as 21 and clears immediately.
5. A column **clears on reaching five cards** (scoring 800/1,000).
6. A **busted column is emptied** (the busting card is discarded with it).
7. A **Hold scores nothing**, costs no life and **does not forfeit** the perfect-deck bonus.
8. Cards left in columns at the end of the deck **score nothing**.
9. Three 7s can only ever be exactly [7,7,7], so it is always also a 21.

### Plugging in the real streak rule

Add a function to `STREAK_RULES` in `src/config/gameRules.ts` and set `GAME_RULES.streak.ruleId` to it. The live
game, the strategy search (which already values streak bonuses through the same rule), the simulator and the
workers all pick it up. Re-run `npm run tune` afterwards.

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
