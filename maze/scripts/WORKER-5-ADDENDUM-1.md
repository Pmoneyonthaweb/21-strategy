# Worker 5 — addendum 1 (harness definition, before any Stage-1 value analysis)

**Written after the Stage-1 search harness raised a guard, and before the value phase, the Stage-1 summary or any
score table existed.** No decision value, game score, disagreement rate or Stage-1 aggregate had been computed when this
was written; the only observation was a move mismatch raised by the arm-B assertion.

## What happened

The predeclared plan (§2.2) says every arm's move is `pickBest` on the production move list and that the script asserts
B's arm reproduces `chooseForSimulation`. For the three **main** bands (early/middle/late: 2,700 arm records) that
assertion held exactly. At the **endgame** band (card index 42, 9 cards to come) it failed on the 11th decision: the
selection-time policy chose move 2, a cold 40,000-state re-solve of the same frozen state chose move 3.

Cause, from the engine code and the two runs: B's simulation policy calls `ponder()` after every decision, which
pre-solves the position after the chosen move with a **2,000,000-state** budget into the shared `EndgameSolver` memo
(`OPTIMAL_SIM_SEARCH.endgame.ponderExpanded`; `strategyEngineV2.ponder`). Inside the 12-card window that memo is warm
when the next decision arrives, so B's in-game solve can complete where a cold process, with the same 40,000-state cap,
does not (and then falls back to the ordinary search). The same effect makes arm order matter inside one process.

## Decision (does not change the question, the bands, the samples or the gates)

All three endgame arms are measured **cold on the same frozen state**, in **separate processes** (already predeclared
for memo isolation). The **B arm is the cold 40,000-state solve** on that state, not the selection-time move. Each
endgame record stores `matchesSelectionPolicy`, and the summary reports how often the cold arm reproduces B's warm
in-game move, so the discrepancy is measured rather than hidden.

This is the correct isolation for the Stage-1 question ("does the 40,000-state cap change the move?"): every arm sees
the same state with an empty memo. It is **not** a claim that B plays the cold move in a real game — the live app
pre-solves the endgame in a worker with 2,500,000 states, and the simulation ponds, so the warm move is the one B
actually plays. The report will state both.

No other rule changes: bands, selection rule, arms, sample sizes, CRN valuation, sequential bounds, gates, seeds and
caps stand exactly as frozen in `WORKER-5-PLAN.md` (commit `d05dd71`).
