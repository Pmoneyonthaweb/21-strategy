# Decision-lab v1 screening — frozen result

Status: **complete, 400/400 pairs for each of four candidates.** The plans and
JSONL checkpoints in this directory are frozen. Do not edit them; a changed
candidate, source hash, rules or deck set would invalidate every pair.

## Identity

- Repository: `Pmoneyonthaweb/21-strategy`, checkout `research-decision-lab`
- Branch: `research/decision-lab`
- Commit at run: `69f1f0acac82aa4896178f92f45264b00cdab276` (dirty working tree,
  pinned by the source hash below)
- Source hash: `225d8d7cf81212b1b61003cc455de0ff6bd15e5d776623d5a6cdfbf01dc08224`
- Rules: `r130489e2`
- Baseline: `baseline-B` = B · optimal-8 search + maze-lin-v1c
  (`95126ced9cac1da78e4eaa11db89d0462cc9f06fe4e92a91843f5a9afbc9453a`)
- Deck role: `tuning`, seed `2,111,012`, indices `0..399`
- Design: 4 shards, paired per deck, baseline and candidate see the same deck;
  both arms use the production search budget except `deep-search-32k`, which is
  the compute test
- Acceptance: 400 complete pairs, P10 loss ≤ 150, below-6,000 share increase
  ≤ 1.5 pp, paired mean > 0; finalist = highest paired mean among advancing

## Results

| Candidate | Pairs | Mean base → cand | Mean Δ (95% CI) | Median Δ | SD of Δ | Wins/Ties/Losses | P10 base → cand | <6,000 base → cand | Bust games | 5-card rows/game | 5-card 21s/game | Holds/game | p95 decision ms | Runtime ms/game | Decision |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `hold-any-300` | 400/400 | 8807 → 8450.6 | **−356.4 (−498.4 … −205.1)** | −250 | 1492.2 | 128/40/232 | 7145 → 6700 | 2.5% → 4.8% | 20.5% → 36.3% | 0.738 → 0.808 | 0.635 → 0.638 | 1.728 → 1.978 | 47.5 → 46.4 | 3603 → 2277 | **GUARDRAIL_FAIL** |
| `hold-reset-300` | 400/400 | 8807 → 8755.5 | **−51.5 (−154.4 … +52.5)** | 0 | 1064.2 | 102/187/111 | 7145 → 7090 | 2.5% → 2.3% | 20.5% → 22.5% | 0.738 → 0.778 | 0.635 → 0.680 | 1.728 → 1.858 | 45.5 → 45.0 | 3436 → 3050 | **INCONCLUSIVE** |
| `pure-mean-endgame` | 400/400 | 8807 → 8809.1 | **+2.1 (−16.4 … +21.6)** | 0 | 193.0 | 23/356/21 | 7145 → 7145 | 2.5% → 2.5% | 20.5% → 20.8% | 0.738 → 0.738 | 0.635 → 0.615 | 1.728 → 1.740 | 51.8 → 51.2 | 3848 → 3427 | **INCONCLUSIVE** |
| `deep-search-32k` | 400/400 | 8807 → 8864.6 | **+57.6 (−37.3 … +151.1)** | 0 | 949.0 | 132/148/120 | 7145 → 7200 | 2.5% → 2.3% | 20.5% → 19.8% | 0.738 → 0.760 | 0.635 → 0.610 | 1.728 → 1.740 | 56.9 → 632.2 | 4176 → 8261 | **INCONCLUSIVE; screening finalist** |

An interval containing zero is inconclusive. `deep-search-32k` has the highest
paired mean among advancing candidates, so it is the screening finalist, but it
is **not promoted**: the 95% interval crosses zero, and its p95 decision latency
and per-game runtime are far outside the live 49 ms path. It remains a
simulation-only compute probe.

**Frozen-identity note.** These four checkpoints predate the setup candidates.
Their stored source hash is `225d8d7c…`; the current checkout adds the setup
candidate registry and hashes to `75a522d6…`. A current-code `report` call will
correctly reject the old checkpoints as incompatible. The archived report and
JSON/Markdown files in this directory are the frozen record; do not edit the
checkpoints or the plan to make them re-open.

`hold-any-300` is rejected outright: it loses 356 points/game, raises the
below-6,000 rate by 2.25 pp, moves P10 down 445 points, and almost doubles the
share of games with a bust. `hold-reset-300` is directionally negative but
inconclusive. `pure-mean-endgame` is a near-null result (356 of 400 pairs tied).

## Selection record

`lab/evidence/runs-v1/screen-selection.json` records the predeclared rule and
the selection. Its "selected" field is the screening finalist, not a promotion.
No validation or holdout deck was opened for v1, so no held-out claim exists.
The holdout plan remains available for a future frozen finalist; opening it for
`deep-search-32k` would require accepting its latency/runtime guardrail risk
before looking.

## Reproduce

```sh
cd research-decision-lab
npx tsx lab/research/cli.ts report \
  --plan lab/experiments/decision-lab-v1-screening.json \
  --candidate deep-search-32k --out lab/evidence/runs-v1
```

Run the same command with `hold-any-300`, `hold-reset-300` or
`pure-mean-endgame` for the other rows. The command only reads the frozen
checkpoints; it never re-simulates a completed pair.
