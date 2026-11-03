# Phase 5 – results and chat feed ("one engine: Optimal")

21 September 2026 · one session · Apple M1 (8 cores, 8 GB), Node 26.9 · all numbers are SIMULATED under the
configured rules (see "Rules" below). Nothing from this phase is committed yet – it is in the working tree.

Related: the full technical write-up is the **Phase 5 report** at the end of [README.md](README.md); every run with
its verdict is in [sim-results/optimal/NOTES.md](sim-results/optimal/NOTES.md); the whole project's chat history
is in [CHAT-README.md](CHAT-README.md).

---

## 1. Results in one screen

**The average per game is ≈ 8,730** (median 8,900) – measured on 2,000 decks never used before
(VALIDATION 100,000–101,999). That matches phase 4's own numbers (8,708 / 8,729). **Phase 5 did not raise it.**

| engine (same 2,000 decks, paired) | average | median | P10 | ≥ 9,000 | ≥ 10,000 | Perfect | vs phase 4 (95 % range) |
|---|---|---|---|---|---|---|---|
| **Optimal – shipped (= phase-4 decisions)** | **8,730** | **8,900** | **7,250** | **46.9 %** | **11.8 %** | **75.0 %** | — |
| value model retrained on 10,500 phase-4 games | 8,641 | 8,800 | 7,000 | 45.1 % | 12.3 % | 73.0 % | **−90** (−150 … −30) |
| same + 4 × deeper background search | 8,682 | 8,850 | 7,050 | 45.9 % | 12.6 % | 74.4 % | −49 (−107 … +10) |
| 4 × deeper background search, old model | 8,738 | 8,900 | 7,250 | 47.8 % | 11.8 % | 75.3 % | **+8** (−18 … +34) – noise |
| small neural network, equal thinking time (1,000 decks) | 8,615 | 8,850 | 7,050 | – | 10.5 % | 71.8 % | **−107** (−193 … −22) |

Spread of the shipped engine: 1 game in 10 below 7,250, 1 in 10 above 10,000; P5 6,800, P95 10,300; 0.39 busts
and 1.78 STAYs per game; points come from plain 21s 5,229 · special hands 1,330 · streak bonus 1,422 · Perfect
bonus 750.

**Consistency (your goal):** nothing raised the floor – P5 / P10 stayed 6,800 / 7,250 for the phase-4 engine and
were equal or lower for every candidate. The 15 lowest games (mean 3,917) all ended on a third bust, and a
re-check of every decision in them found *fewer* questionable moves than in typical games: they were lost to
the cards, not to decisions.

### What changed (what you get)

* **One strategy, "Optimal"** – a product name, not a claim that the game is solved. The SCORE / SAFE /
  HIGH-ROLL / Classic selector, Fast / Expectimax, the depth selector and custom weights are gone.
* **Instant, device-independent answers** – a background worker pre-searches the next decision for every card
  that can come, with exactly the benchmarked phase-4 search: same decision, no waiting, and a slow phone no
  longer plays weaker.
* **No dropped cards** – if the engine ever throws, a simple built-in engine answers instead.
* **Safe upgrade** – old saved settings migrate once (checked in the browser); your saved game is untouched;
  old results show as "Legacy"; a start-up crash with blocked browser storage is fixed.
* **Rules labelled** VERIFIED / OBSERVED / ASSUMED, in the code and in the menu.
* **Unchanged:** one tap per card, the HOLD FIRST alert (checked in the real UI), undo, corrections,
  "I DIDN'T HOLD", manual STAY, replay, practice.

### What could be better (most valuable first)

1. **Confirm three rules** – what a 4th score in a row pays, whether a bust empties the column, whether bonuses
   stack. Free, and every number depends on them.
2. **Record real games** in Results – none yet, so nothing checks the simulated ≈ 8,700 against real play.
3. **A better value model** is the only strength lever left – trained on positions the engine *avoids*, not its
   own games. Hours of compute, uncertain (three attempts across phases 2, 4 and 5 all lost).
4. **A higher floor** is unlikely through strategy: the old SAFE mode kept the same P5 / P10 at −169 on average.
5. **Not finished (stopped to save time):** idle-machine latency numbers, and the optional 10,000-deck fresh test
   (it could only re-confirm ≈ 8,700 – the engine is unchanged).

### Rules the numbers depend on

| rule | status |
|---|---|
| deck, lives, STAYs, hand values, Perfect bonus | VERIFIED (your specification) |
| 2nd score in a row +250, 3rd +500 | OBSERVED (your two real games) |
| **4th score in a row +500** – the only open streak number (a streak can never exceed 4 under these rules) | ASSUMED |
| highest award only · bust empties the column · STAY keeps Perfect · streak resets · no time bonus | ASSUMED |

### Checks

282 tests pass + 1 documented expected failure (an old V1 weakness); one wall-clock test of the old V1 engine
failed once during the full run and passed when re-run alone. Production build passes (the pre-search worker
ships as its own 50 KB file).

---

## 2. Chat feed

### The request (≈ 11:00)

> *"Work directly in this existing 21 Strategy project. Implement and validate the improvements—not just a plan.
> My goal is one engine that makes the strongest available decision on every card to maximize my final score.
> Remove the user-facing strategy choices…"*

Ten parts, in short: one production strategy called "Optimal" (a product name); maximise **expected final
score** including every real scoring component, never peeking at future card order; freeze and **reproduce** the
phase-4 baseline (8,708 average, 46.8 % ≥ 9,000 …); **verify the rules** and label verified / observed / assumed;
attack the early/middle-game value judgement with a **small non-linear model** and better targets from a frozen
teacher; use **idle time for deeper search** only where it earns points, at equal realistic compute; ship one
strategy with settings migration, keeping HOLD FIRST, undo, corrections, STAY, replay, practice, results;
prove any gain on **≥ 10,000 fresh paired decks**; add tests for scoring, caches, leakage, column symmetry, the
exact solver, cancellation, migration, fallback; explain wins, losses and example decisions with evaluated
alternatives; **if nothing beats phase 4, ship phase 4.**

### Claude

**11:00 – read first, change nothing.** Read the README (all four phase reports), the chat history, the rules
file and the engines. Smoke-ran the phase-4 engine on 200 test decks: it reproduces the saved phase-4 scores
**bit for bit** (0 of 200 differ). Started a full 10,000-deck reproduction, then stopped it after 83 CPU-minutes
to free the machine for training data.

**11:10 – a read-only audit by six parallel reviewers + a critic** (rules, search, value model, UI/settings,
benchmark hygiene, prior experiments). Main findings:
* a streak can never exceed 4 cards → the only open streak question is the 4th bonus (≈ 70 points/game);
* "no time effect" was an unlisted assumption; your two real games prove consistency, not uniqueness of rules;
* the phase-4 "oracle gap" reference was only ≈ one ply deeper than the engine; the engine is effectively a
  2-ply search before the endgame;
* all earlier latency numbers came from the old Windows desktop;
* the input path had no guard against engine errors; the settings loader could wipe every setting;
* node budgets ignore how expensive a value model is → comparisons must be at equal *time*.

**11:15 – 12:45 – building while data generates.** A dependency-free neural-network trainer (no numpy / torch on
this Mac); the non-linear value model with exact column-order invariance; a rules-version hash on models, data
and results; a persistent search table; training-data generation – **10,500 games of the frozen phase-4 engine**
(the "teacher", not the model's own play), half of them with a short random burst so unusual positions are
covered: 416,872 positions, 102,555 with the exact endgame value.

**12:45 – the build agents ran out of usage credits** (twice); partial work was kept.
*You:* switched the model to Opus 5 and said **"continue".** Claude finished the rest directly: the single-
strategy UI and migration had been completed by the agents; the **background pre-search worker** (worker,
client, cache keyed on the full position + card + model + rules + search settings, cancellation on every state
change, silent switch-off on any worker error) and its tests were written; in the browser, 6 of 6 decisions came
from the pre-search at 0.3–1.3 ms on the input path.

**13:15 – training.** The retrained linear model fit much better (errors 20–45 % lower, no bias); the small
neural network fit better still at ≤ 16 cards but not at 17+; cheap "lane-shape tables" gave nothing.

**13:17 – 14:50 – selection on 2,000 never-used decks** (≈ 18–29 min per engine):
* phase 4: **8,730**;
* retrained value model: **−90** – *better fit, worse play*: it values the first life and the STAYs lower, so it
  spends them more freely and loses Perfect runs (the phase-2 failure again);
* 4 × deeper background search: **+8**, noise – 70 % of decks score identically;
* both together: −49.

**14:20 – decision:** nothing beats phase 4, so Optimal keeps phase 4's decisions exactly; the background
pre-search is shipped at the phase-4 budget, as a *speed and robustness* feature (identical decisions, instant,
same on a slow device), not as a strength claim. A test proves a pre-searched decision equals the benchmark
engine's move.

**14:30 – 15:05 – more evidence.** Example decisions with every alternative valued (taking a 21 with the streak
alive, a genuine coin-flip "delay", a STAY worth ≈ 200, an exact case where declining a five-card 21 is worth
+211); the pruning re-check (kept); the neural net at equal time: **−107**; the lower-tail check (low games are
forced busts). Identity check: the shipped engine and phase 4 give the same score on all 200 fresh test decks.
Final 10,000-deck test started on never-used TEST decks.

**15:07 – 15:25 – an independent review (3 reviewers + skeptics).** Fixed: a test that could not fail, a start-up
crash with blocked storage, a stale hidden-tab request, a development-only worker leak, and several analysis-
script issues (none changed a published number; one skeptic's probe confirmed that).

*You:* **"also how much longer do you think till its finished, and are we seeing improvements"**
Claude: about an hour and a quarter in total; **no score improvement** – every candidate lost or tied;
what improved is the product (one strategy, instant decisions, no dropped cards, clear rules).

*You:* **"how many decks have you done"** – Claude: ≈ 6,400 of 10,000 (estimated from CPU time), ≈ 33 min left.

*You:* **"stop at that and lets save usage and time, if within even 100 or 1000 we dont see improvements, then dont
continue, were looking for consistently hitting high score, not a chance at hitting high score"**
Claude stopped the final test and the queued measurements, wrote the stopped state honestly into the docs, and
noted that nothing raised the floor.

*You:* **"give me a report now, what changed, and what could be better"** – the summary in section 1.

*You:* **"so whats the average per game"** – **≈ 8,730** (median 8,900), ±≈ 50, simulated, depends on the
assumed rules.

*You:* **"with the last big prompt, give me a results and claude chat feed"** – this file.

---

## 3. Where things are

| you want… | look at |
|---|---|
| to play | `npm run dev` → http://localhost:5173 |
| what powers Optimal (one switch point) | `src/config/optimalEngine.ts` |
| the rules and their status | `src/config/gameRules.ts` (also in the app menu) |
| the full phase-5 report | `README.md` → "Phase 5 report" |
| every run with its verdict | `sim-results/optimal/NOTES.md` |
| the selection results table | `sim-results/optimal/sel-A-report.md` |
| example decisions with every alternative valued | `sim-results/optimal/examples-optimal-val-102000.md` |
| low / median / high game analysis | `sim-results/optimal/tail-optimal-val-100000.txt` |
