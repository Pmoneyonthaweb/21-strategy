# Maze worker 4 — predeclared state-dependent tail correction to B

**Status: plan frozen before any training-state outcome, ranking decision or game is generated.** Branch
`research/freebuff-maze-worker-4`, based on `research/maze-loop-automation` at
`d57c3bb6078efe1b3ee48f0d48e01f31934a042f`. Benchmarks: B = `maze-lin-v1c`, unchanged. PR #12 stays open and
unmerged. Nothing here deploys or touches the hosted app, Premium, or the engine defaults.

## 0. Score-accounting semantics (checked before designing)

`modelFuture(m, cols, deck, n, holds, busts, streak, banked, cr)` returns the model's **expected additional points
from the state onward and excludes the banked score**; for the linear `SCORE` profile `stateValue = banked + modelFuture`
and a terminal (bust or exhausted deck) is worth `banked` (`src/engine/valueModel.ts`). PR #12's residual is therefore
arithmetically consistent: `realized additional points − modelFuture(state)`.

It is **not** a pure leaf-calibration error, and this plan treats it as two mixed components:

* (i) the leaf model's own error, and
* (ii) the **search uplift** — PR #12's reference returns come from B's 800-node search policy, which is a stronger
  evaluator than the single leaf evaluation. An offset equal to that residual applied at every leaf would charge the
  search's look-ahead improvement twice.

Two further facts bound what any correction can do. B runs `PRODUCTION_SAFETY` (`safetyFilter` at the root,
`innerSafeMoves` inside the tree, `bustPenalty = 3000` charged at every leaf). A correction that is **constant in the
state** shifts every surviving leaf by the same amount, leaves the zero future of terminal/bust branches alone, and
therefore cannot re-rank admissible moves except where a busting branch is still in contention (already filtered at the
root). This plan measures that empirically rather than asserting it, and the candidate is state-dependent by
construction.

PR #12 plan/verifier hash discrepancies (recorded here, not repaired; the files are historical evidence):

| file | hash recorded in PR #12 `manifest.json` | actual in this branch | status |
|---|---|---|---|
| `maze/scripts/WORKER-3-PLAN.md` | `500e295b…61b1d1f483990021d417c2ee` (full: `500e295b4db58a5309c82cee6986be3ccf4b6f7b15b1d1f483990021d417c2ee`) | `2cfea2a4…e0c1f16903a8` (= the file committed at `c26022d`) | **mismatch** — the manifest hashed an uncommitted intermediate plan text; the committed plan is the one present |
| `maze/scripts/summarizeWorker3.cjs` | `b696806d…4540e04a80` (full: `b696806d60fbcc6773e0a140081ef458f7b43295cd26829ed0836d4540e04a80`) | `ec8bd1ab…2e74c05` (full: `ec8bd1abc483fcf10eca9996633fdd4314337a838be8b75436e796ea52e74c05`) | **mismatch** — analysis-only tool edited after the run |
| `maze/scripts/worker3AbsoluteTailDiagnostic.ts` | `a96fa2f2…ede5c02` | `a96fa2f2…ede5c02` | match |
| `src/strategies/generated/maze-lin-v1c.ts` | `9c3cfc93…61a50a` | `9c3cfc93…61a50a` | match (B is the same model) |
| `maze/src/labels.ts` | `32701c72…7617b9d` | `32701c72…7617b9d` | match |

Consequence: PR #12's saved raw returns and its regenerated summary are reproducible, but a fresh strict resume of its
runner is not, and its preregistration chain is partially unverifiable. **This study therefore does not reuse any PR #12
state, seed, salt or checkpoint**, states its own hashes up front, and keeps the run-locked inputs immutable.

## 1. Hypothesis

B's leaf tail value is not only offset; it is **mis-shaped across states**. If the PR #12 residual varies systematically
with state features that differ between sibling candidate moves, then a small correction on those features changes move
rankings — and unlike a constant, it cannot be inert under the safety filter. Test: does a two-term, state-dependent
correction fitted on new states (a) change held-out decisions, and (b) pass a strict paired screen against B?

## 2. Correction form (fixed now)

`Δ(s) = κ · [ β₁ · (p_forcedBust(s) − μ₁) + β₂ · (armedLanes(s) − μ₂) ]`, with features 83 (`p_forcedBust`) and 87
(`armedLanes`) of the 103 features `maze-lin-v1c` uses; `μ` are the training-state means (so `Δ` has ~zero mean on the
fit set — this is **not** a constant offset). `κ = 0.5` (predeclared shrinkage against the noisy residual).

Implementation is **data only**: the candidate is a new generated model file equal to `maze-lin-v1c` with
`κ·β_j` added to the weight of feature `j` in **all six phases** (12 changed numbers). No `src/engine/*` change, no
feature-set change (`featureCount` stays 103), and B itself is never edited. Two extra research arms exist only for the
ranking demonstration and are never used in the game runs: `B+c` (the same model with the mean residual `c` added to
feature 0 `bias` in every phase) and `B−Δ` as a sign sanity arm if needed.

Guards: if the fitted correction exceeds **300 points** absolute on any training state, `κ` is reduced by halving until
it does not (predeclared, deterministic). If the fitted slopes are not supported (see §6) no candidate is built.

## 3. New training states (disjoint from PR #12)

Source stream: new seed **`6600001`**, games **`[0, 160)`**. Replay each game's deterministic shuffled deck with the
**same 800-node B continuation policy** PR #12 used (`makeContPolicy(vm, cr, 800)`, private exact endgame ≤9 cards), so
the target has the same meaning. Snapshot the post-action state at fixed card indices **8, 20, 32** (nominally 43, 31
and 19 cards remaining). Every qualifying non-terminal snapshot is used, in source order, up to **480 states**; no state
is selected, replaced or dropped by its score, features, estimate or any future outcome.

Target per state: **K = 48** complete continuations under the same B policy. Futures are drawn only from the state's
visible remaining rank counts, `deriveSeed(6700001, stateIndex)`; a single `policy.reset()` per continuation. Save every
raw return, the state hash and the model estimate; checkpoint per state, resumable in 4 parts.

PR #12's 48 evaluation states (seed `6000001`, games `200007 + 10j`, indices 8/24/35) are **never** read, regenerated or
used for fitting or selection. Compute cap for this stage: **45 minutes** of measured rollout time across all parts.

## 4. Held-out ranking demonstration (predeclared, disjoint from §3)

New source stream seed **`6800001`**, games `[0, 120)`, card indices **6, 18, 30**, B policy replay → up to 360
decisions. For each decision, with the identical search configuration (`optimal`, i.e. `OPTIMAL_SIM_SEARCH`), record the
move chosen by **B**, by **B+c** and by the **candidate**, plus each root move's value under each model. Record for every
decision whether the chosen move changed and, when it did, the exact `(hold, target)` before/after, the card, the state
features and `Δ`.

Predeclared: the candidate must change **≥ 2 %** of held-out decisions, otherwise it is inert and the study stops there
with a null result and no game run. The `B+c` change rate is reported alongside as the constant-offset comparison.

## 5. Fresh, disjoint deck ranges (reserved now, never touched before their stage)

| purpose | seed | indices / count | file |
|---|---|---|---|
| development screen | **`9000001`** | `[9000001, 9000301)` · 300 decks | `maze/decks/worker4-dev-300.json` |
| confirmation | **`9100001`** | `[9100001, 9105001)` · 5,000 decks | `maze/decks/worker4-conf-5000.json` |

Both are above every range in `maze/config/seeds.json` (≤ `8500001`) and above PR #10's reserved `[8640001, 8645001)`.
The generator asserts zero deck-hash overlap against every existing `maze/decks/*.json` and against PR #10's reserved
range, and refuses to write on any collision. The confirmation file is generated once now, is not played, and its decks
are not inspected before the screen passes.

## 6. Predeclared stopping rules

1. **Fit support.** Bootstrap the two slopes over source games (10,000 resamples, seed `20261028`). If **neither** 90 %
   interval excludes zero, the fitted shape is noise: stop, report the null result, do not build a candidate and do not
   run the screen.
2. **Smallness.** After `κ` rescaling, the correction must stay within ±300 points on every training state (§2).
3. **Non-inertness.** The candidate must change ≥ 2 % of held-out decisions (§4).
4. **Screen.** If any dev gate in §7 fails, **stop and report the failure; the 5,000 confirmation decks are not spent.**
5. Confirmation is run once, frozen, with no tuning and no inspection of partial results.

## 7. Score and safety gates

**Development screen (300 fresh decks, B vs candidate, same decks, paired).** All must hold:

* paired mean score difference ≥ **+20** points and 95 % paired bootstrap lower bound **> 0** (10,000 resamples over deck
  indices, seed `20261029`);
* avoidable busts: candidate **≤** B;
* Perfect rate: candidate **≥** B − **1.0 pp**;
* 10th-percentile score: candidate **≥** B − **50**;
* games below 6,000: candidate **≤** B;
* zero failed games and zero depth-0 fallbacks in both engines;
* live app-path move latency: candidate p95 **≤ 60 ms**, max **≤ 200 ms**.

**Confirmation (5,000 decks, run only if the screen passes; frozen candidate; 250-deck resumable shards).**

* primary: paired mean difference, 95 % bootstrap lower bound **> 0**;
* safety: avoidable busts not higher, Perfect ≥ B − 1.0 pp, P10 ≥ B − 75, games < 6,000 not higher.

A passing confirmation is reported as evidence only. It does not authorize a deployment, a Premium change, or a claim
about individual paid games.

## 8. Deliverables

Committed plan (this file) before outcomes; fit runner + ledger + checkpoints; the candidate model file with its hash and
the exact 12 changed weights; the ranking-change table; both deck files with set hashes; dev (and, if reached,
confirmation) result JSON + CSV + per-deck replays; independent re-simulation of **every** game with
`maze/scripts/verifyReplays.ts`; a report with commands, hashes, seed ledger, compute time, both engines' mean score,
paired difference and 95 % interval, P10, games < 6,000, Perfect rate, avoidable busts, live latency; and an unmerged
`Maze worker` PR into `research/maze-loop-automation`.

Excluded: engine/model changes to B, existing deck sets, PR #10's reserved range, PR #12's evaluation states, training a
full new model, H12, deployment, Premium changes.
