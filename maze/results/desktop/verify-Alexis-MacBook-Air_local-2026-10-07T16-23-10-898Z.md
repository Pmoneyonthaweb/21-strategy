# Desktop verification – Alexis-MacBook-Air.local (NOT Windows)

Darwin 27.0.0 (darwin arm64) · Apple M1 × 8 · 8 GiB · Node v26.9.0 · npm 11.19.1 · commit 85c682a (+8 uncommitted files) · 2026-10-07T16:20:50.152Z

Tests: maze Tests  10 passed | 1 skipped (11) · app Tests  101 passed (101)

App recommendation path (live search, 28 ms budget, engine-error fallback on), 3 alternating fresh-process rounds × 20 games of maze/decks/dev-400.json; medians across rounds:

| | model | first rec. (cold) ms | p50 ms | p95 ms | max ms (worst run) | overruns > budget+50 | fallbacks | errors | avoidable busts | RSS MiB |
|---|---|---|---|---|---|---|---|---|---|---|
| A | streak-full-v2 | 12.9 | 7.47 | 42.9 | 53.58 (66.52) | 0 | 0 | 0 | 0 | 84 |
| B | maze-lin-v1c | 13.5 | 7.76 | 40.06 | 54.28 (58.83) | 0 | 0 | 0 | 0 | 87 |
| C | maze-lin-v2a | 11.5 | 7.54 | 44.9 | 70.06 (80.28) | 1 | 0 | 0 | 0 | 72 |

Undo checks A 120 · B 120 · C 120 · replay documents A 60 · B 60 · C 60

**FAILURES (1):**
* C round 1: game 18 card 30: re-entered card gives the same move after undo
