# VERIFICATION of the reported maze-lin-v1c results (2026-10-06, cloud container)

Purpose: check the results in REPORT.md Parts 2 and 4 WITHOUT the benchmark's own record arrays or `compare.ts`.

## Method (independent of the code that produced the reported numbers)
1. `maze/scripts/verifyReplays.ts` re-simulates every game from the REPLAYS (dealt cards + chosen move per card)
   with the app's UI game engine `src/engine/gameEngine.ts applyCard` – a separate implementation from the compact
   simulator (`compactGame.ts`) the benchmark played with. Per engine it checks: each deck index appears exactly once
   across all shard directories, the dealt cards equal the deck file's order, every move is accepted, the game ends
   exactly where the replay ends, and the re-simulated final score equals the recorded one. It also counts AVOIDABLE
   busts itself: a bust is avoidable if any other move the UI engine accepts for that card would not have busted.
2. `maze/scripts/stats_independent.py` computes every statistic from the re-simulated per-deck CSV in Python (own
   percentile rules, own bootstrap with `random.Random(20261006)`, own deck-file hash check). It shares no code with
   `compare.ts`.

## Results
**5,000-deck confirmation (`decks/final2-5000.json`, set hash e16c8871…d54d verified, 0 duplicate decks):**
0 problems – 5,000 games per engine from 20 shard directories, none missing or duplicated (the restarted shard 3,250
left exactly one result per deck), every score reproduced by the UI engine.

| | optimal (A) | optimal@m=maze-lin-v1c (B) | reported |
|---|---|---|---|
| mean | 8,782.04 | 8,840.83 | 8,782 / 8,841 ✔ |
| median | 9,000 | 9,000 | ✔ |
| P10 (linear and nearest-rank agree) | 7,050 | 7,150 | ✔ |
| ≥ 9,000 | 50.16 % | 51.60 % | 50.2 / 51.6 ✔ |
| < 6,000 | 126 (2.52 %) | 113 (2.26 %) | ✔ |
| deck completed (not out of lives) | 99.04 % | 99.20 % | 99.0 / 99.2 ✔ |
| Perfect (no bust) | 77.40 % | 79.12 % | 77.4 / 79.1 ✔ |
| busts / game · avoidable busts | 0.295 · 0 | 0.274 · 0 | ✔ |
| Holds / game | 1.784 | 1.742 | 1.78 / 1.74 ✔ |

Paired B − A: **+58.79**, median 0, SD 1,133.6, SE 16.03, higher / tied / lower **1,845 / 1,387 / 1,768** ✔.
Independent bootstrap 95 % **[+26.5, +90.0]** (reported [+28.1, +91.0] – the difference is Monte-Carlo variation of two
bootstraps with different generators; normal approximation [+27.4, +90.2]). **Verified: the lower bound is positive.**

**1,000-deck final (`decks/final-1000.json`, set hash verified):** 0 problems. A 8,799.75 vs B 8,849.55, paired +49.80,
403 / 255 / 342, independent bootstrap [−21.9, +122.5] (reported [−23.9, +118.7]); 0 avoidable busts; < 6,000 14 vs 18.
One definitional note: the reported P10 of OLD (7,045) is the linear-interpolation percentile; nearest-rank gives 7,000.

## Code and artifacts actually used
* The confirmation shards record 20 different `commit` values: the benchmark stamps the HEAD at shard start, and HEAD
  moved because finished shards were committed during the run. `git diff c7e2195 e92d001 -- src scripts maze/src` is
  EMPTY: the engine, search, model and benchmark code is the frozen commit `c7e2195` throughout (only docs, deck files,
  results and the new runner script changed).
* Model files (sha256, unchanged since the freeze): `src/strategies/generated/maze-lin-v1c.ts` 9c3cfc93…a50a,
  `maze/artifacts/models/maze-lin-v1c/model.json` b2c29f43…31c1, baseline `streak-full-v2.ts` 59ddfa02…ca1d.
* Search code hashes equal `docs/BASELINE.md` (strategyEngineV2.ts bebc582d…, endgameSolver.ts 51fb573e…, features.ts
  fce27017…). The only `src/engine` change since the baseline commit 98228fa is `session.ts` (app session / Blitz undo
  handling, merged from main) – not used by the simulator.

## Timestamp discrepancy (Part 3 "written 18:25 UTC" vs run start 18:24)
Evidence (git and the run log, left unchanged):
* 18:21:49 – 18:22:24: smoke test of the shard runner on final2 decks 0 – 3 into a scratch directory (disclosed in Part 3).
* **18:23:39** – commit `1b20ee5` containing Part 3 (criteria, deck hash, run command) – the predeclaration.
* **18:23:47** – `final2.out`: shard 0 START (8 s after the predeclaration commit).
* 18:24:11 – commit `df12476` (README / chat-record text only).
The "18:25 UTC" in Part 3's heading was an approximate time typed into the text before committing, not a recorded
timestamp. The ordering is genuine: the criteria were committed before the run began. Part 3's text is unchanged since
`1b20ee5` (only Part 4's placeholder was replaced). The smoke test played 4 decks of the set before the predeclaration
commit but after the candidate was frozen; nothing was selected or changed from it.

## The "1 expected fail" in the app test suite
`src/tests/strategy.test.ts` → `it.fails('KNOWN WEAKNESS: prefers a five-card 21 over an ordinary 21')`, present since
the first checkpoint (ff367ee, 2026-09-20). It targets the LEGACY V1 heuristic engine (`strategyEngine.recommendMove`),
not SearchV2. `maze/scripts/knownWeakness.ts` plays the same position: V1 plays C2 (ordinary 21); SearchV2 with
streak-full-v2 and with maze-lin-v1c, live and simulator settings, all play C1 (five-card 21). Intentional, and
unrelated to the correctness of the compared engines.

## Status of the previous deck sets
dev-400, dev2-400, final-1000 and final2-5000 have all been played by A and B and informed decisions or reports.
From now on they are **consumed development evidence** – usable for diagnosis and development, never as untouched tests.
