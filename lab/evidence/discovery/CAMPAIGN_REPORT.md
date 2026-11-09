# Strategy-discovery round, 2026-11-07

Branch: research worktree `research-decision-lab` (production engine, live app and
hosted defaults untouched). Everything in this report is offline simulation.

## 1. Numbers reconciled from one calculation

`npx tsx lab/research/cli.ts reconcile --out lab/evidence/reconciliation` reads
only saved artifacts and writes
[RECONCILIATION.md](../reconciliation/RECONCILIATION.md). It is the single
source for both disputed numbers.

Continuation argmax agreement, same 32 decisions, two sampling designs:

| Design | Same argmax | Wilson 95% | Greedy gain | Search gain | Difference (95% CI) |
|---|---:|---|---:|---:|---|
| shared orders | 13/32 = 40.6% | 25.5…57.7% | 216.7 | 109.5 | −107.2 (−208.5…−15.0) |
| independent orders | 8/32 = 25.0% | 13.3…42.1% | 262.9 | 277.2 | +14.4 (−87.7…118.4) |

The discrepancy is the estimator design, not two contradictory results.
Shared rank orders remove action-level noise so both policies face the same
futures; independent orders add sampling noise to each argmax and agreement must
fall even when the policies are unchanged. Neither figure is "more correct" — the
design must be quoted with the number.

Sample-size arithmetic, from the frozen 400-pair search screen:

| Comparison | Mean | Paired SD | SE | 95% CI | MDE80 |
|---|---:|---:|---:|---|---:|
| close-boost-4 − baseline | +22.4 | 530.2 | 26.5 | −29.9…73.4 | 74.2 |
| fixed-nodes-matched − baseline | +4.4 | 736.4 | 36.8 | −69.9…76.9 | 103.1 |
| close-boost-4 − fixed control | +18.0 | 618.7 | 30.9 | −40.8…81.0 | 86.6 |

Pairs needed for a 25-point margin: **3,526** vs baseline, **4,802** vs the fixed
control. The earlier "~9,000" used the 1,269-point score-level SD instead of the
paired SD, overstating the requirement by roughly 3×.

## 2. Discovery cycle

Harness (all new, research branch):

- `lab/research/discovery/features.ts` — visible-state features and checkable
  weakness events, bucketed by cards/streak/Holds/cover/clogged/ten-density
  (scarce ≤5, normal 6–11, rich ≥12 remaining ten-value cards) and ranked by
  frequency × severity.
- `lab/research/discovery/genome.ts` — bounded genome space; generation-1 seeds,
  measured-winner refinements, parameter bounds, provenance and hashing.
- `lab/research/discovery/campaign.ts` — cycle state machine, budgets,
  checkpoints, identity guards, validation/confirmation gates, champion artifact.
- `lab/research/discovery/cli.ts` — `start`, `run`, `status`, `stop`, `resume`.

Measurable inputs available to every diagnosis row: board/lane shape, remaining
rank counts (tens, aces, low cards), streak, Holds and lives, bust exposure
(safe-action count, forced busts), available regular 21s, five-card 21s,
five-card clears, three-sevens and scoring actions, immediate reward. Full-game
paired results decide which combination becomes the next parent.

Search space (finite and explicit): `setup-completion`, `setup-flex`,
`setup-streak`, `hold-reset`, `hold-defer`, `streak-guard`, `five-chase`,
`close-boost`, `fixed-nodes` with the parameter bounds listed in the campaign
report. Generation N+1 mutates the measured winner only: positive parent →
wider band / amplified weights; non-positive parent → narrower band and a family
crossover.

Selection accounting: screening is selection evidence only. Validation alpha =
0.05 / screened-genome count; confirmation uses the frozen final-attempt alpha
0.025, once per campaign. Any retune retires that confirmation set.

## 3. Campaigns `discovery-v1` / `discovery-v2` (bounded, two generations)

Configs `lab/experiments/discovery-v1.json` and `discovery-v2.json`; state and
reports in the matching evidence directories. `discovery-v2` is the reported
run after the ten-density grouping was added; `discovery-v1` was preserved and
re-ran to the same candidate hashes and the same screens, so the two are both a
replication and a determinism check. Diagnosis seed 2,111,050, 12 decks, 624
decisions (609 actionable), base mean 8,587.5 (SD 1,150.7).

| Gen | Candidate | Parent | Method | Settings | Screen Δ | 95% CI | Guardrails |
|---:|---|---|---|---|---:|---|---|
| 1 | d01-g1-setup-completion | baseline-B | diagnosis-seeded | epsilon=150 | −246.9 | −578.1…65.6 | pass |
| 1 | d02-g1-hold-reset | baseline-B | diagnosis-seeded | epsilon=300, anyLane=1 | −1,050.0 | −1,637.5…−493.8 | FAIL |
| 2 | d05-g2-tighten | d01-g1-setup-completion | refine/epsilon-narrow | epsilon=50 | −287.5 | −603.1…9.4 | pass |
| 2 | d06-g2-lane-swap | d01-g1-setup-completion | refine/hold-scope-swap | epsilon=150, anyLane=1 | −506.25 | −1,340.6…234.4 | FAIL |

The generation-2 set exists only because generation 1 measured d01 as the
winner; its hypotheses quote that result. No screen was positive, so the
validation role was not opened. Cost: 128 games, 28,889,489 nodes, 263 s of
in-run player time (146 s wall with two shards).

Composition result: the top missed-21 bucket is now
`end/none/0/covered/0/tens=scarce` with 8 events on 5 decks, followed by
`end/none/1/.../tens=scarce` with 5; the mid-game buckets are `normal` ten density.
Missed 21s therefore concentrate late with few ten-value cards left, which is
why the setup family still seeds first even after the extra dimension. Adding
the dimension did not change the top pattern's count (8 ≥ 4), so generation 1
kept `epsilon=150`; that is a measured outcome, not a hard-coded choice.

## 4. Campaign `discovery-soak-v3` (continuous, three generations, interruption)

Config `lab/experiments/discovery-soak-v3.json`; state and report in
`lab/evidence/discovery-soak-v3/`. Continuous mode, max 3 generations, budget
300 games / 150M nodes. `discovery-soak-v1` (interrupted at 6/8 pairs) and
`discovery-soak-v2` (uninterrupted) are preserved and produced the same screens;
they are replications, not independent deck sets.

| Gen | Candidate | Parent | Method | Settings | Screen Δ | 95% CI |
|---:|---|---|---|---|---:|---|
| 1 | d01-g1-setup-completion | baseline-B | diagnosis-seeded | epsilon=150 | −125.0 | −525.0…162.5 |
| 1 | d02-g1-hold-reset | baseline-B | diagnosis-seeded | epsilon=300, anyLane=1 | −593.8 | −881.3…−337.5 |
| 2 | d05-g2-tighten | d01 | refine/epsilon-narrow | epsilon=50 | −206.3 | −556.3…0.0 |
| 2 | d06-g2-lane-swap | d01 | refine/hold-scope-swap | epsilon=150, anyLane=1 | −806.3 | −2,181.3…125.0 |
| 3 | d10-g3-lane-swap | d05 | refine/hold-scope-swap | epsilon=50, anyLane=1 | −18.8 | −493.9…425.0 |
| 3 | d11-g3-interaction | d05 | refine/setup-streak-crossover | epsilon=100, 150/150/100 | −212.5 | −1,456.3…975.0 |

Interruption/resume evidence: the first generation-2 screen was killed with
SIGTERM mid-job after 1 of 8 pairs (shard 0: none; shard 1: index 1). `resume`
completed indexes 0,2,4,6 and 3,5,7; the finished shards hold 4 + 4 unique pair
records, no duplicate index, and the same job key. Completed generation-1 jobs,
spend and the two generations were preserved; the campaign then finished
generations 2–3 and closed. Cost: 96 games, 22,492,850 nodes, 122 s player time
across the interrupted run and its resume.

Graceful stop is exercised on `discovery-soak-v4`: `stop` was issued while
generation 1 was running. Both generation-1 jobs ran to completion (32 games),
the campaign logged "stop marker observed; no new job started" and closed
**stopped** with the generation winner still pending; `resume` removed the marker,
selected the winner and completed all three generations (96 games, 22,492,850
nodes, 117 s). An earlier stop issued before the first job had also closed the
campaign with "stop marker observed before resume; nothing started". The marker
is a file (`STOP`) checked between jobs, so a running process cannot silently
overwrite a stop request.

Budget stop is exercised too: `discovery-budget-v1` (config
`lab/experiments/discovery-budget-v1.json`, 20-game allowance) completed one
16-game screen, refused to start the next candidate ("game budget: 16 spent, 16
needed, 20 allowed"), and closed as **budget-exhausted**. `resume` exits 1 with
"Budget exhausted; start a new campaign with a larger budget (results are
preserved)." Completed checkpoints are retained.

## 5. Outcome

- The automation works: real generated candidates, two and three generations,
  next-generation parents chosen from measured screens, resumable checkpoints,
  disjoint deck roles and a rejected incompatible resume (guard test: exit 1,
  "Incompatible campaign resume").
- The strategy result is **negative**: every generated setup/Hold candidate lost
  on the paired screen, and continuous mode never produced a positive
  guardrail-passing finalist, so validation and confirmation were not opened and
  **no champion artifact exists**. The champion branch is implemented but has
  not been exercised by a passing candidate.
- This matches the earlier loop's finding: forcing clears, resets or setup
  heuristics inside the search band loses more than it gains. More five-card 21s
  or more cleared rows alone are diagnostics, not promotion evidence.
- Diagnostic limitation found during the cycle: the `low-cover-choice` feature
  never fired because the cover metric saturates near 0.994 on these decks; its
  band threshold should be recalibrated from the observed distribution before
  the next campaign. This is recorded, not silently "fixed", because it would
  change the diagnosis protocol.

## 6. Commands

```sh
cd research-decision-lab

# authoritative reconciliation
npx tsx lab/research/cli.ts reconcile --out lab/evidence/reconciliation

# bounded example campaign
npx tsx lab/research/discovery/cli.ts start \
  --config lab/experiments/discovery-v2.json --out lab/evidence/discovery-v2

# continuous campaign (soak config; stop/resume demonstrated below)
npx tsx lab/research/discovery/cli.ts start \
  --config lab/experiments/discovery-soak-v3.json --out lab/evidence/discovery-soak-v3

# status / stop / resume for either campaign
npx tsx lab/research/discovery/cli.ts status --out <campaign-dir>
npx tsx lab/research/discovery/cli.ts stop   --out <campaign-dir>
npx tsx lab/research/discovery/cli.ts resume --out <campaign-dir>
```

## 7. Machine requirements

One shard is one Node 26 process: about one core and a few hundred MB. The soak
above used two shards on an 8-core / 8 GB macOS host; a larger campaign should
size `screenShards`/`validationShards` to available cores minus one. A campaign
is a long-lived process that spawns shard runners. Unattended continuous research
therefore needs a persistent machine (desktop or server) with the checkout on
disk; a chat session cannot keep it alive after the turn ends. State is
checkpointed, so the same commands resume on any compatible machine.
