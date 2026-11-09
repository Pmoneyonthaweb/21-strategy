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

# earlier-game policy sensitivity: greedy vs a stronger search continuation,
# shared rank orders (paired) and independent orders per action (unpaired)
npx tsx lab/research/cli.ts validate-continuation --decks 16 --rollouts 16 \
  --search-nodes 300 --every 6 --max-per-game 3 \
  --out lab/evidence/continuation-check
npx tsx lab/research/cli.ts validate-continuation --decks 16 --rollouts 16 \
  --search-nodes 300 --every 6 --max-per-game 3 --independent \
  --out lab/evidence/continuation-check-independent

# paired action-difference error, ranking accuracy and selection bias
npx tsx lab/research/cli.ts estimator-audit \
  --input lab/evidence/sampler-check/sampler-check.json \
  --out lab/evidence/estimator-audit

# one replay claim, re-estimated across independent seeds and a stronger policy
npx tsx lab/research/cli.ts reassess --seed 2111020 --index 22 --turn 16 \
  --rollouts 64 --seeds 8 --search-rollouts 24 --search-seeds 4 \
  --out lab/evidence/setup-reassess
# same, with a fresh rank-order set for every action (no common random numbers)
npx tsx lab/research/cli.ts reassess --seed 2111020 --index 22 --turn 16 \
  --rollouts 64 --seeds 8 --search-rollouts 24 --search-seeds 4 --independent \
  --out lab/evidence/setup-reassess-independent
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

**How to read the Hold check (corrected 2026-11-07).** `advantage` is the paired
difference between the best safe Hold+placement and the best safe plain placement
from the same state. The Hold arm already continues with `h − 1` Holds and the
plain arm with `h`, because `compactApply` spends the Hold before the rollout, so
the advantage is **net of the Hold's cost**. Classification uses the paired
interval only; a positive lower bound is a miss when the engine saved. `option`
(`E[score | h] − E[score | h−1]` at the plain post-move state) is a separate
diagnostic and must not be subtracted again. The rerun is bit-identical on the
advantages, reports 141/141 Hold arms with one fewer Hold, and finds one miss,
not zero. See `lab/evidence/audit-2026-11-07/AUDIT.md`.

**How to read the estimator.** Sampled arms are *policy values* under the fixed
continuation; the exact arm is the optimal value. The paired best-vs-chosen
interval covers the exact difference 92.9% of the time; per-action level coverage
is 58% because the estimand differs. Selection inflation is +29 points, but it is
dominated by the continuation's −112-point bias on the best level. Following the
sampler's argmax would cost 21.9 points on average (over 300 in 1.1% of endgame
decisions); the engine's own endgame regret is 3.7. `estimator-audit` adds the
pair-level view a replay actually uses: **164.8-point MAE** on paired
action-difference estimates, 88.3% sign agreement, Kendall tau 0.83, and +21.3
points of top-gap inflation. A few-hundred-point local gap is therefore within
noise for one position. Earlier-game estimates are not calibrated —
`validate-continuation` measures their policy sensitivity instead, and the
shared-order and independent-order arms disagree in sign (−107.2 vs +14.4), so
no aggregate inflation claim is made.

### 10. Compute round: adaptive root search

The production search already boosts the node budget 2× when the top two root
actions are within 100 points (`closeGap`), so the candidate is an increment:
`close-boost-4` raises that multiplier to 4×. The control is
`fixed-nodes-matched`, a uniform cap with no close boost, calibrated so its
**realized** node count matches the adaptive arm (a uniform cap does not raise
realized work one-for-one because the depth schedule stops early).

```sh
# 400 paired decks on the search-tuning role (seed 2111041), 4 shards each
npx tsx lab/research/cli.ts run --plan lab/experiments/search-round-v1-screening.json \
  --candidate close-boost-4 --out lab/evidence/runs-search-v1
npx tsx lab/research/cli.ts run --plan lab/experiments/search-round-v1-screening.json \
  --candidate fixed-nodes-matched --out lab/evidence/runs-search-v1

# per-arm reports and the predeclared primary comparison
npx tsx lab/research/cli.ts report --plan lab/experiments/search-round-v1-screening.json \
  --candidate close-boost-4 --out lab/evidence/runs-search-v1
npx tsx lab/research/cli.ts report --plan lab/experiments/search-round-v1-screening.json \
  --candidate fixed-nodes-matched --out lab/evidence/runs-search-v1
npx tsx lab/scratch/compareArms.ts

# regenerate the authoritative reconciliation of both numbers
npx tsx lab/research/cli.ts reconcile --out lab/evidence/reconciliation
```

Result: both arms completed 400/400. Adaptive vs baseline +22.4 (95% CI −29.9…
73.4); fixed control vs baseline +4.4 (−69.9…76.9); **primary adaptive vs fixed
+18.0 (−40.8…81.0) at a measured 0.986 node ratio**. The equal-compute match
succeeded and no allocation benefit is detectable. Paired SDs are 530 (vs
baseline) and 619 (vs the control), so 400 pairs resolve only 74–103 points. The
predeclared 25-point margin needs about **3,526 pairs** vs baseline or **4,802**
vs the control (`reconcile` recomputes this from the checkpoints; the earlier
“~9,000” used the 1,269-point score-level SD and was wrong). The decision is
INCONCLUSIVE, not “adaptive search fails”. No candidate was promoted, the
default engine is unchanged, and `search-confirm` (seed 2111042) remains
unopened.

Resume either arm after an interruption with the same `run` command: checkpoints
are per-shard JSONL and the runner skips completed deck indices, refusing a
resume if the manifest identity or plan changed.

## Strategy discovery campaigns

The discovery machinery turns recorded weaknesses into generated candidates and
runs the cycle diagnose → generate → screen → select → refine → screen →
validate → confirm. It is offline only: it uses the existing engine path, the
frozen five-deck role scheme, the same pairing runner and the same search budget
as the baseline. The default engine, live app and archived evidence are never
modified.

| Piece | File |
|---|---|
| Decision features and weakness patterns | `lab/research/discovery/features.ts` |
| Bounded genome space and mutations | `lab/research/discovery/genome.ts` |
| Campaign state machine, budgets, checkpoints | `lab/research/discovery/campaign.ts` |
| CLI | `lab/research/discovery/cli.ts` |

**Diagnosis.** One row per decision with ≥2 legal actions is built from the
visible state only: board codes, empty/clogged/dead lanes, five-card lanes,
remaining tens/aces/low cards, Holds, lives, streak, banked score, action count,
safe-action count, available 21/777/five-card/five-card-21/scoring actions,
chosen action and immediate reward. Events are checkable predicates
(`missed-21`, `streak-reset`, `hold-on-healthy`, `forced-bust`,
`low-cover-choice`, `clogged-board`) and are grouped into
cards × streak × Holds × cover × clogged × ten-density buckets (scarce ≤5,
normal 6–11, rich ≥12 remaining ten-value cards), then ranked by
frequency × severity. A pattern proposes a candidate family; it cannot change a
score.

**Search space.** A genome is a declarative candidate spec: one implemented
switch plus parameters inside fixed bounds (`epsilon` 50–1,200 in steps of 50;
`scoredBoost` 0–800; `holdValue` 0–600; `clogPenalty` 0–400; `boost` 2–8;
`closeGap` 50–300; `minStreak` 1–4; `anyLane` 0–1; `nodeBudget`
8,000–50,000). Unknown switches or out-of-bounds values are rejected. Generation
1 seeds one genome per diagnosis family; generation N+1 mutates the **measured**
winner — a positive parent gets a wider band and amplified weights, a
non-positive parent gets a narrower band and a family crossover. Each genome
records parent, method, settings, hypothesis, targets, failure mode and a hash.
The space is finite and deterministic given the campaign seed and mutation
counter; there is no random global search.

**Fairness and repeated selection.** Screening uses `discover-development`,
validation `discover-validation`, confirmation `discover-confirmation`; the
three roles have disjoint seeds and the runner's `assertDisjoint` guard aborts
if any deck hash overlaps. Screening is selection evidence only. The validation
alpha is `0.05 / (number of screened genomes)`; confirmation uses the frozen
final-attempt alpha `0.025` and is opened once per campaign. If a result sends
the lab back to tuning, that confirmation set is retired, not reused.

**Budget and resume.** Games and search nodes are counted from the completed
checkpoints, not estimated; the campaign stops before a job that would exceed
`maxGames` or after the node budget is exhausted. State is written atomically
after every job and every transition (`campaign.json`), shard results are
per-index JSONL, and a resume re-runs only the incomplete job. A resume is
rejected when the policy source, rules, discovery code, config hash or RNG
identity changed; verified by a tampered-copy guard test (exit 1, "Incompatible
campaign resume").

```sh
# bounded example campaign (two generations, smoke-sized samples)
npx tsx lab/research/discovery/cli.ts start \
  --config lab/experiments/discovery-v2.json --out lab/evidence/discovery-v2
npx tsx lab/research/discovery/cli.ts status --out lab/evidence/discovery-v2

# continuous campaign (generations until maxGenerations or budget)
npx tsx lab/research/discovery/cli.ts start \
  --config lab/experiments/discovery-soak-v3.json --out lab/evidence/discovery-soak-v3
npx tsx lab/research/discovery/cli.ts stop   --out lab/evidence/discovery-soak-v3
npx tsx lab/research/discovery/cli.ts resume --out lab/evidence/discovery-soak-v3
```

**Campaign `discovery-v2` (bounded, 2 generations).** Diagnosis role seed
2,111,050, 12 decks, 624 decisions (609 actionable), base mean 8,587.5 (SD
1,150.7); events missed-21 28, streak-reset 1, hold-on-healthy 13, forced-bust
3, low-cover-choice 0, clogged-board 0. Generation 1: `setup-completion ε=150`
screened **−246.9** (95% CI −578.1…65.6, guardrails pass); `hold-reset ε=300,
anyLane=1` **−1,050.0** (−1,637.5…−493.8, guardrails FAIL). Generation 2 was
derived from the measured winner with a narrowed band and a Hold-scope
crossover: `setup-completion ε=50` **−287.5** (−603.1…9.4); `hold-reset ε=150,
anyLane=1` **−506.25** (−1,340.6…234.4). The top missed-21 bucket is
`end/none/0/covered/0/tens=scarce` (8 events on 5 decks), so the setup family
still seeds first; `discovery-v1` is preserved and produced the same candidate
hashes and screens, which is also a determinism check. No candidate had a
positive screen, so validation stayed closed. Cost: 4 candidates, 128 games,
28.9M nodes, 263 s player time (146 s wall).

**Campaign `discovery-soak-v3` (continuous, 3 generations).** The same cycle on
8 diagnosis decks and 8 screen pairs, budget 300 games / 150M nodes. Generation
1 `setup-completion ε=150` screened −125.0 (−525.0…162.5) and beat
`hold-reset` −593.8; generation 2 (`setup-completion ε=50` −206.3, `hold-reset
ε=150` −806.3) was derived from it; generation 3 (`hold-reset ε=50` **−18.8**,
−493.9…425.0, and `setup-streak ε=100` −212.5) was derived from the generation-2
winner. The first generation-2 screen was killed with SIGTERM after 1/8 pairs;
`resume` completed the missing indices 0,2,4,6 and 3,5,7, left 4+4 unique pair
records per shard, and finished with the same job key. `discovery-soak-v1`
(killed at 6/8) and `discovery-soak-v2` (uninterrupted) are preserved and
produced the same screens. Total 6 candidates, 96 games, 22.5M nodes, 122 s
player time. No candidate had a positive screen, so validation and confirmation
were never opened and **no champion exists**; the champion branch (artifact +
pause) is implemented but unexercised. Full reports:
`lab/evidence/discovery-v2/REPORT.md`, `lab/evidence/discovery-soak-v3/REPORT.md`
and the consolidated `lab/evidence/discovery/CAMPAIGN_REPORT.md`.

**What this demonstrates.** Generated candidates are real engine configurations
that ran on paired decks; the generation-2 and generation-3 parents are the
measured winners, so screening results changed the next generation. The
repeated negative result is the same mechanism the earlier rounds found: inside
the search's confidence band, forcing a 21, a Hold reset or a setup tie-break
loses more than it gains. More five-card 21s or more cleared rows would not by
themselves be evidence of a better policy.

**Machine requirements and unattended operation.** One shard is one Node 26
process, roughly one core and a few hundred MB; `screenShards`/`validationShards`
control concurrency (2 here on an 8-core, 8 GB host). The campaign is a single
long-lived process that spawns shard runners, so unattended continuous research
needs a persistent machine (desktop or server) with the checkout on disk — a chat
session cannot host it after the turn ends. It observes its own budget and stop
marker, and any interruption is resume-safe. None of these runs touched the
production engine or a live game.

## Continuous unattended operation

The campaign can run as a persistent service. `lab/research/discovery/supervise.ts`
owns one output directory: it starts a missing campaign, resumes a running one
from the per-pair checkpoints, waits for `cli.ts resume` after a deliberate stop,
and exits cleanly on `complete`, `champion` or `budget-exhausted`. Crash retries
use exponential backoff (15 s … 5 min); the campaign writes `campaign.json`
atomically after every job and `heartbeat.json` on every transition. The macOS
LaunchAgent installer is `lab/runner/install-launchd.sh`; `lab/runner/README.md`
has the exact commands and the Linux systemd equivalent.

The continuous configs declare four hard limits, checked before every job:
`maxGames` and `maxSearchNodes` from completed checkpoints, `maxWallClockMs` from
the campaign creation time, and `maxStoredBytes` from a recursive measurement of
the output directory. `status`, `REPORT.md` and `heartbeat.json` show used and
allowed values plus the reason for any stop.

`progress` records the best screen, the last generation that improved it, the
number of stagnant and no-positive generations, duplicate genomes rejected by
mutation, and the generated family counts. After `stagnationWindow` generations
(12 in the continuous configs) without a new best, or without any positive
guardrail-passing screen, `status`/`REPORT.md` print `PROGRESS WARNING` and the
heartbeat carries the warning. That is the signal to expand the strategy
families; the campaign keeps running, it does not silently stop.

**Verified 2026-11-09.** The actual 24-hour config (`discovery-continuous-v1`,
seed 2111071) ran eight generations: 16 candidates screened, 296 games,
69,956,967 search nodes, 447 s player time, 1.3 MB on disk of a 1 GiB limit.
Generation 4 screened `lane-swap` at **+18.8** (95% CI 0.0…56.3), the first
positive screen; validation on the disjoint role returned **0.0 (0.0…0.0)**,
so the candidate was retired and the campaign continued to generation 8. It was
stopped gracefully; the heartbeat ended `stopped`, the supervisor paused, and a
resume produced zero duplicate pair records. The deterministic fixture
`src/tests/discoveryAcceptance.test.ts` (5/5) exercises validation → confirmation
→ champion artifact → pause with the real `paired()` bootstrap and the real
+25-point gates, rejects a +10-point confirmation, and stops at both the
wall-clock and storage limits. A fresh-seed 24-hour trial (`discovery-continuous-trial`,
seed 2111072) is running under launchd. Killing the supervisor with SIGKILL made
launchd record exit 137 and restart it with a new pid; the campaign resumed from
checkpoints at the next generation with zero duplicate pairs. The macOS warning
`getcwd: Operation not permitted` comes from launchd starting a shell in the
Downloads checkout; the campaign's reads and writes still succeed, but a
checkout outside a TCC-protected folder avoids the warning.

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
- Focused suite `identity`, `setupPaths`, `holdValue`: 27/27 tests pass. The
  identity test covers the new `setupInteraction.ts` module after it was added
  to the hashed policy closure.
- Resume was interrupted after 3/12 pairs and resumed to 12/12 without
  duplication; a changed acceptance value is rejected as an incompatible
  checkpoint.
- Discovery campaigns: `discovery-v1`/`discovery-v2` completed two generations
  with identical candidate hashes and screens; `discovery-soak-v3` was killed
  after 1/8 pairs of its first generation-2 screen and resumed to 4+4 unique
  pairs per shard, then finished three generations; `discovery-soak-v1` (6/8)
  and `discovery-soak-v2` (uninterrupted) reproduce the same screens. A
  tampered `campaign.json` copy is rejected with exit 1 and "Incompatible
  campaign resume"; no candidate reached validation, so confirmation was never
  opened. `discovery-budget-v1` (20-game allowance) stopped after one 16-game
  screen with status `budget-exhausted` and a refused resume. `discovery-soak-v4`
  was stopped gracefully after two in-flight generation-1 jobs; it closed
  `stopped`, then `resume` completed all three generations without re-running
  them.
- `reconcile` regenerates the agreement and sample-size numbers from saved
  artifacts; both audit documents now quote that file (40.6% shared vs 25.0%
  independent, 3,526/4,802 pairs for 25 points).
- `validate-sampler` compares exact expectimax with 32 shared sampled
  continuations on every endgame decision of 24 decks: 288 decisions, 1,366
actions. Level bias is −158 points (the fixed continuation is not optimal),
  while per-action regret MAE is 102 and the sampled-best action matches the
exact-best in 80% of decisions. Levels are never quoted as scores; only paired
differences with intervals are used, and they are not used for ranking.
- `estimator-audit` re-derives 5,248 action pairs from that artifact: paired
action-difference bias +7.8, MAE 164.8, RMSE 246.2, sign agreement 88.3%,
  Kendall tau 0.832, exact ranking 63.9%, selection inflation +29.1.
- `validate-continuation` runs 32 pre-endgame decisions in two order designs.
  Shared orders: greedy 216.7 vs search 109.5 (−107.2, 95% CI −208.5…−15.0).
  Independent orders: 262.9 vs 277.2 (+14.4, 95% CI −87.7…118.4). The sign
  changes, so earlier-game continuation inflation is **not established**;
  policy sensitivity varies widely by position.
- The root-ordering replay survives independent orders (+556.8 greedy,
  95% CI 454.3…659.3; +393.7 search, 180.4…607.1) while its global rule still
  lost −79.0 points/game in the 400-pair screen. Local evidence proposes;
  only the paired screen decides.
- `hold-diagnose` compares the best safe plain placement with the best safe
  Hold+placement on 141 discretionary decisions: mean advantage −230 points, a
  saved Hold worth 397. The corrected rule finds one missed Hold (net +581, 95%
  CI 168…994; 7.0 points/game, interval −6.7…20.8) and no premature Holds, with
  141/141 Hold arms carrying one fewer Hold. No Hold candidate was carried.

## Known limits

- Sampled values use a fixed safe-greedy continuation, not the search itself.
  They are a diagnostic, not an unbiased value of the candidate’s full policy.
  `validate-continuation` measures how much a claim depends on that choice;
  it is a proxy, not a correction.
- Exact expectimax is limited to the last 12 cards; outside it, estimates are
  sampled and their absolute calibration is unresolved.
- Experiment identity is versioned. New runs hash the full policy import closure
  (72 files, identity v2); historical v1 checkpoints are verified against the
  frozen v1 list so they remain readable.
- Screening/validation/holdout use the same fixed search budget as production.
  The deep-search candidate is deliberately simulation-only and is not a live
  latency recommendation.
- The value model is the existing trained model; no new model was trained in this
  cycle. A learned correction remains future work.
- Parallel shards share CPU; wall time per game varies with contention. Decision
  quality does not (the engine has a node budget, not a clock).
- The lab does not prove the real live game’s scoring beyond the checked code and
  documented assumptions. No live-game or timer exploit is used.
