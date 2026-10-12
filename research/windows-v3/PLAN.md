# windows-v3 – PLAN (PREDECLARED, written 2026-10-12 before any new benchmark game)

Goal of this round: identify and validate the strongest practical Triumph/Hold engine in ONE focused research round on
the Windows desktop. Repository `Pmoneyonthaweb/21-strategy`; research branch `research/windows-v3` (worktree
`C:\Users\rania\Desktop\game-research-v3`), branched from `325eb4f` on `claude/affectionate-lovelace-nph8by`.
Machine: AMD Ryzen 5 5600X (6 cores / 12 threads), 48 GB, Windows 11 (10.0.26200), Node v24.15.0, tsx 4.23.13.
Every score in this round is an **untimed simulator benchmark** under the repository's real Triumph/Hold rules
(`GAME_RULES`, rules version `r130489e2`); it is not evidence about timed or real-money play.

## 0. Frozen identities (unchanged – `maze/docs/IDENTITIES.md`)
| | identity | benchmark name | leaf model (sha256 of the app file) |
|---|---|---|---|
| A | Optimal-8 (app DEFAULT) | `optimal` | `streak-full-v2.ts` 59ddfa02…ca1d |
| B | maze-lin-v1c (confirmed, selectable) | `optimal@m=maze-lin-v1c` | `maze-lin-v1c.ts` 9c3cfc93…a50a |
| C | maze-lin-v2a (experimental, not promoted) | `optimal@m=maze-lin-v2a` | `maze-lin-v2a.ts` 2432ca10…6daa |

All use the same search code and settings (`OPTIMAL_SIM_SEARCH`: 8,000 nodes, 12-card exact endgame with 40,000
states per decision and 2,000,000 pondered between cards, 9,000-target endgame objective with bonus 1,500), the same
`PRODUCTION_SAFETY` (no avoidable bust at the root, inside the tree and in the exact endgame) and the same information
(the current state, the card in hand and the unseen-card COUNTS; never the shuffled order).

## 1. What "better" means (fixed now)
**Primary:** higher expected final score (paired mean difference on identical decks) under the real rules, with the
no-avoidable-bust restriction kept throughout search and solving.
**Secondary metrics, always reported:** median; 10th percentile; % of games below 6,000; % reaching 9,000; Perfect-run
rate; forced and avoidable busts per game; Holds (STAY) used per game; simulator decision time; app-path latency,
cold load and memory. Blitz is untouched in this round.

## 2. Prior findings reused (not repeated)
| route named in the brief | prior evidence | decision |
|---|---|---|
| Objective alignment – does the 9,000-target endgame sacrifice mean score? | Phase 14 (`sim-results/safe-streak-phase14/REPORT.md`): `tbonus=1500` vs the safety control (same model), 1,000 paired decks: mean **−1.3 [−13.3, +11.0]**, 9,000+ **+2.2 pp [+1.1, +3.4]**; 400-deck screen mean −1.5. The target costs at most ≈ 13 points of mean (95 %) and buys +2.2 pp of 9,000+ games. | **Settled.** A 2,000-deck development test resolves only ± 40 points – worse than the existing ± 12 – so re-testing cannot add evidence. Not pursued; no objective-only candidate. (Any later change here would trade 9,000+ games for ≤ 13 mean points – an owner decision, not a research question.) |
| Action-value correction / re-ranker on precise action differences | Phase 15 (`sim-results/opponent/REPORT.md`, line 1): a 40-feature rollout-labelled root re-ranker was **null** on held-out decks (+1.0 ± 1.3 per close decision). V2-E5 (`maze/docs/EXPERIMENTS.md`): against precise luck-corrected labels, B's deep search is significantly wrong in only **3.1 %** of close decisions (mean label regret ≈ 15 points including selection noise). | **No credible gap.** The ceiling for a root correction is of the order of 5–10 points per close decision at ≈ 1/3 of decisions; a linear corrector cannot be told from noise at the development sample sizes available here. Not pursued. |
| More precise leaf training (luck control variate, targeted labels) | V2-E4/E5/E8–E11: the control variate cuts label variance ÷ 2.2 (full) / ÷ 7.6 (truncated) without bias; round 2 (C = refit of B on gen-v4, 11,170 close decisions from B's play, K 16, SE 45) gave C − B ≈ +10…+25 (final4-5000: +24.0 [−1.8, +50.2]). More search (+20 ± 24 for 4× nodes), extra features (−7 vs B) and model capacity (residual MLP ≈ 0) found nothing. | **The one route with a demonstrated, repeatable mechanism.** Pursued as a third policy-iteration round from C with lower-noise labels (K 32). |

## 3. Hypotheses
* **H1 (main):** a third refit **D**, trained on close decisions reached by C's own play, labelled with C as the
  continuation policy / tail model / control-variate model and **K = 32** shared futures (label SE ≈ 32 vs 45 in gen-v4),
  with C as the prior, is better than C by a small margin (+5 … +20 points per game) and better than B by
  +20 … +45. Mechanism: each policy-iteration round so far moved play by +10…+60; the remaining error is small, so
  the gain is expected to be small.
* **Expected final verdicts, stated in advance:** D − B (primary) likely passes the mean criterion (20,000 decks resolve
  ≈ ± 13 points); **D − C is most likely INCONCLUSIVE** (an effect of +5…+20 needs 50,000–200,000 decks). If no D variant
  earns the finalist role on development evidence, C is the finalist and the round answers "C vs B" with 4× the
  earlier sample.
* **Null hypothesis to respect:** D − C = 0. Nothing in this round may be adjusted after a final result is seen.

## 4. Data partitions (reserved BEFORE any development; manifest `maze/config/seeds.json`, files hashed)
| set | seed | decks | file / set SHA-256 | use |
|---|---|---|---|---|
| final5 | 8,400,001 | 20,000 | `maze/decks/final5-20000.json` · **42b83f1f187f7cf3b6fde3fe640c9377674b88ef9567a6e6ca0f4a071da6bd6c** | FINAL confirmation only, once, fixed size. Nothing is played on it before the finalist is frozen; its results are not read until all 80 shards exist. |
| dev3 | 8,500,001 | 2,000 | `maze/decks/dev3-2000.json` · **a88449bea678bee8f697f7837599bcd06b46b00efdbd89e069c8e683a71d862d** | development comparisons (selection evidence only) |
| gen-v5 source games | `train` stream 6,000,001, games 300,000 + | ≤ 2,400 games (800 units × 3) | `maze/data/gen-v5` (config `maze/config/gen-v5.json`, hash 2b7b71a807d9437b) | training; split by SOURCE GAME (validation = game % 10 == 7, never by row) |
| rollout futures | `rolloutSeed` stream 6,100,001 | – | drawn from the visible COUNTS only; independent of any deck order | labels |
* Leakage check (`maze/scripts/checkLeakage.ts`, now including final5 and dev3): existing gen-v2/v3/v4 – 19,881 samples
  from 3,164 source games vs 34,800 reserved decks: **0 overlaps**. It is re-run on gen-v5 before any fit.
* All earlier sets (dev, dev2, final, final2, final3, final4) are CONSUMED: usable for diagnosis and regression
  checks only, never as confirmation evidence. The 48-deck simulator timing probe of this plan ran on dev-400.
* Seeds 8,400,001 and 8,500,001 were unused before this round (highest earlier: 8,300,001 final4).

## 5. Candidates (at most three variants, fixed now)
Dataset **gen-v5** (`maze/config/gen-v5.json`): source policy / π_c / tail / control-variate model = **C**
(`maze-lin-v2a`); sources baseline 15 % / cont 45 % / explore 40 % (as gen-v4, so early- and middle-game states stay
represented); close decisions only (deep-search top-2 within 100 points); labels `trunc-cv` h = 6, **K = 32**, plus
exact labels at ≤ 9 cards; `search` labels stored as diagnostics; raw and luck-corrected returns both stored (audit).
Planned 800 units in the config; **this round generates units 0–699** (≈ 13,000 decisions; 2 pilot units already exist).
Label kinds are kept apart (exact / trunc-cv / search); the continuation policy is an 800-node search with C and a
private, reset solver memo (the E3 fix).

| variant | identity (new, explicit) | data | prior | λ / β / α | features |
|---|---|---|---|---|---|
| D-a | `maze-lin-v3a` → `optimal@m=maze-lin-v3a` | gen-v5 | C | 10 / 1 / 0.1 | 103 |
| D-b | `maze-lin-v3b` → `optimal@m=maze-lin-v3b` | gen-v4 + gen-v5 | C | 10 / 1 / 0.1 | 103 |
| D-c | `maze-lin-v3c` → `optimal@m=maze-lin-v3c` | gen-v5 | C | 30 / 1 / 0 | 103 |

(D-a is the recipe that won round 2; D-b adds the round-2 data; D-c is the most conservative fit, the recipe that won
round 1.) Same search, settings, safety and information as A/B/C – only the leaf weights differ. Source commit, model
hashes, rules version, objective and search configuration of the frozen finalist are recorded in REPORT.md and
`maze/docs/IDENTITIES.md` at freeze time.

**Development compute cap:** generation ≤ 3 h at 4 workers; fits minutes; development benchmark ≤ 2.5 h at 4 threads;
≈ 6 h in total. Measured on this machine: generator ≈ 55 s per unit per worker (2-unit pilot); simulator
≈ 3.4 s per game per thread at 4 threads (48 paired games, `research/windows-v3/probe/`).

## 6. Development comparison and selection rule (fixed now)
* `confirmShards.ts --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a,optimal@m=maze-lin-v3a,optimal@m=maze-lin-v3b,optimal@m=maze-lin-v3c"
  --decks maze/decks/dev3-2000.json --games 2000 --shard 250 --threads 4 --out research/windows-v3/dev3` – all five
  engines on the same decks in the same invocation per shard (paired), resumable.
* Dev resolution: per-deck SD of a paired difference ≈ 950 → SE ≈ 21, 95 % ≈ ± 42 points. **Selection evidence only.**
* **Selection rule:** among D-a / D-b / D-c, the variant with the highest paired mean vs **C** on dev3 is the candidate.
  It is frozen as **the finalist D only if ALL hold on dev3:** mean vs C > 0; mean vs B > 0; P10 ≥ B's P10 − 100;
  games < 6,000 ≤ B's count × 1.2 + 2; 0 avoidable busts and 0 failed games. **Otherwise the finalist is C** (no new
  model is manufactured).
* Freeze = commit of the exported model file, its hashes in `maze/artifacts/MANIFEST.json` and the identity line in
  REPORT.md, BEFORE the first final5 shard starts.

## 7. Final confirmation (fixed now)
* Decks: final5-20000 (hash above). Shards of 250 decks, **4 threads**, `OPTIMAL_SIM_SEARCH` budgets (equal budgets
  for every engine; any candidate needing different resources is reported separately, never as an equal-budget gain).
* Engines in ONE invocation per shard (every deck paired across all engines):
  - finalist = D: `optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a,optimal@m=<D>` (B, C, D) – ≈ 60,000 games ≈ 14 h.
  - finalist = C: `optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a` (B, C) – ≈ 40,000 games ≈ 9.5 h.
* Cache policy (documented determinism): each shard is a fresh process; inside a shard each of the 4 worker threads
  plays a fixed contiguous block of decks (`pairedBenchmark.ts` partition), the transposition table is cleared per
  decision, the exact-endgame memo persists within a worker's block. Results depend on this layout, so the layout is
  fixed for the whole run; shards are resumable (a killed shard is re-run whole, finished shards are never re-run).
* Resumption integrity: the merge refuses shard gaps, engine or deck-set mismatches; `verifyReplays.ts` (the app's UI
  rules engine, a separate implementation) checks that every deck index appears exactly once per engine, every move is
  legal, every score reproduces, and counts avoidable busts independently; `stats_independent.py` recomputes the
  statistics from the re-simulation CSV.
* **No early stop, no adjustment of the finalist, no extension of the sample.** final5 results are not read (no
  `compare.ts`, no inspection of shard files) until all 80 shards exist.
* Testing sequence when D is the finalist: (1) **D vs B** (primary); (2) **D vs C** only after (1) passes every
  criterion. A claim "D is stronger than both" needs both to pass; otherwise the report names exactly which
  comparisons stay uncertain. When C is the finalist: C vs B (primary) only. A and historical runs are never pooled.

## 8. Acceptance criteria (fixed now; judged on final5; the finalist qualifies as an improvement over B only if ALL hold)
1. Paired mean-score difference vs B: 95 % paired bootstrap interval (10,000 resamples, fixed seed) **entirely above 0**.
2. **0 invalid moves, 0 crashes / failed games, 0 avoidable busts** (counted by the independent UI-engine re-simulation).
3. 10th-percentile score ≥ B's 10th percentile − 100.
4. Upper 95 % interval of the finalist's INCREASE in the share of games below 6,000 ≤ **+0.5 percentage points**
   (paired bootstrap of the per-deck indicator difference).
5. Lower 95 % interval of the Perfect-rate difference (finalist − B) ≥ **−1 percentage point**.
The same five criteria apply to D vs C in step (2). None is relaxed after results are seen.

## 9. Practical-use verification (fixed now; after the final run, idle machine, the finalist and B)
`maze/scripts/appPath.ts` (the app's own recommender: `OPTIMAL_LIVE_SEARCH`, 28 ms budget / 49 ms tactical, no
background pre-search) on identical representative positions (dev-400 games, consumed set), **3 alternating rounds ×
20 games per model, fresh process per round**; medians across rounds. **Predeclared Windows limits:** p95 ≤ 78 ms,
max ≤ 150 ms, 0 engine errors, 0 invalid recommendations, 0 avoidable busts. Cold first recommendation, RSS and the
effect of background pondering (ponder hits via the app's worker path) are reported separately; simulator throughput is
not interactive latency. The repaired Blitz path is re-checked (`blitzUndoReliability.test.ts`, full suite, build)
because the candidate touches shared model files only through the registry.

## 10. Outcomes (fixed now)
* All criteria pass for D (vs B, and vs C): D becomes an explicit local **opt-in** option in the app (new menu entry;
  A stays default, B stays selectable, identities intact). D vs B passes but D vs C does not: D is reported as better
  than B and not shown different from C; app unchanged (C and D remain opt-in research engines only if the owner
  decides). C finalist and C vs B passes: C may become selectable (its predeclared test passed). Anything fails or is
  inconclusive: the current app configuration stays and the finding is reported. No winner is forced.
* Durable outputs: `research/windows-v3/` (this plan, dev3 and final5 shards, merged results, comparisons, verification
  CSVs, latency JSON, REPORT.md), `maze/data/gen-v5` (committed), `maze/artifacts/models/maze-lin-v3*`,
  `src/strategies/generated/maze-lin-v3*.ts`. Pushed to `research/windows-v3` without force. No further round is
  started automatically.
