# Full report – Offline "maze" knowledge for the 21 engine (2026-10-05 – 2026-10-06)

Repository `Pmoneyonthaweb/21-strategy`, directory `maze/`, branch `claude/affectionate-lovelace-nph8by`.
Everything ran in a Claude Code cloud container (Intel Xeon 2.1 GHz × 4 cores, 15.7 GiB, Linux, Node 22). **Nothing was
run on the Windows desktop**, and every score below is an **untimed simulator benchmark** (no game clock).

---

## 1. Summary

| | What it is | Result |
|---|---|---|
| **A** | Optimal-8, the app's engine before this project and still the app DEFAULT | baseline |
| **B** | `maze-lin-v1c` – Optimal-8 with a leaf model re-trained offline on "maze" labels (v1) | **better than A: +58.8 [+28.1, +91.0] (5,000 decks) and again +53.2 [+22.0, +85.0] on 5,000 fresh decks – independently verified. Current best model.** |
| **C** | `maze-lin-v2a` – B re-trained on far more precise labels (v2) | **better than A: +77.2 [+43.0, +113.2]; vs B: +24.0 [−1.8, +50.2] – not confirmed (the predeclared test failed narrowly).** |

(± figures are mean points per game, paired on identical decks, with 95 % bootstrap intervals.)

* The maze approach works: re-training the engine's leaf evaluator on offline action values raised the average by about
  **+50 – 60 points per game** over Optimal-8, with fewer busts and fewer bad games, at no speed cost.
* A second, more careful round (C) is probably slightly better again (+10 … +25 per game over B), but that is below what
  a 5,000-deck test can resolve, so by the rules fixed in advance **B remains the best reported model**.
* The app was **not changed**: the default is still Optimal-8; B is the selectable "Maze knowledge engine".
* About +50–80 points is ≈ 0.6–0.9 % of an ~8,800 average – invisible in one game (single decks swing by thousands),
  a steady edge over many.

---

## 2. What the project did

The "maze" is the tree of every way a game can continue: each allowed placement of a card, every card that can come
next (weighted by how many are left), and so on. Optimal-8 searches part of that tree live and estimates the rest with a
learned "leaf" model. This project computed values in the tree **offline** – exactly where the remaining game is small,
by sampled continuations elsewhere – and trained a better leaf model from them. Everything else (search, settings,
no-avoidable-bust rule, exact endgame) stayed identical, so differences in play come from the leaf model alone.

Rules of the work: future cards are never visible to the engine or the labels (sampled futures come from the remaining
counts with separate random streams); labels are kept honest by kind (exact / rollout / truncated); evaluation decks are
reserved before training and never used for tuning; acceptance criteria are committed before each final run; results
are verified independently.

---

## 3. Phase v1 (2026-10-05): from Optimal-8 to B

**Built:** rules verified from source (`docs/RULES.md`); baseline frozen (`docs/BASELINE.md`); a Rust exact solver that
agrees with the app's solver to the point (150 positions, 993 action values, |Δ| = 0) plus brute-force tests; a resumable,
sharded dataset generator; a trainer (prior-regularised refit of the app's own 103-feature model); export into the app
with a safe fallback; paired benchmark + bootstrap tools.

**Findings on the way:**
* Exact values are practical only for the last ~10 cards – where Optimal-8 is already exact live – so new knowledge for
  the middle game had to come from sampled continuations.
* A reproducibility bug in rollout labels (a shared solver memo) was found by the tests and fixed before use.
* Rollout labels are very noisy (≈ 300 points per action); truncated rollouts halved that.
* A table of exactly solved positions was never hit on new decks (0 / 1,188) – no lookup tables.

**Data and selection:** 8,711 labelled decisions (gen-v2 + gen-v3); four fits; the most conservative (`maze-lin-v1c`)
was best on 800 development decks (+74) and was frozen as B.

**Final tests (predeclared):**
| test | B − A | verdict |
|---|---|---|
| 1,000 reserved decks | +49.8 [−23.9, +118.7] | inconclusive |
| 5,000 fresh decks (confirmation) | **+58.8 [+28.1, +91.0]** | **all criteria passed** |

B also had more Perfect games (79.1 % vs 77.4 %), fewer games below 6,000 (113 vs 126), 0 avoidable busts and the same
live speed (p95 ≈ 49 ms).

---

## 4. Phase v2 (2026-10-06)

### 4.1 Independent verification of v1 (`docs/VERIFICATION.md`)
* Every recorded game was **re-simulated move by move with the app's UI game engine** (a different implementation from
  the simulator) and all statistics were recomputed in Python, sharing no code with the original comparison script.
* Result: **0 problems** – each of the 5,000 decks has exactly one game per engine (the shard interrupted by a container
  restart was neither lost nor duplicated), every score reproduced, **0 avoidable busts** (checked by the UI engine
  itself). Means 8,782.04 vs 8,840.83, paired +58.79, every rate and count matched; an independent bootstrap gave
  [+26.5, +90.0] (reported [+28.1, +91.0] – normal resampling variation).
* Code: the confirmation ran the frozen commit's code throughout; model hashes unchanged.
* **Timestamp question:** the report said the confirmation rules were "written 18:25" while the run started 18:24. Git
  shows the rules committed at **18:23:39** and the run starting at **18:23:47** – the order was genuine; "18:25" was an
  approximate time typed into the text. A 4-deck smoke test at 18:21 was disclosed at the time. The original text was
  left unchanged; the explanation was added as REPORT Part 4b.
* **The one "expected fail" app test** is a deliberate marker (since the first version) for a weakness of the old V1
  heuristic engine; Optimal-8, B and C all play that position correctly.
* All earlier deck sets were declared **consumed** (development evidence only); two fresh sets were reserved before any
  v2 work: final3 (1,000 decks) and final4 (5,000 decks).

### 4.2 Finding the bottleneck
| question | evidence | conclusion |
|---|---|---|
| Is search depth the limit? | earlier work: 4× the search nodes gave only +20 ± 24; B's +59 came from the leaf | no |
| Is model capacity / representation the limit? | with v1 labels, B's remaining error between moves could not be told apart from label noise in the early and middle game; a linear residual fit removed ~21 % of the excess, a small neural net ~0; 113 features instead of 103 changed nothing in play (−7 vs B on 800 decks) | no – the labels were too noisy to show what to learn |
| Are the labels the limit? | label noise ≈ 147 points between moves vs ≈ 59 points of real model error | **yes – label precision** |
| How wrong is B actually? | against the new precise labels, B's deep search is significantly wrong in only **≈ 3 %** of close decisions | the remaining headroom is small |

### 4.3 Better labels: a luck control variate
At each dealt card of a sampled continuation, its "luck" (how much better or worse than average that card was, judged
by the model) is subtracted. The correction has exactly zero mean, so the labels stay unbiased, but much of the noise
disappears:
* full continuations: variance ÷ **2.2**; truncated continuations: variance ÷ **7.6** – together ≈ 30× less noise than the
  v1 rollouts at about a fifth of the cost. Unbiasedness tested (unit test + measured corrections).
* New dataset **gen-v4**: 11,170 decisions from B's own play, labelled with B as the continuation policy (median label
  error 45 points, vs 95 / 306 before). All datasets are committed with a manifest.

### 4.4 Decision study (first moves where A and B disagree)
110 positions sampled by game stage, every allowed move valued on shared, luck-corrected futures:
B's move is worth **+30 ± 29** points per disagreement on average (+28 per game from the first disagreement alone), best
in 55 / 107 positions vs 36 for A; B's edge is in the early and middle game. It supports B's gain at the level of
individual decisions – and shows that huge single-deck swings come from near-tied moves followed by luck.

### 4.5 Building C
Three fits were fixed in advance (new labels alone; all data; all data + 113 features) and played on 800 development
decks. The best, **maze-lin-v2a** (new labels alone), scored +71 [+7, +137] over B there – but on a stronger
development check (5,000 consumed decks) that shrank to **+10.8 [−16.7, +37.7]** (winner's curse). It was still the best
candidate and was frozen as C; the predeclaration stated in advance that the fresh test would most likely be
inconclusive (≈ 10 % power at that effect size).

### 4.6 Fresh evaluation (predeclared, REPORT Parts 5 – 7)
**final3 – 1,000 fresh decks (preliminary):** C − B +9.8 [−48.0, +68.6]; C − A +22.9 [−55.0, +101.8]; B − A +13.2
[−58.3, +85.0] – all inconclusive.

**final4 – 5,000 fresh decks (primary confirmation):**

| metric | A Optimal-8 | B maze-lin-v1c | C maze-lin-v2a |
|---|---|---|---|
| Mean | 8,805 | 8,858 | 8,882 |
| Median | 9,000 | 9,050 | 9,050 |
| 10th percentile | 7,100 | 7,150 | 7,200 |
| Games ≥ 9,000 | 52.0 % | 53.5 % | 53.9 % |
| Games < 6,000 | 112 | 102 | 95 |
| Perfect (no bust) | 77.5 % | 79.2 % | 79.8 % |
| Busts / game (all forced) | 0.30 | 0.27 | 0.26 |
| Avoidable busts · failed games | 0 · 0 | 0 · 0 | 0 · 0 |

| paired, 5,000 decks | mean | 95 % interval |
|---|---|---|
| **C − B (primary)** | **+24.0** | **[−1.8, +50.2]** |
| C − A | +77.2 | [+43.0, +113.2] |
| B − A | +53.2 | [+22.0, +85.0] |

| criterion | result | verdict |
|---|---|---|
| correctness: tests, parity, 0 avoidable busts, 0 failures | app 636 tests + 1 intentional expected fail, maze 11/11, Rust 6/6, parity exact; 0 / 0 | pass |
| improvement: lower bound of C − B > 0 | −1.8 (independent check −2.2) | **fail** |
| latency / memory (median of 3 runs) | p95 49.0 vs 49.1 ms, max 50.2 ms, load 29 vs 30 ms, +52 vs +55 MiB | pass (cloud only) |
| low tail vs B | P10 7,200 vs 7,150; < 6,000: 95 vs 102 | pass |

Independent re-simulation of final3 and final4: 0 problems, 0 avoidable busts. A difference study of C vs B on final4
again shows the biggest per-deck swings (±6,000 – 7,600) starting at first differing moves whose expected values are
within noise of each other.

**Verdict:** C is not shown to be better than B; **B remains the best reported model**. B's gain over A is confirmed a
second time on fresh decks, and C is clearly better than A.

---

## 5. What was learned
1. Offline maze knowledge improves the engine – the gain is real, repeated on two independent 5,000-deck sets.
2. The binding limit was **label precision**, not search depth or model size; a luck control variate removes most of the
   label noise without bias and is the most useful new tool from v2.
3. The engine is already close to what these labels can identify (≈ 3 % significant errors in close decisions), so
   further gains from the same approach are small – C's edge over B is probably +10 … +25 points per game.
4. Measuring effects that small needs ≈ 20,000 paired decks; single decks are dominated by luck after the engines'
   first difference.
5. Cloud practicalities: the container was reclaimed five times; every long job was sharded, resumable and committed as
   it went, so no finished work was lost.

---

## 6. State of the app and what is pending
* **App default: Optimal-8 (A), unchanged.** Menu → Engine → "Maze knowledge engine" selects B. C is a benchmark engine
  only.
* **Pending:** timing on the Windows desktop (all latency here is cloud-only) – commands in `docs/WINDOWS.md` §10.
* **Options (the owner's decision):**
  * Stop here – B is verified; C is at least as good as B and clearly better than A.
  * Settle C vs B with a predeclared ≈ 20,000-deck paired test on freshly reserved decks (≈ 7 h overnight on the
    desktop; steps in `HANDOFF.md`).
  * Make C the selectable maze engine instead of B ("not worse than B, better than A") – beyond the predeclared rule,
    so not done.

---

## 7. Where everything is
| | |
|---|---|
| Formal report with all predeclared criteria | `maze/docs/REPORT.md` (Parts 1 – 7) |
| Lab notebook | `maze/docs/EXPERIMENTS.md` (E0 – E13, V2-E1 – E11) |
| Verification | `maze/docs/VERIFICATION.md` |
| Engine identities and hashes | `maze/docs/IDENTITIES.md` |
| Resume / next steps | `maze/HANDOFF.md` · Windows: `maze/docs/WINDOWS.md` |
| Raw results, per-deck CSVs, replays | `maze/results/` (final, final2, final3, final4, dev, dev-final2) |
| Datasets (+ manifest) | `maze/data/gen-v2`, `gen-v3`, `gen-v4`, `maze/data/MANIFEST.json` |
| Models | `src/strategies/generated/maze-lin-v1c.ts` (B), `maze-lin-v2a.ts` (C), `maze/artifacts/` |
