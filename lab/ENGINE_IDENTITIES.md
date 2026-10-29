# Frozen engine identities

Repository base `991da58654a025204afe3305139e4d71e0b30ef9` (main); branch `research/52-autonomous-lab`. Separate clone under research-workspace; original downloaded directory has no .git and was not initialized/overwritten. GitHub CLI access verified as repository owner. All remote branches fetched; no automatic branch merges. Full branch inventory and exact heads: evidence/audit.json.

| ID | Engine | Model source / SHA-256 | Status |
|---|---|---|---|
| A | Optimal-8 | existing src/strategies/generated/streak-full-v2.ts; 59ddfa02d401aea46806f486c577179a0ed883e4267a7a8dca144b9be4ffca1d | main production reference, not changed |
| B | maze-lin-v1c | lab/models/maze-lin-v1c.json; b2c29f43a044cfe832fe09a53e7f6d7b203fdff776ba1685a6282380c35031c1 | historical confirmed research baseline |
| C | maze-lin-v2a | lab/models/maze-lin-v2a.json; 06fc84e9be1a3791e261f6ebdae1128852e739b5db5863d832ca771cc58ce1e9 | experimental, C-B historical 5000-game CI crosses zero |
| D | maze-lin-v3b | lab/models/maze-lin-v3b.json; 4d7462c8c1e3d3bc866215c113ed23626a3273e8bd56937c20418a3ae2905811 | windows-v3 frozen finalist, final5 incomplete (18/80 shards), not promoted |

B/C/D copied as exact JSON artifacts from `fffa41b47bd13661aabde537048783d438a7cfdd`, paths maze/artifacts/models/<name>/model.json. No generated production model registry changes. Inferences validate model shape and r130489e2. A predates rulesVersion tagging, so its source hash pins identity and existing production tests provide compatibility.

Shared search: untouched main OPTIMAL_SIM_SEARCH, 8000 nodes, safety everywhere, 12-card exact solver, 40000 per-decision expanded states, 2000000 between-card simulated pondering, target 9000/1500. Live uses real recommendMoveV2 with 28ms base/49ms tactical behavior, not the untimed simulator. Knob overrides affect policy only, never score. identity() hashes full model/search/rules per candidate. Each deck/arm explicitly resets repository shared endgame memo to prevent worker-layout or arm contamination.

## Branch / research audit

- main: 991da58, historical production Optimal-8.
- hosted/52-private and codex/opponent-video-replays: 76e8d29; richer hosted app, not modified.
- research/windows-v3: fffa41b; models gen-v5, D selection completed; final5 incomplete, no partial scores inspected.
- research/maze-loop-automation: d57c3bb; independent horizons, failed H12 shortcut, bounded worker handoffs.
- independent-close-labels-20261028: 6d3c9dd; fresh negative development point estimate, inconclusive interval, rejected gate; baseline B retained.
- freebuff-maze-worker-1..5: K64 inconclusive, H6 tail diagnostics, stage calibration, tail correction failed, budget/allocation not binding. No unfinished acceptance criteria relaxed or data borrowed.
- blackjack-arena/research-blackjack: separate game, excluded.
- codex/promote-maze-model and owner-entry branches are not merged. Lab never changes actual hosted production identities.

Historical artifacts/reports are audit evidence, not newly measured results. New engineering samples use seed 520260029 or new lab allocation streams, never old final assets. Detailed continuation state: WORK_LEDGER.json.
