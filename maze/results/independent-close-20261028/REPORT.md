# Independent close-decision research, 2026-10-28

**Decision: inconclusive game evidence with a negative development point estimate; candidate rejected by the frozen gate.** B (`maze-lin-v1c`) remains the confirmed baseline. No confirmation games, promotion, deployment, or app/model-default change.

## Design and provenance

The plan was frozen at commit `5c4dfe94d02ff051b838d3fd389d0244984adc48` before labels or games. Source was `research/maze-loop-automation` at `d57c3bb6078efe1b3ee48f0d48e01f31934a042f`, rules `r130489e2`. The fitted candidate and raw labels were committed at `d79a39fd0fb3cee805cfd783501f3c96c6a00575` before the fresh development games. The only later code change allowed disjoint execution intervals and did not change selection, fitting, or the policy. B's source model and the production app were unchanged.

This responds to the prior H6/H12 probe: all three apparent H12 corrections disappeared on independent K64 futures. Here there is no fixed-horizon increase. Labels are complete remaining-deck continuations under B's 800-node policy, using common random numbers across two actions, sampled independently from visible rank counts, with a private solver memo reset per trajectory. They are policy-dependent and noisy, not optimal-action truth.

| Split | Source seed | Decisions | Deck games scanned | Future seed | Futures per action | Role |
|---|---:|---:|---:|---:|---:|---|
| TRAIN | 10,100,001 | 48 (16 each early/middle/late) | 18 | 10,120,001 | 64 | Ridge fit only |
| Validation | 10,110,001 | 24 (8 each band) | 10 | 10,130,001 | 128 | Independent label check only |
| Development | 10,200,001 | 120 complete decks | — | — | — | Paired game gate |
| Confirmation | 10,300,001 | 1,000 decks reserved | — | — | — | **Unplayed** after gate failure |

The selection uses B-policy positions, at most one decision per game per band, root gap at most 100, and at least two production-safe actions. TRAIN, validation, development, and confirmation seed streams are disjoint. The script checks exact deck hash overlap between source selections, development, and confirmation. Exact hash comparison against available worker-4 development (300), worker-5 development (500), and worker-5 selection (1,000) ledgers found zero overlaps. Older 5,000-deck confirmation ledgers could not be fetched through the connector size limit; their documented seeds differ.

The one candidate adds a shrunk three-feature ridge correction to B's six phase weight vectors: `p_chain2` −65.543, `streak_x_n` −82.633, `p_score_x_n` −60.332. The maximum absolute observed TRAIN leaf correction was 135.2 points, within the 150-point cap. There was no parameter search or refit after validation. Candidate SHA-256: `bca57bd25f5d72b17ebd92e9facc75ab1132d1e81ced348dc87050032c552445`.

## Label check

| Split | Median paired label SE | B action-gap MAE | Candidate action-gap MAE | Alt action favored by label | Candidate ranks alt higher |
|---|---:|---:|---:|---:|---:|
| TRAIN, K64 | 106.2 | 140.7 | 138.1 | 24/48 | 17/48 |
| Validation, K128 | 73.0 | 97.9 | 94.5 | 13/24 | 9/24 |

MAE is against the complete-continuation B-policy action advantage, so the candidate's 3.4-point validation MAE reduction is small relative to label uncertainty and does not establish better game play. Only 2/24 validation action gaps exceeded two paired Monte Carlo standard errors. Total label compute: 458.3 seconds TRAIN and 451.4 seconds validation, summed across decisions.

## Fresh paired complete games

Both arms used the same 120 complete shuffled decks and `OPTIMAL_SIM_SEARCH`. Every saved compact replay was rescored; every move was also applied through the separate UI game engine, including independent avoidable-bust checks. All 240 replays agreed on score, Perfect, and avoidable bust count. The bootstrap resampled **paired deck score differences** 10,000 times with seed `20261028`.

| Measure | B | Candidate | Candidate − B / interpretation |
|---|---:|---:|---|
| Mean score | 8,757.9 | 8,712.1 | −45.8; paired 95% bootstrap CI [−131.7, +36.3] |
| P10 score | 7,045 | 6,990 | −55; below frozen −50 floor |
| Score <6,000 | 1/120 | 1/120 | equal |
| Perfect | 92/120 (76.7%) | 91/120 (75.8%) | −0.8 percentage point |
| Avoidable busts | 0 | 0 | equal |
| Failed games / fallbacks | 0 / 0 | 0 / 0 | equal |

On paired decks, the candidate won 9, tied 94, and lost 17. Simulation compute was 376.6 seconds B and 389.8 seconds candidate, summed across 12 ten-game batches per arm. The predeclared development gate required paired mean at least +20 with CI lower bound above zero, plus the tail and safety thresholds. It failed the score and P10 gates. The score interval crosses zero, so the evidence does **not** confirm a population regression; the observed screen direction is negative and there is no confirmed improvement.

## Live-path latency and checks

On Linux Node v24.22.1, `OPTIMAL_LIVE_SEARCH` with its 28 ms budget and no precomputed result was exercised through `createSession` / `enterCard` for 10 complete decks per arm. Each had 520 card entries; the first 50 samples per arm were excluded as warmup, leaving 470 each.

| Arm | p50 | p95 | p99 | Max | Engine errors | Fallbacks |
|---|---:|---:|---:|---:|---:|---:|
| B | 7.55 ms | 37.22 ms | 49.19 ms | 49.33 ms | 0 | 0 |
| Candidate | 6.90 ms | 39.26 ms | 49.19 ms | 49.60 ms | 0 | 0 |

The candidate met the frozen p95 ≤60 ms and max ≤200 ms latency limits on this cloud machine. This is not a Windows desktop measurement. TypeScript checking of both research scripts passed. The full maze Vitest command could not start because this connector-materialized workspace lacks `maze/vitest.config.ts`; this limits test-suite coverage, while the 240 independent UI replays provide direct rule equivalence evidence for the evaluated games.

## Reproduce and artifact ledger

From the base repository with dependencies installed, run the commands in plan order:

```sh
node --import tsx maze/scripts/independentCloseLabels.ts --phase select --split train
node --import tsx maze/scripts/independentCloseLabels.ts --phase select --split val
node --import tsx maze/scripts/independentCloseLabels.ts --phase label --split train
node --import tsx maze/scripts/independentCloseLabels.ts --phase label --split val
node --import tsx maze/scripts/independentCloseLabels.ts --phase fit
node --import tsx maze/scripts/independentCloseGames.ts --phase decks --set dev
node --import tsx maze/scripts/independentCloseGames.ts --phase decks --set confirmation
node --import tsx maze/scripts/independentCloseGames.ts --phase play --set dev
node --import tsx maze/scripts/independentCloseGames.ts --phase verify --set dev
node --import tsx maze/scripts/independentCloseGames.ts --phase summary --set dev
node --import tsx maze/scripts/independentCloseGames.ts --phase latency
```

The `play` phase can be split into disjoint `--start 0 --end 40`, `40..80`, and `80..120` intervals (indices divisible by 10); checkpointed batches are reused. Raw action returns, source states, score/replay batches, replay checks, bootstrap summary, latency samples, and hash ledgers accompany this report. Key SHA-256 values: plan `54995847a3f1b2df14da294a573e0b7f4878bee83242cabae1e56686eb1f545b`, B model `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`, development deck-set hash `658d6e90c03822a43749f108997ec5412ea9535a0eab9c853616fb19c1a4811c`, confirmation deck-set hash `125364a202a5a7a3eda9b41ba61d2e164cdec8ea42b14f0c1716200e173e6052` (unplayed). Per-checkpoint and per-batch hashes are in the ledgers.

## Next bounded experiment

Do not expand this candidate's development sample or open its confirmation set. A justified next step is a **diagnostic** study of model bias and label stability: preselect 24 new close B-policy decisions (8 per band) from a new source stream, estimate paired action advantages with two disjoint K256 complete-continuation future streams, and report sign agreement, paired SE, and residuals by the three changed features. Cap the study at 24 decisions and one model-bias hypothesis; do not fit on these development game decks. Only if a stable directional bias appears should a new candidate and entirely new paired game streams be predeclared. B remains the baseline.
