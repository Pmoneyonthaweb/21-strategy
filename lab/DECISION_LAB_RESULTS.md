# Decision-lab results

Generated from saved checkpoints by `npx tsx lab/research/summarize.ts`. Nothing in this file is typed in by hand.

## Baseline

`baseline-B` = B · optimal-8 search + maze-lin-v1c (frozen reference); 3 smoke decks (seed 2111010): mean 8300, SD 361, median 8400, P10 8000. Deterministic repeat verified.

## Discovery diagnosis

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** on 12 discovery decks; 624 decisions, 23 actionable, 32 shared continuations. Baseline mean 8729, SD 1256, median 8800, P10 7150.

| Pattern | Decisions | Games | Mean regret | Impact/game (95% cluster interval) | Evidence |
|---|---:|---:|---:|---:|---|
| `root-ordering` | 15 | 8 | 452 | 565 (344 … 799) | moderate |
| `dead-lane-hold` | 2 | 2 | 564 | 94 (78 … 110) | weak |
| `missed-hold-reset` | 2 | 2 | 480 | 80 (73 … 87) | weak |
| `endgame-ordering` | 2 | 2 | 215 | 36 (10 … 62) | weak |
| `endgame-target-tradeoff` | 2 | 2 | 22 | 4 (3 … 4) | weak |

Largest replay IDs (use the command in `diagnosis.md`):

- seed 2111011 index 7 turn 42 — `endgame-ordering`, regret 373 (lower 373, exact): 2 → col 4 → 2 → col 3
- seed 2111011 index 8 turn 23 — `root-ordering`, regret 589 (lower 253): 6 → col 4 → 6 → col 3
- seed 2111011 index 1 turn 38 — `root-ordering`, regret 480 (lower 239): A → col 2 → A → col 4
- seed 2111011 index 0 turn 32 — `root-ordering`, regret 588 (lower 220): A → col 1 → A → col 3
- seed 2111011 index 9 turn 23 — `root-ordering`, regret 570 (lower 147): T → col 3 → T → col 1
- seed 2111011 index 0 turn 29 — `dead-lane-hold`, regret 466 (lower 146): 2 → col 1 → STAY col 4, 2 → col 4

## Screening selection

Rule: complete 400 pairs + both guardrails + paired mean > 0; finalist = highest paired mean among advancing.

- Advance: `deep-search-32k` Δ 57.6 (95% CI -37.3 … 151.1)
- Advance: `pure-mean-endgame` Δ 2.1 (95% CI -16.4 … 21.6)
- Reject: `hold-any-300` Δ -356.4 (95% CI -498.4 … -205.1); GUARDRAIL_FAIL
- Reject: `hold-reset-300` Δ -51.5 (95% CI -154.4 … 52.5); INCONCLUSIVE

Frozen finalist: **`deep-search-32k`** (C3 · 32k-node search + close boost 4 (compute test), hash `1513da57f957`). Freeze this candidate in lab/experiments/decision-lab-v1-validation.json and run validation.

## Runs

| Stage | Candidate | Pairs | Mean base → cand | Mean Δ (95% CI) | MDE80 | Median base → cand | SD base → cand | Wins/Ties/Losses | P10 base → cand | <6,000 base → cand | Busts/game | 5-card rows/game | 5-card 21s/game | Holds/game | Longest streak | p95 decision ms | Runtime ms/game | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| screen | `deep-search-32k` | 400/400 | 8807 → 8865 | 57.6 (-37.3 … 151.1) | 132.9 | 9050 → 9050 | 1411 → 1456 | 132/148/120 | 7145 → 7200 | 2.5% → 2.3% | 0.28 → 0.28 | 0.74 → 0.76 | 0.64 → 0.61 | 1.73 → 1.74 | 2.86 → 2.90 | 56.9 → 632.2 | 4176 → 8261 | **INCONCLUSIVE** |
| screen | `hold-any-300` | 400/400 | 8807 → 8451 | -356.4 (-498.4 … -205.1) | — | 9050 → 8600 | 1411 → 1336 | 128/40/232 | 7145 → 6700 | 2.5% → 4.8% | 0.28 → 0.48 | 0.74 → 0.81 | 0.64 → 0.64 | 1.73 → 1.98 | 2.86 → 2.73 | 47.5 → 46.4 | 3603 → 2277 | **GUARDRAIL_FAIL** |
| screen | `hold-reset-300` | 400/400 | 8807 → 8756 | -51.5 (-154.4 … 52.5) | 149.0 | 9050 → 9000 | 1411 → 1342 | 102/187/111 | 7145 → 7090 | 2.5% → 2.3% | 0.28 → 0.30 | 0.74 → 0.78 | 0.64 → 0.68 | 1.73 → 1.86 | 2.86 → 2.84 | 45.5 → 45.0 | 3436 → 3050 | **INCONCLUSIVE** |
| screen | `pure-mean-endgame` | 400/400 | 8807 → 8809 | 2.1 (-16.4 … 21.6) | 27.0 | 9050 → 9050 | 1411 → 1412 | 23/356/21 | 7145 → 7145 | 2.5% → 2.5% | 0.28 → 0.28 | 0.74 → 0.74 | 0.64 → 0.61 | 1.73 → 1.74 | 2.86 → 2.85 | 51.8 → 51.2 | 3848 → 3427 | **INCONCLUSIVE** |
| smoke | `deep-search-32k` | 20/20 | 8640 → 9018 | 377.5 (110.0 … 685.0) | — | 8575 → 9225 | 1011 → 1258 | 9/8/3 | 7440 → 7260 | 0.0% → 0.0% | 0.15 → 0.20 | 1.10 → 0.85 | 0.30 → 0.45 | 1.75 → 1.55 | 2.65 → 2.85 | 40.5 → 430.4 | 2970 → 5730 | **GUARDRAIL_FAIL** |
| smoke | `hold-any-300` | 20/20 | 8640 → 8843 | 202.5 (-247.5 … 645.0) | — | 8575 → 9000 | 1011 → 1302 | 10/3/7 | 7440 → 7000 | 0.0% → 0.0% | 0.15 → 0.40 | 1.10 → 0.85 | 0.30 → 0.80 | 1.75 → 1.95 | 2.65 → 2.85 | 39.3 → 34.6 | 2937 → 1900 | **GUARDRAIL_FAIL** |
| smoke | `hold-reset-300` | 20/20 | 8640 → 8653 | 12.5 (-255.0 … 285.0) | — | 8575 → 8400 | 1011 → 1182 | 4/13/3 | 7440 → 7395 | 0.0% → 0.0% | 0.15 → 0.20 | 1.10 → 1.10 | 0.30 → 0.35 | 1.75 → 1.85 | 2.65 → 2.75 | 37.3 → 35.4 | 2896 → 2351 | **INCONCLUSIVE** |
| smoke | `pure-mean-endgame` | 20/20 | 8640 → 8725 | 85.0 (0.0 … 255.0) | — | 8575 → 8625 | 1011 → 1017 | 1/19/0 | 7440 → 7440 | 0.0% → 0.0% | 0.15 → 0.15 | 1.10 → 1.05 | 0.30 → 0.35 | 1.75 → 1.75 | 2.65 → 2.75 | 38.0 → 37.0 | 3024 → 2951 | **INCONCLUSIVE** |

## Identity pinned by these reports

- Git commit: `69f1f0acac82aa4896178f92f45264b00cdab276` (dirty: true)
- Source file hash: `225d8d7cf81212b1b61003cc455de0ff6bd15e5d776623d5a6cdfbf01dc08224`
- Rules: `r130489e2`

An interval containing zero is inconclusive. A positive point estimate is not a promotion; only the predeclared holdout rule can promote.
