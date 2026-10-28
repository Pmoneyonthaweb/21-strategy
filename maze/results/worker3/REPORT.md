# Maze worker 3 — stage-wise absolute tail-value diagnostic

**Finding:** On all three prespecified bands, the B (`maze-lin-v1c`) value model underestimated the mean complete-continuation score by roughly 600–720 points. The positive residual repeated on an independent future-card stream; all six source-game-cluster bootstrap intervals excluded zero and the predeclared meaningful-error screen passed in every band. This is evidence of **absolute calibration bias versus B's 800-node policy**, conditional on selected B-policy states reaching each fixed card index. It is not evidence of an action-ranking defect, an optimal-play error, or a game-score gain. Complete continuations are noisy policy-dependent references, not an oracle.

No model was trained, no correction was tested, B was not changed, and no deployment/merge occurred. PR #10 remains separate and its reserved 5,000-deck confirmation range was not used.

## Preregistered method

The plan was committed first at `c26022d` on new branch `research/freebuff-maze-worker-3`, based on `research/maze-loop-automation` at `d57c3bb6078efe1b3ee48f0d48e01f31934a042f`. The fixed candidate frame comprised source games `200007 + 10*j`, `j=0..63`, generated from training seed `6000001`; the existing `game % 10 == 7` holdout rule was retained. B's continuation policy replayed each game and selection depended only on survival to fixed card indices / remaining-card bands. The first 16 eligible games per band were selected without examining rollout outcomes; no selection was based on score, board features or model residual. All 16 selected source games were the first 16 candidate IDs, in each stage, with one position per stage per game.

| Stage | Post-action card index | Remaining cards | Source games |
|---|---:|---:|---|
| Early | 8 | 43 | 200007–200157, step 10 (16 games) |
| Middle | 24 | 27 | 200007–200157, step 10 (16 games) |
| Late | 35 | 16 | 200007–200157, step 10 (16 games) |

At each frozen position, B's estimate is `modelFuture(maze-lin-v1c, state)`. The paired residual is complete continuation's additional points minus that estimate. Screen K=64 used seed `deriveSeed(6100001 XOR 0x4d415a31, game*64+cardIndex)`; independent recheck K=128 used salt `0x4d415a32` with the same per-position index key. Future ranks were sampled solely from the remaining visible counts. Every sampled future was then played to game end using the existing B π_c (800-node search, private exact endgame solver for ≤9 cards, solver memo reset per continuation). Raw returns and residuals are retained per sample. The continuation sequence is not the held-out source game's hidden suffix.

The decision rule required same-sign stage means in both streams, absolute mean ≥100 and a 98.33% source-game-cluster percentile bootstrap interval excluding zero in each stream. Intervals use 20,000 resamples, the repository's Mulberry32 `createRng` with seed 20261027, linear-interpolated percentile quantiles, and Bonferroni adjustment for three stage bands. The rule only authorizes proposing a small correction for a separately preregistered study; it does not itself authorize training or demonstrate downstream benefit.

## Results

Residual is (complete B-policy return − B model estimate), in points. Intervals are the predeclared adjusted 98.33% cluster-bootstrap intervals. Each stage mean weights 16 source games equally; within each game, it first averages K futures.

| Stage | Screen K=64 mean | Adjusted CI | Independent K=128 mean | Adjusted CI | Gate |
|---|---:|---:|---:|---:|---|
| Early | +715.6 | [+616.3, +802.5] | +722.5 | [+645.3, +802.3] | Pass |
| Middle | +668.0 | [+481.1, +872.4] | +645.0 | [+506.4, +787.3] | Pass |
| Late | +638.6 | [+523.3, +739.5] | +611.7 | [+506.9, +704.2] | Pass |

Reference return means were 7,974.6 / 7,981.5 (early screen/recheck), 5,737.4 / 5,714.4 (middle), and 4,046.8 / 4,019.8 (late). Full checkpoint-level estimates, individual paired residuals, uncertainty, state values and raw outcomes are in `summary.json` and the 96 state/stream JSON checkpoint files. Each stage has 16 held-out source games; 3,072 continuations were completed (1,024 screen and 2,048 recheck per stage), total 9,216.

The similar residual magnitudes across stages suggest a large additive low bias in this conditional sample. That interpretation remains limited by the reference policy and position selection; the result does **not** establish why the bias occurs or that any simple offset improves choices. Model-estimate calibration is distinct from the earlier close-move ranking question. A fresh resume invocation of the original runner may reject this post-run modified manifest; use the saved raw checkpoints and verifier for reproduction, and freeze a corrected resume contract before any new outcomes.

## Cost, hashes and verification

Diagnostic rollout compute was 506,231 ms (~8m26s) against the 1,200,000 ms cap. The run completed all 48 states in both streams. One runner interruption occurred while an in-flight screen checkpoint was being computed; it was manually stopped before checkpoint completion, the incomplete state was restarted with the identical declared sample, and no uncheckpointed results were used. Checkpointed results were reused. No compute-cap rule or sample count changed.

Model source SHA-256: `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`; model JSON SHA-256 from the artifact manifest: `b2c29f43a044cfe832fe09a53e7f6d7b203fdff776ba1685a6282380c35031c1`; rules `r130489e2`; Node `v24.15.0`. Manifest SHA-256: `cfd18227c3f46d4626e2b5971e9e92d146137012ac1842ad2409df8f17b95b50`. Summary is deterministically reproducible by the analysis command below.

Commands:

```bash
npm run maze:typecheck
node --import tsx maze/scripts/worker3AbsoluteTailDiagnostic.ts
node maze/scripts/summarizeWorker3.cjs
```

The independent summary pass validates manifest and estimate-ledger hashes, selected state identity, every checkpoint seed/K/manifest binding, and each per-sample residual against raw return minus the locked model estimate. Re-running the summarizer produced the same summary SHA-256 (`95b8104458747c3c6576cbd9355e85cdcc2237217cde7e6e6345b358362f82af`). The summary code has a post-run hard check against the byte-exact manifest SHA-256 (`cfd18227c3f46d4626e2b5971e9e92d146137012ac1842ad2409df8f17b95b50`). Provenance limitations: the frozen manifest records `maze/scripts/summarizeWorker3.cjs` as `b696806d60fbcc6773e0a140081ef458f7b43295cd26829ed0836d4540e04a80`, while the included post-run verifier currently hashes to `ec8bd1abc483fcf10eca9996633fdd4314337a838be8b75436e796ea52e74c05`; this differs from the run-locked code hash. In addition, the plan committed at `c26022d` hashes to `2cfea2a44df1cdd69d6ea28e15b2ba73fa35fda093c3a3cec873e0c1f16903a8`, while the manifest records the current plan hash `500e295b4db58a5309c82cee6986be3ccf4b6f7b15b1d1f483990021d417c2ee`; the edited plan changed the bootstrap RNG/quantile description, details that should have been frozen before outcomes; the original committed plan stated only the bootstrap seed. These discrepancies do not alter stored estimates or raw continuations, but the exact timing of those plan/verifier edits relative to outcome generation is not independently established. The included verifier reproduces the saved summary; a fresh run-resume with the current inputs will fail its strict manifest/code comparison and is not claimed to be verified. `npm run maze:typecheck` passed after runner implementation. No model training, game deck generation, H12 trial, PR #10 confirmation, merge or deployment occurred.

## Conclusion and next hypothesis

The predeclared gate supports a repeatable **absolute-value calibration** discrepancy in this sample, across early, middle and late bands. It is reasonable to propose (not implement here) one conservative, stage-specific additive correction only after determining whether the tail's utility is supposed to include any score term already banked and checking the value model's phase features. Before training, separately validate an offset or calibration map on a new held-out source-game split with independent complete continuations, then test any frozen correction on fresh paired full-game decks. Do not infer a player score increase from this diagnostic.
