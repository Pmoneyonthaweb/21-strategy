# REPORT – maze knowledge vs Optimal-8 on the reserved 1,000 decks

## Part 1 – PREDECLARED (written 2026-10-05, before any maze model was trained; committed before the final run)

**Decks.** `maze/decks/final-1000.json` (set SHA-256 `75f8da6bdb47808db5c1f65dfadcf9774bd0504d57bd19cd1c109c5b035985bc`):
1,000 unique shuffles of the 52-card rank deck (4 × A–9, 16 ten-value), `shuffledDeckIndices(createRng(deriveSeed(8000001, i)))`
– the app's own generator. Whether the real game shuffles the same way is unknown; uniform shuffles are assumed.
Never used for training, tuning or model selection.

**Engines.** OLD = `optimal` (frozen Optimal-8, docs/BASELINE.md). NEW = `optimal@m=<frozen candidate>` – the same search,
settings, safety restriction and endgame, only the leaf value model replaced. Both use `OPTIMAL_SIM_SEARCH`
(deterministic 8,000-node budget). Because the candidate is the same model class (same 103 features, same inference
code), the cost per node is the same; the equal-budget comparison (A) and the practical-settings comparison (B)
therefore coincide in the simulator, and app-facing latency is measured separately for both models with the app's
live path (28 ms budget). Untimed score benchmark: the game clock is not modelled.

**Run.** `scripts/pairedBenchmark.ts --engines optimal,<new> --decks maze/decks/final-1000.json --games 1000 --threads 3`
(both engines in one invocation, same thread partition), then `maze/scripts/compare.ts` (paired bootstrap, 10,000
resamples, fixed seed), per-deck CSV, replays and the difference study.

**Acceptance criteria – ALL must hold to call NEW stronger and make it the app's default engine:**
1. Correctness: maze tests, app tests and the Rust parity check pass on the committed code; 0 avoidable busts and
   0 failed games for NEW on the final decks.
2. Improvement: the **lower bound of the 95 % paired bootstrap interval of the mean score difference (NEW − OLD) > 0**.
3. Latency / resources (app live path, same machine, idle): NEW's p95 decision time ≤ OLD's p95 + 5 ms and NEW's
   maximum ≤ 100 ms; model artifact ≤ 1 MB; first-recommendation (load) time ≤ OLD's + 50 ms.
4. Low tail: NEW's 10th-percentile score ≥ OLD's − 100 points, and NEW's number of games below 6,000 ≤ OLD's × 1.2 + 2.

If 2 fails, the result is reported as inconclusive (or worse), NEW stays an experimental, explicitly selected engine,
and the final decks are spent: a revised candidate needs fresh held-out decks. No tuning on these results.

**Frozen candidate (recorded before the final run):** `maze-lin-v1c` – prior-regularised refit of streak-full-v2
(λ 30, β 1, α 0) on gen-v2 + gen-v3; `src/strategies/generated/maze-lin-v1c.ts` sha256
`9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`, model.json
`b2c29f43a044cfe832fe09a53e7f6d7b203fdff776ba1685a6282380c35031c1`. Chosen on the dev decks only (EXPERIMENTS E10 – E11).

## Part 2 – results
(running)
