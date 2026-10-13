# windows-v3 – REPORT (research round of 2026-10-12/13 on the Windows desktop)

Plan: `research/windows-v3/PLAN.md` (commit 9bf7650, written and committed before any new benchmark game). Commands:
`RUNBOOK.md`. Branch `research/windows-v3`, branched from `325eb4f`. Machine: AMD Ryzen 5 5600X (6 cores / 12 threads),
48 GB, Windows 11, Node v24.15.0. **Every score here is an untimed simulator benchmark under the repository's real
Triumph/Hold rules (r130489e2); none is evidence about timed or real-money play.** Identities A / B / C unchanged
(`maze/docs/IDENTITIES.md`); the app default stays A, B stays selectable, C stays experimental unless §6 says otherwise.

## 1. Prior findings reused (not repeated)
* **9,000-target objective:** phase 14 measured the target's cost in mean score at −1.3 [−13.3, +11.0] on 1,000 paired
  decks (and +2.2 pp more 9,000+ games). A 2,000-deck development test (± 40) could not sharpen that; the route was
  recorded as settled in PLAN §2 and no objective-only variant was built.
* **Root re-ranker / action-value correction:** phase 15's rollout-labelled re-ranker was null on held-out decks
  (+1.0 ± 1.3 per close decision); against precise labels B's deep search is significantly wrong in only 3.1 % of close
  decisions (V2-E5). No credible gap; not pursued.
* **Leaf refits on luck-corrected labels** (the maze project's v1/v2 rounds: B − A ≈ +55 confirmed twice, C − B ≈ +10…+25):
  the one mechanism with demonstrated, repeated gains. This round is its third policy-iteration step, from C.

## 2. Newly generated: dataset gen-v5 (committed, `maze/data/gen-v5`, config `maze/config/gen-v5.json`)
| item | value |
|---|---|
| Source policy / continuation policy π_c / tail model / control-variate model | **C** (`maze-lin-v2a`); π_c = 800-node search with a private solver memo reset per trajectory |
| Source games | `train` stream 6,000,001, games 300,000 … 302,099 (3 per unit); states from baseline play 15 %, π_c play 45 %, exploration bursts 40 % |
| Decisions sampled | close decisions only (deep-search top-2 within 100 points), ≤ 8 per game, rate 0.35 |
| Labels | `trunc-cv`: truncated continuations h = 6 + tail C, luck control variate f = one-ply C, **K = 32** shared futures per action (common random numbers; raw returns stored beside the corrected ones); `exact` at ≤ 9 cards (3,000,000-state budget); `search` (40,000-node deep search) stored as diagnostic only |
| Size | 700 units (0–699 of 800 planned), **13,237 decisions from 2,099 source games**; split by SOURCE GAME (validation = game % 10 == 7: 1,308 decisions) |
| Information boundary | futures drawn from the visible counts with the separate `rolloutSeed` stream (6,100,001); the dealt order of a source game is never used for a label; leakage check vs all 34,800 reserved decks: **0 overlaps** |
| Cost | 125.5 min at 4 workers (≈ 55 s per unit per worker) |

Label precision: with K = 32 the per-action label standard error is about 1/√2 of gen-v4's (45 points at K = 16), i.e.
≈ 32 points; the truncation bias (bootstrapping on C after 6 cards) is unchanged and is the documented
continuation-policy assumption of every `trunc-cv` label.

## 3. The three predeclared fits (PLAN §5) – offline validation (held-out source games)
| variant | identity | data | λ / β / α | model.json sha256 | app file sha256 | val paired one-ply gain (all / mid) | val regret base → new | choices differ from C |
|---|---|---|---|---|---|---|---|---|
| D-a | `maze-lin-v3a` | gen-v5 | 10 / 1 / 0.1 | 0dd9a05eb96f3acd… | b513fb03b2459707… | see report.json / +2.4 ± 2.1 | 23.5 → 22.9 | 20 / 384 (mid) |
| D-b | `maze-lin-v3b` | gen-v4 + gen-v5 | 10 / 1 / 0.1 | 4d7462c8c1e3d3bc… | 8e929056d1e7bb9d… | – / +1.6 ± 2.2 | 26.0 → 25.6 | 28 / 717 (mid) |
| D-c | `maze-lin-v3c` | gen-v5 | 30 / 1 / 0 | ce4ec92ea25850d1… | 76df4a4809ea44cd… | – / +2.3 ± 1.9 | 23.5 → 23.1 | 17 / 384 (mid) |

(Full tables: `maze/artifacts/models/maze-lin-v3*/report.json`.) As in rounds 1 and 2, the offline one-ply metric cannot
separate the fits – the instrument is noise-limited at this size – so selection rests on paired development play.

## 4. Development comparison – dev3-2000 (selection evidence only; PLAN §6)
Completed 2026-10-13: shards 0–1,500 on the Windows desktop (commit 1268b2a, 4 threads), shard 1,750 re-run whole on the
Apple M1 MacBook Air (8 GB, Node v26.9.0, commit 7cdb64e, 4 threads, ≈ 0.9 s per game wall-clock ≈ 3.5 s per game per
thread – the same rate as the Ryzen); 8 shards merged (`dev3/merged.json`, deck set a88449be…). Engine code of both
machines is identical (`git diff 1268b2a 7cdb64e -- src/engine src/config scripts` is empty). Files: `dev3/*-vs-C.md|json`,
`dev3/*-vs-B.md|json`, `dev3/C-vs-B.md|json` (guardrails.ts, paired bootstrap 10,000 resamples, fixed seeds).

| engine | mean | median | P10 | games < 6,000 | ≥ 9,000 | Perfect | busts / game (all forced) | avoidable | Holds / game | failed |
|---|---|---|---|---|---|---|---|---|---|---|
| B `optimal@m=maze-lin-v1c` | 8846.5 | 9050 | 7150 | 46 (2.30 %) | 53.85 % | 79.75 % | 0.275 | 0 | 1.73 | 0 |
| C `optimal@m=maze-lin-v2a` | 8845.8 | 9050 | 7150 | 49 (2.45 %) | 53.70 % | 80.10 % | 0.276 | 0 | 1.74 | 0 |
| D-a `optimal@m=maze-lin-v3a` | 8884.5 | 9050 | 7250 | 37 (1.85 %) | 54.50 % | 81.20 % | 0.247 | 0 | 1.71 | 0 |
| D-b `optimal@m=maze-lin-v3b` | 8887.1 | 9050 | 7200 | 37 (1.85 %) | 54.60 % | 80.85 % | 0.254 | 0 | 1.73 | 0 |
| D-c `optimal@m=maze-lin-v3c` | 8885.1 | 9050 | 7295 | 37 (1.85 %) | 54.35 % | 81.00 % | 0.249 | 0 | 1.72 | 0 |

Paired differences on the 2,000 dev3 decks (new − old, mean, 95 % paired bootstrap, SE):

| comparison | mean | 95 % | SE | higher / tied / lower | < 6,000 (pp) | Perfect (pp) | ≥ 9,000 (pp) |
|---|---|---|---|---|---|---|---|
| D-a − C | +38.6 | [+2.1, +75.0] | 18.6 | – | −0.60 | +1.10 | +0.80 |
| **D-b − C** | **+41.3** | [+8.8, +74.3] | 16.8 | 368 / 1333 / 299 | −0.60 [−1.10, −0.10] | +0.75 [−0.20, +1.75] | +0.90 [−0.45, +2.30] |
| D-c − C | +39.3 | [+6.7, +73.0] | 17.1 | – | −0.60 | +0.90 | +0.65 |
| D-a − B | +38.0 | [−10.2, +86.7] | 24.8 | – | −0.45 | +1.45 | +0.65 |
| D-b − B | +40.6 | [−6.5, +87.7] | 24.4 | 652 / 720 / 628 | −0.45 [−1.10, +0.20] | +1.10 [−0.35, +2.60] | +0.75 [−1.25, +2.80] |
| D-c − B | +38.6 | [−8.0, +86.3] | 24.5 | – | −0.45 | +1.25 | +0.50 |
| C − B | −0.7 | [−42.7, +41.2] | 21.5 | – | +0.15 | +0.35 | −0.15 |

Reading (development evidence only, never confirmation): the three fits are indistinguishable from each other
(≈ +40 vs C each, the differences between them are a few points at SE ≈ 17–25); C − B is 0 on these decks (the
confirmed round-2 estimate was +24 [−2, +50]; dev3 cannot tell +24 from 0). The per-deck SD of D − C is 751
(1,333 tied decks of 2,000), of D − B 1,090.

**Selection rule (PLAN §6, applied mechanically):** highest paired mean vs C among v3a / v3b / v3c = **v3b (+41.3)**.
Freeze conditions on dev3: mean vs C > 0 (+41.3 ✓); mean vs B > 0 (+40.6 ✓); P10 ≥ B's P10 − 100 (7,200 ≥ 7,050 ✓,
nearest-rank 7,200 ≥ 7,050 ✓); games < 6,000 ≤ B × 1.2 + 2 (37 ≤ 57.2 ✓); 0 avoidable busts ✓, 0 failed games ✓.
**All hold → the finalist is D = D-b.**

**FROZEN FINALIST D (2026-10-13, before any final5 game):**

| item | value |
|---|---|
| identity / benchmark name | **maze-lin-v3b** / `optimal@m=maze-lin-v3b` |
| model file | `maze/artifacts/models/maze-lin-v3b/model.json` sha256 **4d7462c8c1e3d3bc866215c113ed23626a3273e8bd56937c20418a3ae2905811** (weights 2619ef60c9e2f8bb97bc17e78f76a811cbda58aa9fa3ecb5c9f972ffc95a085e, `maze/artifacts/MANIFEST.json`) |
| app file | `src/strategies/generated/maze-lin-v3b.ts` sha256 **8e929056d1e7bb9d40d615193ebe031c6f57fb9d1645370bb5a1fb796aa72d18** |
| source commit of the export | 1268b2a (branch `research/windows-v3`); freeze commit = the commit containing this section |
| training | gen-v4 + gen-v5 (24,407 luck-corrected close decisions), prior C (`maze-lin-v2a`), λ 10 / β 1 / α 0.1, 103 features, same model class and inference as A / B / C |
| rules | `GAME_RULES` version **r130489e2** (streak ON_A_ROLL [0, 250, 500, 1000], beyond REPEAT_LAST) |
| search (simulator) | `OPTIMAL_SIM_SEARCH`: 8,000-node budget, 12-card exact endgame (40,000 states per decision, 2,000,000 pondered between cards) – identical for every engine of the round |
| objective | 9,000-target endgame objective with bonus 1,500 (unchanged, PLAN §2 "settled") |
| safety | `PRODUCTION_SAFETY = SAFE_EVERYWHERE` (no avoidable bust at the root, in the tree, in the exact endgame) |
| shared search code at this commit | `strategyEngineV2.ts` a77f2951…5aa9, `endgameSolver.ts` 800e94c9…0d88, `features.ts` fce27017…8200 (unchanged). The first two differ from the 2026-10-06 IDENTITIES hashes only by the Blitz undo-reliability commits c01351a / 325eb4f (opt-in strict-budget mode and stop telemetry for the Blitz recovery planner; the default path used by the simulator and the live recommender is logically unchanged). Every engine of this round – B, C, D – runs the same code; historical runs are never pooled. |

D is a research engine: it is in the strategy registry (`src/strategies/index.ts`) but in no app menu; A stays the
default, B stays selectable, C stays experimental. The dev3 numbers above are selection evidence only; nothing here is
used as confirmation.

## 5. Final confirmation – final5-20000 (PLAN §7–§8)
FINAL5_PLACEHOLDER

## 6. Practical use (PLAN §9) and app integration
LATENCY_PLACEHOLDER

## 7. Verdict
VERDICT_PLACEHOLDER
