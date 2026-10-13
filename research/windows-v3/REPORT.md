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
DEV3_PLACEHOLDER

## 5. Final confirmation – final5-20000 (PLAN §7–§8)
FINAL5_PLACEHOLDER

## 6. Practical use (PLAN §9) and app integration
LATENCY_PLACEHOLDER

## 7. Verdict
VERDICT_PLACEHOLDER
