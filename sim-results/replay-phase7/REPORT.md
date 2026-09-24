# Phase 7 — automatic game history, replay export, and a fair look at three engine candidates

Date: 2026-09-23. Production engine before and after this work: **optimal-4** (`p4`: phase-4 search,
model `streak-full-v2`, corrected rules, no bust filter).

Acceptance criteria were written down BEFORE any candidate was run — see `ACCEPTANCE.md` in this folder.

## 1. Screening — 100 paired decks, VALIDATION 400,000–400,099 (2 minutes)

Every engine played exactly the same 100 shuffled decks, scored with the real rules.

| | production `optimal` | `@close=200+boost=4` | `@easy=150` | `@filter=1+tie=25` |
|---|---|---|---|---|
| Average score | **8,774** ±228 | 8,715 ±222 | 8,766 ±229 | 8,713 ±231 |
| Median | 8,850 | 8,800 | 8,800 | 8,850 |
| P10 | 7,150 | 7,150 | 7,150 | 7,000 |
| Perfect runs | 69.0 % | 71.0 % | 69.0 % | **76.0 %** |
| Busts / game | 0.50 | 0.49 | 0.50 | **0.31** |
| Deck completed | 99.0 % | 99.0 % | 99.0 % | 100.0 % |
| ≥ 9,000 | 46.0 % | 44.0 % | 46.0 % | 45.0 % |
| Streak points / game | 1,548 | 1,485 | 1,540 | 1,443 |

Paired differences against production (same decks, so the comparison is not deck luck):

| candidate | mean difference | 95 % CI | wins / ties / losses |
|---|---|---|---|
| deeper look at close decisions (`close=200+boost=4`) | **−58.5** | −172.5 … +55.5 | 9 % / 78 % / 13 % |
| stop deepening only on a clearer lead (`easy=150`) | **−7.5** | −26.5 … +11.5 | 1 % / 98 % / 1 % |
| risk-aware tie-break (`filter=1+tie=25`) | **−61.0** | −150.4 … +28.4 | 8 % / 75 % / 17 % |

Reading: no candidate is better. Two are worse by roughly 60 points per game, and the third changes
almost nothing (98 % of the 100 games were identical move for move). The risk-aware tie-break repeats
the phase-6 finding in miniature: it really does buy safety (0.31 instead of 0.50 busts per game,
+7 pp Perfect runs) and really does pay for it in points — this time about 61 per game, the same size
of trade as phase 6's −53. It is a different objective, not a better engine for the declared one.

## 2. Final — 1,000 fresh paired decks, VALIDATION 410,000–410,999

Finalist: `@easy=150` (the only candidate not clearly worse in screening). Decks used nowhere else in
this project (earlier work used 0–120,000 and 300,000–319,999; screening used 400,000–400,099).

| | production `optimal` | `@easy=150` |
|---|---|---|
| Average score | **8,819** ±73 | 8,806 ±74 |
| Median | 8,900 | 8,900 |
| P10 | 7,350 | 7,300 |
| Perfect runs | 76.5 % | 76.1 % |
| Busts / game | 0.36 | 0.37 |
| Deck completed | 99.3 % | 99.2 % |
| ≥ 9,000 | 49.4 % | 49.5 % |
| STAY used / game | 1.80 | 1.81 |
| Streak points / game | 1,505 | 1,505 |
| Runtime (1,000 games, 7 threads) | 198 s | 186 s |

**Paired difference: −12.4 points per game (95 % CI −26.0 … +1.2). 95.0 % of the games were identical
move for move; the candidate won 1.8 % and lost 3.2 %.**

VERDICT: **not promoted. optimal-4 stays the production engine.** Criterion 1 fails — the paired mean is
negative and its confidence interval includes zero, so there is no evidence of improvement (and a hint of
the opposite). Nothing else needed checking after that.

Live latency is unchanged either way: all three candidates keep the same node and time budgets, and the
production path (28 ms live search, background pre-search, exact endgame for the last 10 cards) was not
touched by this phase at all.

## 3. What was NOT done, and why

- **No retraining.** Phases 5 and 6 already showed refits on the engine's own games and a small neural
  network make play worse, and the brief explicitly warns against re-running those under new names.
- **No new search feature.** All three candidates are configuration changes to the existing search, so
  the live latency budget (28 ms, background pre-search) is unchanged by construction.
- **No hindsight training.** The observed-game fixture referenced by the brief was not delivered with
  it (only the brief itself arrived), so nothing in this phase used hindsight labels — and nothing
  would have: a known-order hindsight best move is not a live label.
- **No deck fishing.** One screening set, one final set, both declared in advance.

## 4. Honest labels used in this report

- **Known-order hindsight opportunity** — what a solver achieves after seeing the whole deck. Not used
  here as evidence about live play.
- **Estimated decision regret** — expected-score difference against a stated causal reference, with its
  uncertainty. The paired differences above are of this kind, and their CIs are given.
- **Forced immediate bust** — no legal non-busting play or hold exists. Distinct from "the engine chose
  to bust", which optimal-4 does on purpose when the rest of the deck is worth more.
