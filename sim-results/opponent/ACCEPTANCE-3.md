# Phase 15 — value research: criteria declared BEFORE any result (2026-09-27, night)

Goal: raise the engine's expected score and its odds of 9,000+ / 10,000+ games. Phase 14 showed that search changes and
hand-made evaluation tilts do not; the remaining evidence points at the value model's judgement in close mid-game decisions.

## Research lines (all measured the same way)
1. **Rollout-labelled root re-ranker.** Positions sampled from PRODUCTION's own play on TRAIN decks (index 200,000 up –
   an unbiased sample, unlike the opponent's positions), close root decisions only (best two search values within a fixed gap).
   Labels = paired causal rollouts of the top moves (same sampled continuations, continuation policy optimal@nodes=2000+eg=8,
   the labeller of phase 13). A small model over lane-shape features predicts the rollout advantage of a move; at the root the
   engine picks argmax(search value + λ · predicted advantage) among the near-tied moves (`@rerank=`). Fit on TRAIN, held-out
   decks report decision accuracy; the benchmark decides.
2. **Rollout tie-break.** When the best two root values are within a gap, settle the choice with N paired rollouts under a
   cheap policy (`@rolltie=`), deterministic in simulation. First the simulated upside; live engineering only if it is real.
3. **Wider exact endgame (13 cards).** Canonical lane ordering / state-space reduction in the solver; only if a 13-card solve
   becomes cheap enough to finish in the worker between two cards.
4. (Deferred) Refit of the value model with production-strength labels – every previous refit lost points; revisited only if
   line 1 shows rollout labels carry signal the model lacks.

## Deck ranges (never used before)
- Data generation / development: TRAIN 200,000 upward (line 1), TRAIN 300,000 upward (line 2 development runs).
- Screening: VALIDATION 510,000–510,399 (400 decks; production frozen in `base-screen-400.json`). A candidate goes on only if
  its paired mean is > 0.
- Confirmation: VALIDATION 520,000–520,999 (1,000 decks; production frozen in `base-confirm2-1000.json`).
- Ship only if: 95 % CI lower bound > 0 on the confirmation decks, avoidable busts 0.00/game, perfect-deck rate not more than
  1 pp below production, live input path under the 49 ms ceiling (extra work must live in the worker and fit its time).

## Guardrails
- Every candidate is an `@knob=` on production or a named engine in scripts/engines.ts; with the knob absent production is
  bit-identical (asserted by tests). Every number comes with its command line and output file.
- Nothing is fitted, tuned or selected on VALIDATION or TEST decks. Held-out means held-out decks, not held-out rows.
- Losers are reported with their numbers.

## Outcome (2026-09-27, night)
- Line 1 (re-ranker): held-out null, +1.0 ± 1.3 per close decision at best; not screened (no held-out gain).
- Line 2 (rollout tie-break): honest split-half −16.0 ± 2.7 per close decision at 16 rollouts; large votes +8.0 ± 3.5 at 256
  rollouts (257 positions × 512 rollouts) – live-infeasible (≈ 90 s per decision). Research tool only.
- Line 3 (13-card window): screen +17.0 ± 10.0 (510,000–510,399) → confirmation −2.0 ± 4.2 (520,000–520,999). NOT met.
- Solver reductions: exact, off by default; screen not run (stopped by the user).
- Nothing promoted. All knobs default off; production bit-identical (identity check 42,800 / 221 / 0 on the opponent decks).
