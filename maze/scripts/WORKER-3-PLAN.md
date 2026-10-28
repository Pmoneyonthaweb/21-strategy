# Maze worker 3 — preregistered stage-wise absolute tail-value diagnostic

**Status: plan frozen before outcome generation.** Branch `research/freebuff-maze-worker-3`, based on `research/maze-loop-automation` at `d57c3bb6078efe1b3ee48f0d48e01f31934a042f`. B is `maze-lin-v1c`; no model or hosted engine changes. PR #10's K64 screen and reserved 5,000-deck confirmation are separate and untouched. This is a diagnostic only: no training, merge, deployment, or game-score claim.

## Hypothesis and estimand

B's value model may have a systematic stage-dependent calibration error in its **absolute remaining future-score estimate**, even if move rankings are acceptable. For a held-out state immediately after B places the revealed card, compare `modelFuture(B, state)` with realized additional points from completing the remaining deck under the existing B continuation policy. The paired residual is `complete-continuation additional points − modelFuture estimate`; positive means the model underestimates and negative means it overestimates. Complete continuations are noisy, policy-dependent references, not an oracle or optimal score.

The estimand is conditional on a B-policy path reaching the specified stage in held-out source games. It does not estimate all arbitrary board states or complete-game performance.

## Fixed held-out selection and stage bands

Use the source-game stream from `maze/config/seeds.json` (`train.seed = 6000001`) and the existing source-game holdout rule `game % 10 == 7`; these games are excluded from gen-v4 fitting. Candidates, in order, are the 64 exact game IDs `200007 + 10*j`, `j=0..63`. Replay each candidate's deterministic shuffled source deck prefix with the existing B 800-node continuation policy, which sees only the revealed card and remaining counts. Do not use the unrevealed source-deck suffix in policy decisions or in continuation returns.

Take exactly one post-action state per distinct source game per stage, using these fixed card indices (0-based; process the card at this index with B's policy and snapshot immediately after its placement):

| Stage | Remaining-card band after the placement | Fixed source card index |
|---|---:|---:|
| Early | 36–51 | 8 (normally 43 remain) |
| Middle | 20–35 | 24 (normally 27 remain) |
| Late | 13–19 | 35 (normally 16 remain) |

For each stage independently, select the first 16 distinct candidate games in ascending order that reach its fixed card index without a prior terminal game-over. If fewer than 16 reach a band, use all that qualify and mark that stage underfilled; do not add candidates beyond the fixed 64-game frame. Reaching a stage is the only eligibility filter. Do not select, replace, or omit a state based on its score, board, model estimate, or any future rollout result. Late-stage results are explicitly conditional on surviving to that stage. Candidate game IDs, card indices, source-deck hashes, selected state hashes, and realized eligibility are recorded in the ledger.

## Rollout seeds, sample counts, and compute cap

At every selected post-action state, evaluate **one continuation policy**, the documented B π_c (800-node search with B and private exact endgame solver for ≤9 cards; reset per trajectory). Estimate B's absolute remaining future value with `modelFuture` at the same post-action state; terminal states are not sampled. For each sampled future sequence, draw from that state's visible remaining rank counts only. Save unadjusted raw continuation points and residuals; do not apply a control variate.

* Screen stream: `K=64`, seed `deriveSeed(6100001 XOR 0x4d415a31, game*64 + cardIndex)`.
* Independent recheck stream: `K=128`, seed `deriveSeed(6100001 XOR 0x4d415a32, game*64 + cardIndex)`. Run for **every selected state**, regardless of screen residuals.
* The two streams are independent by construction and are not the PR #10 reserved game-deck range. No H12 experiment is included.
* Target: 16 held-out source games × 3 stages = 48 states and 9,216 complete continuations. Hard cumulative compute cap: 20 minutes of measured rollout/state-evaluation time. Check cap before each state/stream checkpoint; finish and atomically checkpoint an in-flight state, then stop before starting another if the cap is reached. Report actual partial denominators; never alter seeds, K, selection, or stop rule to compensate.
* Save an immutable manifest before evaluating any continuations. Write each state/stream checkpoint atomically and bind it to plan, code, model, rules, source game/order and state hashes. The exact command is `node --import tsx maze/scripts/worker3AbsoluteTailDiagnostic.ts`; rerun the same command to resume. Completed checkpoints must be reused byte-for-byte; mismatched inputs or concurrent-run markers fail closed.

## Paired residuals, uncertainty, and decision rule

For each state and each future sequence, pair the realized additional-score return with the fixed B estimate and save the residual. Report state-level mean residual and Monte Carlo SE, plus stage-level equal-weight mean across distinct source games. For each stage and stream, form a 98.33% percentile interval from 20,000 source-game-cluster bootstrap resamples (sampling that stage's selected game-level mean residuals with replacement; deterministic bootstrap RNG seed `20261027`). The 98.33% intervals are a Bonferroni-adjusted 95% family-wise screen across the three prespecified stage bands. Report screen and independent recheck separately; do not pool streams to make a stage pass.

A stage supports a repeatable, meaningful systematic error only if **both** streams have the same residual sign, each absolute stage mean is at least 100 points, and each stream's adjusted interval excludes zero. This is a predeclared proposal gate, not proof that a particular correction improves the game. Only if at least one stage passes may a small training correction be proposed for a separately preregistered fresh-deck test; do not train it here and do not claim a score gain. If no stage passes, report the null/inconclusive result and the next distinct calibration hypothesis. If a stage is underfilled, report the actual sample count and treat its gate as not established.

## Deliverables and exclusions

Commit this plan before running the state-generation/rollout diagnostic. Then commit the diagnostic code, locked seed/game/state ledger, immutable raw-return checkpoints, stage summary, concise report, exact commands, hashes, elapsed compute and verification. Do not read, regenerate, or consume PR #10's reserved 5,000-deck confirmation range; do not merge, deploy, train, or modify B / hosted engine code.
