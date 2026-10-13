# Frozen engine identities (2026-10-06)

All three use the same rules (`GAME_RULES`, rules version `r130489e2`), the same action restriction
(`PRODUCTION_SAFETY = SAFE_EVERYWHERE`: no avoidable bust at the root, in the tree, in the exact endgame), the same
search code (`strategyEngineV2.ts` bebc582d…a32, `endgameSolver.ts` 51fb573e…c17, `features.ts` fce27017…200) and, unless
stated, the same settings (`OPTIMAL_SIM_SEARCH` in the simulator: 8,000-node budget; `OPTIMAL_LIVE_SEARCH` in the app:
28 ms budget). Benchmark engine names are what `scripts/pairedBenchmark.ts --engines` accepts.

| | identity | benchmark name | leaf model file (sha256) | frozen at commit |
|---|---|---|---|---|
| **A** | Original Optimal-8 | `optimal` | `src/strategies/generated/streak-full-v2.ts` 59ddfa02d401aea46806f486c577179a0ed883e4267a7a8dca144b9be4ffca1d | 98228fa (docs/BASELINE.md) |
| **B** | Current best: maze-lin-v1c, UNCHANGED | `optimal@m=maze-lin-v1c` | `src/strategies/generated/maze-lin-v1c.ts` 9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a (model.json b2c29f43a044cfe832fe09a53e7f6d7b203fdff776ba1685a6282380c35031c1) | c7e2195 |
| **C** | maze-lin-v2a: round-2 refit of B on gen-v4 (B-played states, luck-corrected truncated labels h 6, K 16, B as π_c / tail / control-variate model), prior = B, λ 10, β 1, α 0.1, 103 features | `optimal@m=maze-lin-v2a` | `src/strategies/generated/maze-lin-v2a.ts` 2432ca10c2a355ab4685362dfb109d6821193202ffba33f8b7142b61daa66daa (model.json 06fc84e9be1a3791e261f6ebdae1128852e739b5db5863d832ca771cc58ce1e9) | this commit (REPORT Part 5) |

Primary question: does C beat B? Secondary: C vs A. A C that beats A but loses to B is not an improvement.
The app default is A ("triumph" preset); B is the selectable "Maze knowledge engine" (`src/config/mazeEngine.ts`). This
work does not change the default.

## Outcome of the v2 evaluation (REPORT Part 7, 2026-10-06)
C − B on the fresh 5,000-deck confirmation +24.0 [−1.8, +50.2]: the predeclared improvement criterion failed narrowly.
**B remains the current best reported model.** C − A +77.2 [+43.0, +113.2]; B − A +53.2 [+22.0, +85.0]. App unchanged.

## windows-v3 (2026-10-13): research finalist D frozen (research engine only – not in any app menu)
| | identity | benchmark name | leaf model file (sha256) | frozen at commit |
|---|---|---|---|---|
| **D** | maze-lin-v3b: round-3 refit of C on gen-v4 + gen-v5 (C-played states, luck-corrected truncated labels h 6, K 32, C as π_c / tail / control-variate model), prior = C, λ 10, β 1, α 0.1, 103 features | `optimal@m=maze-lin-v3b` | `src/strategies/generated/maze-lin-v3b.ts` 8e929056d1e7bb9d40d615193ebe031c6f57fb9d1645370bb5a1fb796aa72d18 (model.json 4d7462c8c1e3d3bc866215c113ed23626a3273e8bd56937c20418a3ae2905811) | research/windows-v3 REPORT §4 (export commit 1268b2a) |

Same rules (r130489e2), search settings, safety and information as A / B / C. Note: `strategyEngineV2.ts` and
`endgameSolver.ts` at the windows-v3 commits (a77f2951…, 800e94c9…) differ from the hashes above by the Blitz
undo-reliability commits c01351a / 325eb4f only (opt-in strict-budget mode for the Blitz recovery planner; default path
unchanged). Primary question of the round: D vs B on final5-20000; D vs C only if D vs B passes every criterion.
