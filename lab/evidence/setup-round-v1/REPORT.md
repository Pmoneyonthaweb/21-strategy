# Setup round v1 — 21 / five-card 21 setup and multi-column tradeoffs

Status: **screening complete, no candidate promoted.** Research branch
`research/decision-lab`, offline simulator only. The shipped engine, live app,
hosted code and default engine are unchanged.

The preceding four-candidate 400-pair screen is complete and frozen; its report
is [SCREEN_REPORT.md](../runs-v1/SCREEN_REPORT.md). This round uses fresh setup
discovery/tuning decks and leaves the confirmation seed untouched.

## 1. Rules verified

`npx tsx lab/research/cli.ts rules` validates these against the immutable rule
engine (`src/engine/gameEngine.ts`, `scoringEngine.ts`, `gameRules.ts`):

| Rule | Verified behaviour |
|---|---|
| Regular 21 | 400 points; column clears immediately |
| Three sevens (7-7-7) | 600 points; column clears |
| Five cards under 21 | 800 points; column clears |
| Five-card 21 | 1,000 points; column clears |
| Combination awards | **highest only**: a five-card 21 pays 1,000, not 1,000 + 800 + 400; 7-7-7 pays 600 only |
| Consecutive scoring clears | streak bonus 0 / 250 / 500 / 1,000 for the 1st…4th consecutive scoring card |
| Streak reset | a non-scoring placement resets it; a bust resets it; a Hold does **not** reset it |
| Bust | 0 points, one life lost, column clears; the third bust ends the game |
| Holds | 2 per game; a Hold needs a non-empty column and awards no points itself |
| Perfect deck | +1,000 only when all 52 cards are exhausted with zero busts (Holds are allowed) |
| Stranded cards | no points at the end; row totals are not paid |
| Deck | A–9 four copies each, ten-value cards 16 copies (52 total) |

Ambiguities remain only where the rule object already labels them as
assumptions (bust clears the lane, Holds do not forfeit Perfect, streak-reset
conditions). No scoring rule was changed in this round.

## 2. Setup-path diagnostic

`lab/research/setupPaths.ts` uses the generated transition table, so every
intermediate placement is evaluated by the same scoring engine as the game.
`enumerateSetups` walks legal placements from one column, stops at the first
clear or bust, and records the ordered ranks, clear kind, base points and exact
without-replacement probability. `setup` prints:

- immediate finishing ranks with unseen copies;
- legal 2-, 3- and 4–5-placement routes (ordered ranks);
- distinct finishers, the top finisher's share, and fallback five-card / 7-7-7
  clears;
- the current card separately (it is visible, not a random draw).

Example, discovery seed 2111020 / index 22 / turn 16 (`T` in hand, 36 unseen):

```
[col 1] 3          total 3    target P 12.13%   immediate 0
[col 2] 2 2 7      total 11   target P 40.40%   immediate T (13 copies, 36.11%)
[col 3] 9 8        total 17   target P 13.10%   immediate 4 (4 copies, 11.11%)
[col 4] empty      total 0    target P 15.56%   A-T / T-A 4.13% each
board: 4 target lanes, 0 immediate five-card 21, 2 immediate 21,
       10 distinct finishing ranks
       P(target next draw) = 47.22%
       P(target within 2 draws) = 74.29% (plain placements, no Holds)
```

The four-card 18 → 3 route is a five-card 21; the two-card 11 → any ten route
is a regular 21. Aces are evaluated by the real evaluator, so a hand that
becomes hard 22 does not appear as a 21. Ordinary five-card and 7-7-7 clears
are kept in `fallbacks`, distinct from the two target kinds.

### Full-board probability

`targetWithinDraws(cols, deck, 1|2)` computes the exact union event “at least
one target clear within the next one/two draws” over the whole board, choosing
plain placements to maximise the event. It accounts for lanes competing for the
same rank: two lanes waiting for the same ten contribute one copy-weighted
outcome, not two. It does not double-count branches because each branch is a
distinct ordered rank sequence with its conditional probability.

Limits, deliberately labelled:

- 1 or 2 draws only;
- plain placements, no Holds;
- the current card is not included (it is reported separately);
- it is an event probability, not a score value and not a policy.

“Can this be completed within several draws by sending other cards elsewhere?”
is answered by the existing bounded search and shared-continuation analysis
(`analyseDecision`): every plausible root action is forced from the same visible
state, then all actions use the same seeded without-replacement continuations.
The existing exact solver is reused for the last 12 cards. The real deck suffix
is kept in a separate `hindsight` field and is never used for ranking or
benchmarks.

## 3. Replay-backed setup ranking

Discovery run: 24 decks, seed 2111020, 1,248 decisions, 1,131 with a visible
setup, 32 shared continuations. Baseline mean 8,719, SD 1,133
([full report](../setup-diagnosis-24/setup-diagnosis.md)).

| Rank | Pattern | Decisions / games | Mean regret | Estimated impact/game (95% cluster interval) | Evidence |
|---:|---|---:|---:|---:|---|
| 1 | `setup-completion-missed` | 2 / 1 | 743 | 34.6 (−33.2 … 102.3) | moderate local, interval crosses zero |
| 2 | `setup-flexibility-lost` | 1 / 1 | 281 | 11.7 (−11.3 … 34.7) | weak |

Correct choices observed, not counted as errors: `regular21-taken` 221,
`five21-taken` 12, `five21-clear-taken` 3. There is **no recurring
high-confidence setup mistake** in this sample. The largest local miss is two
decisions on one deck; the impact interval is consistent with zero across games.

The strongest local example is the turn-16 replay above: the engine leaves a
live regular 21 and builds an empty column. The forced-action sample values the
21 at +614.8 under the original shared continuations, +556.8 with independent
orders per action, and +477.1 / +393.7 under a 300-node search continuation. The
earlier “+830” came from a different sample and is superseded. That evidence
motivated S1, but the rule built from it lost the paired global test (−79.0).

## 4. Existing setup/readiness/streak/Hold features

Audit before adding anything:

| Existing feature | What it already captures |
|---|---|
| `boardEvaluator.ts` `fourCardPotential` (900) | a 4-card lane’s chance to take one more safe card / clear |
| `threeCardPotential` (970) | chance the next two cards both fit a 3-card lane |
| `nextBestScore` (bounded to 1) | immediate scoring option, explicitly capped so an unrealised clear is never worth more than cashing it |
| `fragile`, `safeBreadth`, `stuck`, `deadLane` | single-landing risk, safe landing breadth, forced Hold/bust risk, dead lanes |
| `chainReadiness.ts` | exact without-replacement P(score next 1/2/3 cards), premium-armed lanes, redundant lanes waiting for the same rank, dead lanes, expected streak bonus ahead |
| `streakPlanner.ts` | exact choice-aware value of the streak run, up to four consecutive clears |
| search | exact endgame for the last 12 cards, no-avoidable-bust rule at every depth |
| v1 candidate family | Hold reset/any-lane, pure-mean endgame, deeper search; all screened or rejected |

The genuine diagnostic gap was explicit **path enumeration and finisher
concentration** (how many distinct ranks can finish, and how dependent a lane
is on one scarce rank). The new diagnostic fills that gap. It did not reveal a
recurring decision error that the existing leaf features miss. Adding a second
setup heuristic on top of `fourCardPotential` / `threeCardPotential` /
`nextBestScore` double-counts future value; the S2 result demonstrates that.

## 5. Candidates tested

All candidates share baseline B (`optimal-8` search + `maze-lin-v1c`), the same
node budget, same rules, same no-avoidable-bust filter and same exact endgame.

| ID | Change | Mechanism | Hash |
|---|---|---|---|
| `setup-completion-300` | take a legal regular 21 or five-card 21 within 300 search points of the base move | root re-rank; only when base is not already a target; highest search value among eligible targets | `b6fadcadbb13…` |
| `setup-completion-1000` | same with a 1,000-point band (ablation) | wider override | `dbc586bbe181…` |
| `setup-flex-300` | deck-aware setup potential inside 300 points | root re-rank by `reward + expected target points + 0.5 × fallback value + flexibility/ready/dead terms` | `3ea994deb04c…` |

The S2 heuristic does not include search values, streak value or the hold
reserve; it can prefer a visually promising board to a concrete scoring future.

### Smoke (correctness/runtime only — not evidence of improvement)

| Candidate | Decks | Baseline mean | Candidate mean | Difference | Runtime/game | Note |
|---|---:|---:|---:|---:|---:|---|
| `setup-completion-300` | 100 | 8,905.5 | 8,823.5 | −82.0 | 2.60 → 2.60 s | no bug; keep for screen |
| `setup-completion-1000` | 50 | 8,939 | 8,607 | −332.0 | 3.10 → 3.79 s | rejected as clearly weak |
| `setup-flex-300` | 20 | 8,990 | 7,142.5 | −1,847.5 | 4.05 → 1.42 s | rejected: bust games 25% → 60%, Perfect 75% → 40% |

The two rejected candidates were not carried to 400 pairs. The smoke filter is
for broken/clearly weak candidates; it is not a claim about either candidate’s
true mean, and neither is reported as a screened result.

## 6. Screening result — `setup-completion-300`

`lab/evidence/runs-setup-v1/setup-round-v1-screen-setup-completion-300-report.md`
(400/400 pairs, setup-tuning seed 2,111,021, 4 shards, generated
2026-11-06T21:28:05Z):

| Metric | Baseline | Candidate |
|---|---:|---:|
| Mean | 8,931.4 | 8,852.4 |
| Paired mean difference | — | **−79.0** |
| 95% CI | — | **−151.0 … −3.5** |
| Median | 9,050 | 9,000 |
| SD | 1,212.4 | 1,175.8 |
| P05 / P10 | 6,897.5 / 7,245 | 6,850 / 7,345 |
| Games below 6,000 | 0.5% | 1.0% |
| Games with a bust | 17.3% | 15.8% |
| Busts/game | 0.21 | 0.19 |
| Holds/game | 1.75 | 1.55 |
| Regular 21s/game | 13.37 | 13.70 |
| Five-card rows/game | 0.79 | 0.70 |
| Five-card 21s/game | 0.60 | 0.575 |
| Perfect decks | 82.8% | 84.3% |
| Completion | 99.75% | 99.75% |
| p95 / p99 decision ms | 56.2 / 3,240.8 | 55.3 / 3,263.0 |
| Runtime/game | 4,037 ms | 4,099 ms |
| Paired wins / ties / losses | — | 90 / 135 / 175 |

Guardrails pass (P10 loss −100, below-6,000 increase 0.50 pp), but the paired
interval is entirely below zero. **Decision: NEGATIVE. No promotion.**

A 20-deck replay sample adds the composition missing from the checkpoint
schema: streak points 1,600 → 1,250 per game; regular-21 points 5,340 → 5,580;
five-card-21 points 750 → 450; Perfect points 750 → 750; 34 → 28 Holds, spent at
24.3 → 26.7 cards remaining. The mechanism is visible: the candidate cashes
more regular 21s, gives up five-card-21 opportunities and streak points, and
loses 79 points/game on average. That is exactly the tradeoff the rule was
supposed to improve, and it does not improve it.

No avoidable busts were observed in the 20-deck sample (0 for both arms); the
400-pair checkpoint schema records total busts, not avoidability. The no-
deliberate-bust rule was not changed. No node-budget increase or budget overrun
occurred; p95 is essentially unchanged.

## 7. Representative replays

### Helped — seed 2111021 index 249 turn 3

Board `[5] [A] [] []`, current `T`; candidate plays `T → col 2` for 21. It wins
the deck 10,550 to 6,300 (+4,250), with a 4-streak, 15 regular 21s, no bust.
Replay: `replay-249-3-cand.json`.

### Hurt — seed 2111021 index 354 turn 7

Board `[9] [] [T] [7,4]`, current `T`; both engines see the same state.
Baseline plays `T → col 1` (value 8,034.5) and leaves the 3-card 11 for a
five-card 21. The candidate takes `7+4+T = 21` in col 4 for 400 points (value
8,027.5, a 7-point search gap), then loses the deck 5,800 to 9,250 (−3,450),
with two **unavoidable** busts and zero streak points. Baseline finishes with
one five-card 21, a 3-streak and no bust. Replay:
`replay-354-7-cand.json`; baseline replay: `replay-354-7-base.json`.

### Where the local diagnostic disagrees with the game

The discovery replay 2111020/22/16 remains a real local miss: the completion is
worth +556.8 (95% CI 454.3…659.3) even with independent orders per action, and
+393.7 (180.4…607.1) under a 300-node search continuation. The candidate would
take that 21. The 400-pair screen still loses. The explanation supported by the
data is therefore **not** that the replay was an artifact of a weak
continuation: the local advantage survives. It is that a rule which fires in
this position also fires in many others where cashing a 21 costs more board and
streak value than it gains, and the aggregate is negative. A local regret bound
is a hypothesis generator, not a global improvement claim.

## 8. Holds and busts

- The candidate does not add or remove Holds; it simply chooses 21s more often
  and therefore reaches Hold decisions less often. Holds/game fell 1.75 → 1.55.
- In the 20-deck sample Holds were spent slightly earlier (26.7 cards remaining
  vs 24.3), with fewer Holds used overall.
- The no-deliberate-bust filter is untouched. The hurt replay’s two busts were
  verified `unavoidableBusts`; there were no avoidable busts in the sample.
- The first bust forfeits the Perfect bonus exactly once, and a third bust ends
  the game; this is covered by the rule checks and the replay verifier. A
  two-bust game still completes all 52 cards (seed 354 candidate).

A setup-specific Hold candidate was not added: the v1 Hold candidates were
already screened (hold-any −356.4, guardrail failure; hold-reset −51.5,
inconclusive), and the setup diagnostic did not produce a new Hold-specific
recurring miss. That is a gap for a future round, not a claimed result.

## 9. Decision and next experiment

**No candidate met the predeclared promotion criteria.** The baseline B remains
the reference; production A, the live app and the hosted code are unchanged.
The setup-confirmation plan
([setup-round-v1-confirm.json](../../experiments/setup-round-v1-confirm.json))
still has no candidate and its 1,000 decks (seed 2,111,022) were never opened.

The evidence points away from another setup root override. The strongest
recurring pattern in the earlier diagnosis is **root ordering** (15 decisions
across 8 discovery games, estimated 565 points/game, 95% CI 344…799), not setup
completion. The v1 compute probe (`deep-search-32k`, +57.6, 95% CI −37.3…+151.1,
p95 632 ms) was inconclusive and too slow for the live path. The next
experiment should be a **budget-matched adaptive root search**: keep the
production 8,000-node budget for clear decisions, spend extra nodes only when
the top two root values are close, and measure the p95 latency and score
against the same paired decks. That is a compute/ordering experiment, not a
setup heuristic, and it must be screened before any confirmation set is opened.

## 10. Reproduction

```sh
cd research-decision-lab

# rules and hand-calculated checks
npx tsx lab/research/cli.ts rules --out lab/evidence/rules-v1.json

# one setup path enumeration / forced-action replay
npx tsx lab/research/cli.ts setup --seed 2111020 --index 22 --turn 16 \
  --out lab/evidence/setup-replay-22-16.json

# ranking over fresh discovery decks
npx tsx lab/research/cli.ts setup-diagnose --decks 24 --rollouts 32 \
  --out lab/evidence/setup-diagnosis-24

# 400-pair screen (resumes from its JSONL checkpoints; all 400 are complete)
npx tsx lab/research/cli.ts run \
  --plan lab/experiments/setup-round-v1-screening.json \
  --candidate setup-completion-300 --out lab/evidence/runs-setup-v1

# read the frozen result
npx tsx lab/research/cli.ts report \
  --plan lab/experiments/setup-round-v1-screening.json \
  --candidate setup-completion-300 --out lab/evidence/runs-setup-v1

# flagged local decision
npx tsx lab/research/cli.ts replay --seed 2111020 --index 22 --turn 16 \
  --rollouts 32 --out lab/evidence/replays/setup-22-16.json

# candidate help/hurt replays
npx tsx lab/research/cli.ts replay --seed 2111021 --index 249 --turn 3 \
  --candidate setup-completion-300 --rollouts 32 \
  --out lab/evidence/runs-setup-v1/replay-249-3-cand.json
npx tsx lab/research/cli.ts replay --seed 2111021 --index 354 --turn 7 \
  --candidate setup-completion-300 --rollouts 32 \
  --out lab/evidence/runs-setup-v1/replay-354-7-cand.json
```

Identity and frozen settings:
[setup-round-v1-manifest.json](../../experiments/setup-round-v1-manifest.json).
Completed counts: 400/400 screen pairs; 100, 50 and 20 smoke decks; 0/1,000
confirmation pairs. Checkpoint report time 2026-11-06T21:28:05Z. No run is
currently active.

## 11. Limitations and identity notes

- The 1/2-draw joint probability is exact but excludes Holds and the current
  card; it is an event diagnostic, not a policy value.
- Multi-draw comparisons use 32 shared continuations under the fixed
  safe-greedy policy. That policy can overvalue clears, as the 354 replay shows.
  The 400-pair game result is the authoritative comparison.
- The checkpoint schema stores total busts, not avoidable/unavoidable; the
  replay verifier computes both and the 20-deck sample is reported separately.
- Identity v2 now hashes the full policy import closure (72 files), including
  `setupFlex.ts`, `setupPaths.ts` and the live engine graph; a change to any of
  them changes the run identity and rejects an incompatible resume. The frozen
  v1 four-candidate checkpoints were produced before that change and are
  verified against the frozen v1 file list, so they remain readable; their
  archived report is authoritative.
- Smoke batches are correctness/runtime filters, not powered comparisons. The
  1,000-deck confirmation set was not opened because no candidate advanced.

## 12. Completion of the two open prompt items

Two items this report listed as unfinished have since been implemented and run:

| Item | Result | Evidence |
|---|---|---|
| Sampled estimates vs the exact solver | 288 endgame decisions, 1,366 actions: level bias −158, per-action regret MAE 102, sampled-best = exact-best 80% | [sampler-check.md](../../evidence/sampler-check/sampler-check.md) |
| Hold valuation (safe vs Hold+placement, saved-Hold value) | 141 sampled decisions: mean advantage −230, saved Hold worth 397; **1 missed** (impact 7.0/game, 95% −6.7 … 20.8), 0 premature; 141/141 Hold arms carried one fewer Hold | [hold-diagnosis.md](../../evidence/hold-diagnosis/hold-diagnosis.md) |

No Hold candidate was carried: the corrected sample has one local miss (+581,
95% CI 168 … 994) whose per-game impact interval crosses zero, not a recurring
pattern. The pre-audit claim of zero misses was a double count: the advantage
already pays for the Hold, so comparing it to the saved-Hold value again (581 vs
688) charged the same resource twice. The round decision is unchanged — no
promotion, baseline B stays the reference, default and live engines untouched.

The follow-up audit added two more results:

| Item | Result | Evidence |
|---|---|---|
| Estimator error on the quantity a replay uses | 5,248 action pairs: paired difference MAE 164.8, sign agreement 88.3%, Kendall tau 0.832, selection inflation +29.1 | [estimator-audit.md](../estimator-audit/estimator-audit.md) |
| Earlier-game continuation sensitivity | 32 decisions: shared orders −107.2 (−204.4…−10.0), independent orders +14.4 (−90.0…118.7); no established aggregate inflation | [continuation-check.md](../continuation-check/continuation-check.md), [independent](../continuation-check-independent/continuation-check.md) |
| Compute round: adaptive root search | 400/400 both arms: close-boost-4 vs an equal-realized-node fixed control +18.0 (−40.8…81.0) at node ratio 0.986; INCONCLUSIVE, no promotion | [comparison](../runs-search-v1/comparison-adaptive-vs-fixed.md) |
Full write-up, limits and reproduction: [COMPLETION.md](COMPLETION.md).
