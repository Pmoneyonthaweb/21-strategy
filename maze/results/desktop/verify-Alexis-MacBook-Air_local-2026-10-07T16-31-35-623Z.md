# Desktop verification – Alexis-MacBook-Air.local (NOT Windows)

Darwin 27.0.0 (darwin arm64) · Apple M1 × 8 · 8 GiB · Node v26.9.0 · npm 11.19.1 · commit 85c682a (+15 uncommitted files) · 2026-10-07T16:28:46.470Z

Tests: maze Tests  10 passed | 1 skipped (11) · app Tests  101 passed (101)

App recommendation path (live search, 28 ms budget, engine-error fallback on), 3 alternating fresh-process rounds × 20 games of maze/decks/dev-400.json; medians across rounds:

| | model | first rec. (cold) ms | p50 ms | p95 ms | max ms (worst run) | overruns > budget+50 | fallbacks | errors | avoidable busts | RSS MiB |
|---|---|---|---|---|---|---|---|---|---|---|
| A | streak-full-v2 | 22.5 | 8.84 | 49.21 | 65.87 (66.55) | 0 | 0 | 0 | 0 | 88 |
| B | maze-lin-v1c | 19 | 8.66 | 49.15 | 49.91 (55.33) | 0 | 0 | 0 | 0 | 88 |
| C | maze-lin-v2a | 20.1 | 8.48 | 49.15 | 51.39 (54.04) | 0 | 0 | 0 | 0 | 87 |

Undo checks A 120 · B 120 · C 120 (different search depth on re-entry under the wall-clock budget, not a failure: A 2 · B 0 · C 0) · replay documents A 60 · B 60 · C 60

**No failures.**
