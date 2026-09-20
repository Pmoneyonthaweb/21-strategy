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
