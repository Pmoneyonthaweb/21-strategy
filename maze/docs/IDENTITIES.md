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
| **C** | New experimental candidate | – (selected later, recorded here before its final evaluation) | – | – |

Primary question: does C beat B? Secondary: C vs A. A C that beats A but loses to B is not an improvement.
The app default is A ("triumph" preset); B is the selectable "Maze knowledge engine" (`src/config/mazeEngine.ts`). This
work does not change the default.
