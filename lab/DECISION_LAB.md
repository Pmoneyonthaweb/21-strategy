# Decision lab — offline research loop for the 52-card engine

This is the decision-level research lab added on `research/decision-lab`. It is
**offline only**: it runs the real engine through the real immutable game engine,
on generated decks, and it does not touch the live app, the production default,
the registry or any hosted code.

The lab answers four questions:

1. **What happened?** A decision can be replayed from seed/index/turn with every
   legal action forced from the same state.
2. **Was it a mistake?** Sampled continuations (or exact expectimax late) give a
   paired value for every action. Hindsight using the recorded suffix is kept
   separate and is never used for ranking.
3. **Does a fix help?** Candidates are narrow, switchable policy wrappers and are
   compared on identical decks with checkpointed, resumable runs.
4. **Can it be trusted?** Deck roles are disjoint by seed, identities are pinned
   in each shard manifest, and screening/validation/holdout acceptance rules are
   written down before the data that could satisfy them are opened.

## Rules verified before strategy work

The hand-calculated checks in `lab/research/rules.ts` run against
`src/engine/gameEngine.ts` (the same engine the live game uses). They cover:

| Rule | Verified behaviour |
|---|---|
| 21 | 400 points; lane clears immediately |
| three sevens (7-7-7) | 600 points; lane clears |
| five cards under 21 | 800 points; lane clears |
| five-card 21 | 1,000 points; lane clears |
| Combination stacking | `HIGHEST_ONLY`: five-card 21 pays 1,000 **only**, not +800 or +400; 777 pays 600 only |
| Consecutive scoring clears | bonus table 0 / 250 / 500 / 1,000 for the 1st…4th consecutive scoring card |
| Streak reset | a non-scoring placement resets; a bust resets; a Hold does **not** reset |
| Bust | 0 points, one life, lane cleared; third bust ends the game |
| Holds | 2 per game; a Hold needs a non-empty lane and awards no points itself |
| Perfect deck | +1,000 only when all 52 cards are exhausted with zero busts (holds are allowed) |
| Stranded cards | count nothing at the end; row totals are not paid |
| Deck | A–9 four copies each, ten-value cards 16 copies (52) |

Ambiguities/assumptions in the rule object remain labelled `ASSUMPTION` there
(bust clears the lane, holds do not forfeit Perfect, streak-reset conditions).
The checks above are the observed implementation, not a claim that every
assumption matches the live game vendor. The `endgame-target-tradeoff` result
is not an error: production deliberately values `E[score] + 1,500 × P(score ≥
9,000)`, while the stated research objective is the mean.

Run the table and checks:

```sh
npx tsx lab/research/cli.ts rules --out lab/evidence/rules-v1.json
```

## Identity

- Repository: `Pmoneyonthaweb/21-strategy` (local checkout `research-decision-lab`)
- Branch: `research/decision-lab`
- Base reference: `B · optimal-8 search + maze-lin-v1c` (`baseline-B`)
- Production model: `A · optimal-8 search + streak-full-v2` (`baseline-A`)
- Alternate: `C · optimal-8 search + maze-lin-v2a` (`baseline-C`), historically
  inconclusive against B (+24, 95% CI −1.8…+50.2 on 5,000 decks)
- Rules version: printed by `rules`; stored in every shard manifest
- Source identity: content hash of every decision-relevant source file plus the
  Git commit, stored in every shard manifest and every report

The checkout’s `src/` is the research copy. Production `../src/`,
`../research-workspace/` and all historical artifacts are untouched. The only
engine edit on this branch adds opt-in research search parameters; the default
engine configuration is unchanged.

## Deck roles

| Role | Seed | Used for |
|---|---:|---|
| smoke | 2,111,010 | smoke tests, baseline/A/C check, late-sample validation |
| discovery | 2,111,011 | replay diagnosis only |
| tuning | 2,111,012 | screening candidates (selection data) |
| validation | 2,111,013 | validating the selected finalist |
| holdout | 2,111,014 | one frozen finalist, opened once |

Roles are separate seeds and `run` additionally verifies that the generated
decks do not collide across roles before starting. Holdout decks are not used by
`diagnose`, screening or candidate selection.

## Commands

All commands run from `research-decision-lab`. Use `npx tsx` so no build step is
needed for research.

### 1. Reproduce the baseline

```sh
npx tsx lab/research/cli.ts rules --out lab/evidence/rules-v1.json
npx tsx lab/research/cli.ts baseline --role smoke --decks 20 \
  --out lab/evidence/baseline-smoke-lab.json
```

`baseline` also replays the first deck and requires identical moves and score;
it fails if the engine is not deterministic. For a longer anchored baseline use
`--role discovery --decks 100` (diagnosis-only decks).

Small alternate-baseline check (B vs A and C, 100 smoke pairs each):

```sh
npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-baseline-check.json \
  --candidate baseline-A --out lab/evidence/runs-v1
npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-baseline-check.json \
  --candidate baseline-C --out lab/evidence/runs-v1
```

This is a baseline-identity check, not selection data.

### 2. Replay a flagged decision

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 8 --turn 23 --rollouts 32 \
  --out lab/evidence/replays/2111011-8-23.json
```

The log prints the board, current card, unseen rank counts, holds, streak, score,
legal actions, the engine’s chosen action and root values, and for each legal
action: immediate reward, sampled final-score mean ± SE, safety, coverage,
clogged/dead lanes, and the separate hindsight value. `--turn` is 1-based within
the recorded game; use the diagnosis file’s turn number.

Late decisions (≤12 cards left) are solved by exact expectimax automatically;
`exact: true` means no sampling. `--model greedy` is the only continuation
policy; it is fixed so every action and every replay sees the same policy.

### 3. Diagnose patterns on discovery decks

```sh
npx tsx lab/research/cli.ts diagnose --decks 12 --rollouts 32 \
  --out lab/evidence/diagnosis-discovery
```

Outputs `diagnosis.json` and `diagnosis.md` with per-pattern frequency, clustered
per-game impact interval, and replay IDs. Diagnosis is restricted to the
`discovery` role; the command refuses any other role.

### 4. Screen a candidate

```sh
npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-v1-screening.json \
  --candidate hold-reset-300 --out lab/evidence/runs-v1
```

`run` spawns one process per shard. Each shard writes a manifest line plus one
line per completed pair; the manifest pins the source hash, rules, deck set,
baseline/candidate hashes, acceptance rule and shard mapping. A resume reads the
same files, skips completed deck indices and refuses a mismatched identity:

```sh
# same command: resumes from the checkpoints
npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-v1-screening.json \
  --candidate hold-reset-300 --out lab/evidence/runs-v1
```

Interruption is graceful on SIGINT: each child finishes the current pair and
exits; committed pairs are kept. If a shard file is partial/corrupt, the loader
refuses it rather than silently repairing it.

### 5. Report and select

```sh
npx tsx lab/research/cli.ts report --plan lab/experiments/decision-lab-v1-screening.json \
  --candidate hold-reset-300 --out lab/evidence/runs-v1
npx tsx lab/research/select.ts --runs lab/evidence/runs-v1
```

`select.ts` applies the frozen rule: complete pairs, both guardrails pass, paired
mean > 0; the finalist is the highest paired mean among advancing candidates. It
writes `screen-selection.json`. If no candidate advances, validation/holdout are
not opened.

### 6. Validate and hold out

After `select.ts` names a finalist, freeze it in the plan (the plan’s
`candidateIds` must contain exactly that candidate):

```sh
npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-v1-validation.json \
  --candidate FINALIST_ID --out lab/evidence/runs-v1
npx tsx lab/research/cli.ts run --plan lab/experiments/decision-lab-v1-holdout.json \
  --candidate FINALIST_ID --out lab/evidence/runs-v1
```

Validation requires all 800 pairs, both guardrails, a paired mean ≥ +25 and a 95%
interval excluding zero before the holdout may be opened. Holdout requires all
2,000 pairs, both guardrails, a paired mean ≥ +25 and a 95% interval entirely
above zero. A candidate that fails is reported as negative/inconclusive; no
default or production engine is changed.

### 7. Build the human-readable summary

```sh
npx tsx lab/research/summarize.ts --runs lab/evidence/runs-v1 \
  --diagnosis lab/evidence/diagnosis-discovery \
  --baseline lab/evidence/baseline-smoke-lab.json \
  --out lab/DECISION_LAB_RESULTS.md
```

This reads only saved files. Missing stages are reported as missing; it never
substitutes a smaller sample.

### 8. Setup paths and the setup round

```sh
# enumerate per-column clear paths, finishers, fallbacks and exact 1/2-draw board events
npx tsx lab/research/cli.ts setup --seed 2111020 --index 22 --turn 16 \
  --out lab/evidence/setup-replay-22-16.json

# rank setup mistakes over fresh discovery decks
npx tsx lab/research/cli.ts setup-diagnose --decks 24 --rollouts 32 \
  --out lab/evidence/setup-diagnosis-24

# 400-pair setup screen (setup-tuning seed 2111021; resumable)
npx tsx lab/research/cli.ts run \
  --plan lab/experiments/setup-round-v1-screening.json \
  --candidate setup-completion-300 --out lab/evidence/runs-setup-v1
```

The setup round tested `setup-completion-300`, its 1,000-point ablation and
`setup-flex-300`. The primary candidate completed 400/400 pairs at −79.0 points/
game (95% CI −151.0…−3.5), so it was not promoted and the confirmation seed
(2111022) was not opened. The full result, replay ranking, audit and next
experiment are in `lab/evidence/setup-round-v1/REPORT.md`; the frozen identity is
`lab/experiments/setup-round-v1-manifest.json`.

### 9. Hold valuation and sampler calibration

The two prompt items the setup round left open are implemented as read-only
diagnostics:

```sh
# sampled continuation estimates vs the exact solver, last-12-cards window
npx tsx lab/research/cli.ts validate-sampler --decks 24 --rollouts 32 \
  --out lab/evidence/sampler-check

# best safe plain placement vs best safe Hold+placement, and the value of saving a Hold
npx tsx lab/research/cli.ts hold-diagnose --decks 24 --rollouts 24 \
  --reserve-rollouts 16 --every 2 --max-per-game 6 \
  --out lab/evidence/hold-diagnosis

# one decision, human-readable
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 0 --turn 20
```

Hold roles are new and disjoint from every earlier role: `hold-discovery`
2,111,030, `hold-tuning` 2,111,031, `hold-confirm` 2,111,032. `assertDisjoint`
verified 4,400 generated decks across all 11 roles; the tuning and confirmation
sets stay unopened by the diagnostics (the commands refuse any role other than
`hold-discovery`).

**How to read the sampler check.** It reports two different things on purpose.
The *level* comparison asks whether a sampled mean equals the exact expected
score; it does not, because the fixed safe-greedy continuation is not optimal,
so levels sit low by the policy gap. Every lab claim is a *difference* between
actions, so the per-action regret errors are the calibration that matters. Both
are reported, and neither is used to pick a move.

**How to read the Hold check.** `advantage` is the paired difference between the
best safe Hold+placement and the best safe plain placement from the same state.
`option` is the sampled worth of one available Hold at the post-placement state
(`E[score | h] − E[score | h−1]`, same rank orders), i.e. the opportunity cost of
spending it. The h−1 arm is an intervention, not a legal game state: it is a
diagnostic of opportunity cost and never a move or a benchmark input.

## What the numbers mean

- **Primary metric:** paired mean final-score difference on identical deck
  indices, candidate minus baseline, with a 95% percentile bootstrap interval
  over deck pairs (10,000 resamples). Candidate and baseline always receive the
  same deck.
- **Guardrails:** P10 loss ≤ 150 points; increase in the share of games below
  6,000 ≤ 1.5 percentage points. Screening also requires the point estimate to
  be positive.
- **Reported but not used for selection:** median, SD, P05/P10/P90, wins/ties/
  losses, busts, holds, 21s, 777s, five-card rows, five-card 21s, longest scoring
  streak, completion/Perfect rate, decision p50/p95/p99 and wall time per game.
- **Minimum detectable gain (MDE80)** is `2.8 × paired SE`, an approximate 80%
  power check at that sample size. A non-significant interval is inconclusive,
  not proof of no effect.
- **Runtime under parallel shards** is wall time and is not a latency claim. Use
  the single-process latency path for live-path latency.

## Verification performed

- 20 hand-calculated rule checks pass against `gameEngine`.
- Baseline 3-deck smoke run is deterministic on replay; then a 20-deck baseline
  file is saved as the reproducible anchor.
- `tsc --noEmit -p lab/tsconfig.json` passes.
- Resume was interrupted after 3/12 pairs and resumed to 12/12 without
  duplication; a changed acceptance value is rejected as an incompatible
  checkpoint.
- `validate-sampler` compares exact expectimax with 32 shared sampled
  continuations on every endgame decision of 24 decks: 288 decisions, 1,366
actions. Level bias is −158 points (the fixed continuation is not optimal),
  while per-action regret MAE is 102 and the sampled-best action matches the
exact-best in 80% of decisions. Levels are never quoted as scores; only paired
differences with intervals are used, and they are not used for ranking.
- `hold-diagnose` compares the best safe plain placement with the best safe
  Hold+placement on 141 discretionary decisions: mean advantage −230 points, a
  saved Hold worth 397, zero missed and zero premature Holds after charging the
  option cost. No Hold candidate was carried.

## Known limits

- Sampled values use a fixed safe-greedy continuation, not the search itself.
  They are a diagnostic, not an unbiased value of the candidate’s full policy.
- Exact expectimax is limited to the last 12 cards; outside it, estimates are
  sampled.
- Screening/validation/holdout use the same fixed search budget as production.
  The deep-search candidate is deliberately simulation-only and is not a live
  latency recommendation.
- The value model is the existing trained model; no new model was trained in this
  cycle. A learned correction remains future work.
- Parallel shards share CPU; wall time per game varies with contention. Decision
  quality does not (the engine has a node budget, not a clock).
- The lab does not prove the real live game’s scoring beyond the checked code and
  documented assumptions. No live-game or timer exploit is used.
