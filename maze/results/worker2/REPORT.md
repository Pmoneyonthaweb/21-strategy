# Maze worker 2 — H6 tail-bias diagnostic

**Result: no replicated ranking corrections under the predeclared gate; inconclusive, not proof that H6 is unbiased.** No model was trained and no complete-game score gain is claimed. B (`maze-lin-v1c`) and the hosted engine remain unchanged. PR #10's failed K64 screen remains a separate result; its confirmation range was not touched.

The [plan](../../scripts/WORKER-2-PLAN.md) was committed at `4917308` before outcomes; the diagnostic was committed at `43aad81`. The work used Windows 11, Ryzen 5 5600X, Node v24.15.0, tsx 4.23.15, B model source SHA-256 `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a` (Git/LF bytes), rules `r130489e2`. The exact input/config/code hashes, selection, every derived seed and per-source-shard SHA-256 are in [manifest.json](manifest.json), SHA-256 `84b7bcd5e9b6f4ac4aed3d033c241f3d7c260a6e7d9a3f925aadfc930613b3cf`; SHA-256 of its compact JSON object is `19893cb31bb11f81a91e4bad5b62767d1ebf4ad39a88f4eb8642f5360c4fd727`. [Summary](summary.json) file SHA-256 `0b8a6b951039a3dd78803a75bc8be688d15441b961639fbc9ab06e03590668c6`. For CRLF checkouts hash canonical Git/LF bytes.

## Design

The first qualifying H6/K16 close sample from each of the first 12 gen-v4 validation games (`game % 10 == 7`), one decision per game, was chosen by source order before outcomes; gen-v4 sampled positions using B search gap <100. The chosen games were 200007, 200017, 200027, 200037, 200047, 200057, 200067, 200077, 200087, 200097, 200107, 200117. Their selected positions have 43–50 cards remaining: consequently this sample primarily covers *early* decisions, not all game phases. B was trained before gen-v4; C's training split excluded these games. This is a selected close-position sample, including exploration states, not representative of all positions.

Each sample evaluated every distinct **production-admissible** root action (duplicates and provably dominated Holds removed; avoidable busts filtered). It did not evaluate syntactically legal but production-pruned moves. The H6 stored B-tail luck-corrected return was reproduced exactly for all 12 decisions, then compared with complete B-model continuation, 800-node `makeContPolicy` with a private reset solver, not the full 8,000-node live B recommender. For each action, both horizons use the same sampled future sequences from visible counts; seed is `deriveSeed(6100001, game*64+cardIndex)`, K16. No actual hidden source-deck order is used.

All seven screening disagreements were rechecked with separately sampled futures, K64, seed `deriveSeed(6100001 XOR 742021, game*64+cardIndex)`. Both methods were again evaluated on all production-admissible moves. The table compares the *fixed screen-selected full move* against the *fixed screen-selected H6 move*; this does not retrospectively change which action was selected. Mean ± 1.96 paired SE gives a descriptive per-comparison interval. It does not account for selecting the pairs or testing seven positions and is not a simultaneous-confidence guarantee. Full continuation is a noisy policy-value reference, not optimal play or an oracle.

## Outcome

| Screen decision | K64 full advantage (points) | 95% paired normal interval | Replicated? |
|---|---:|---:|---|
| 200027/c3 | −37.08 | [−122.08, 47.93] | no |
| 200037/c4 | −32.83 | [−332.62, 266.96] | no |
| 200047/c8 | −140.97 | [−408.26, 126.32] | no |
| 200057/c3 | −61.61 | [−248.46, 125.24] | no |
| 200067/c3 | 49.11 | [−95.80, 194.01] | no |
| 200097/c7 | −89.38 | [−379.17, 200.41] | no |
| 200107/c1 | −36.80 | [−142.46, 68.86] | no |

12/12 screenings completed; 7/12 K16 argmax disagreements; **0/7** met the fixed independent criterion (K64 full advantage ≥50 and lower 95% bound >0). All seven intervals include zero. None of the seven paired H6-vs-full margin-residual intervals excludes zero either; [summary.json](summary.json) contains them. The early-stage sample, high K64 uncertainty and selection prevent estimating a population misranking rate or concluding that important bias is absent. The plan required ≥3 independently replicated, ≥50-point differences and at least half of disagreements replicated before even proposing a training correction; `evidenceGate=false`. Therefore no training change or fresh-deck model evaluation is proposed here.

**Next distinct hypothesis:** source-game-split calibration of the B tail model's absolute value versus independent complete continuations across predeclared stage bands, separately from move ranking; first estimate uncertainty and sample costs, without assuming a training fix or a game-score benefit. This is not a repeat of H12.

## Artifacts, timing and checks

[Seed ledger/manifest](manifest.json), [summary](summary.json), [progress](progress.txt), and individual `screen-*.json` / `recheck-*.json` in this directory contain raw and luck-corrected per-action per-future returns, means, all pairwise margins, standard errors, H6/full timings, identifiers and seeds. Selection and raw returns are independently audited by `node maze/scripts/verifyWorker2.cjs`: 12/12 selections and shard hashes matched, 12/12 stored H6 values reproduced exactly, 7 recheck statistics recomputed, 0 replicated. Completion checkpoints were reused on an identical second invocation without rerunning trajectories. First invocation elapsed from 00:54:10 to 00:58:34 UTC; measured decision compute 264.18 seconds (screen 77.73, recheck 186.46), below the 20-minute cap. No partial or cap stop.

```bash
node --import tsx maze/scripts/worker2TailDiagnostic.ts
node maze/scripts/verifyWorker2.cjs
npm run maze:typecheck
npm run maze:test
npm run build
```

Maze typecheck passed; maze tests: 10 passed, one Rust-binary test skipped; app build passed with the existing Vite native-loader/extensionless-import warning. The existing maze typecheck requires the optional untracked Playwright package, installed for the earlier worker; dependency lockfiles were unchanged. A preliminary syntax error in the new script was fixed and the final checks rerun before the experiment. No H12 probe, training, game-deck generation, merge or deployment occurred.

Checkpoint integrity: files bind inputs, script/model/config hashes, Node/tsx versions, seeds and manifest. Writes are atomic; a running marker refuses concurrent execution and requires explicit review after a crash. The cap counts completed decision compute; any interrupted in-flight decision is not silently retried and may cost up to one additional decision after manual review, as predeclared. Existing PR #10 worktree files were preserved.
