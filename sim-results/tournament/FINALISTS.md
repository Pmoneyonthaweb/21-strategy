# Tournament finalists — chosen mechanically from stage 1, written BEFORE the final

Stage 1 (26 engines, 300 paired decks, VALIDATION 460,000–460,299): `stage1-leaderboard.md`.
Determinism check: production's 300 per-deck scores are identical in the phase-10 run and the T2 run (different
commits, same decks) — `stage1-leaderboard.json`.

Rule (ACCEPTANCE.md): the three engines with the highest paired mean vs the control.

| rank | engine | stage-1 paired mean vs production (95 % CI) |
|---:|---|---:|
| 1 | `p4open` | +107.2 (+22.6 … +191.8) |
| 2 | `p4` | +80.0 (−9.3 … +169.3) |
| 3 | `p4safe` | +48.0 (−38.6 … +134.6) |
| (4, not a finalist) | `optimal@nodes=16000` | +47.7 (−40.7 … +136.0) — 0.3 points behind #3 |

Note, stated before the final: #3 and #4 are tied to within 0.3 points; the declared rule is applied as written.
All three finalists come from the phase-4 engine family (p4open = production without the no-avoidable-bust rule;
p4 = the same with the 10-card exact endgame; p4safe = p4 with the rule). Stage-1 leaders are optimistic by
construction (best of 25 noisy estimates), so their stage-1 margins are expected to shrink.

Final: `optimal` (control) + the three finalists on VALIDATION 470,000–470,999 (1,000 decks never used by any
phase), 4 threads, scored with the real rules. Decision rule unchanged from ACCEPTANCE.md: winner = highest final
average; it replaces production only if its paired gain over the control has a Bonferroni (3 comparisons, ±2.39 SE)
lower bound above 0 and Perfect rate / P10 / avoidable busts do not get materially worse.
