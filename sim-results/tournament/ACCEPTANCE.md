# Engine tournament — "test a bunch of engines and strategies, give me the best one" (declared BEFORE the runs)

Date: 2026-09-26. Every engine is scored with the real rules (streak 0 / 250 / 500 / 1,000, perfect deck +1,000).
"Best" = highest EXPECTED final score (average), measured paired on identical decks. Tie-breakers when two engines
cannot be told apart: higher P10 (floor), then more Perfect decks, then lower live compute.

## Stage 1 — screening: every engine on the same 300 decks, VALIDATION 460,000–460,299

| family | engine strings |
|---|---|
| production (control) | `optimal` (optimal-6) |
| five-card chase (phase 10) | `optimal@p5=1100+p521=1500`, `optimal@p5=1600+p521=2500`, `optimal@p21=200`, `optimal@p21=-2000`, `optimal@p21=-100000+filter=0+inner=0` |
| use-every-card tilt (phase 11) | `optimal@pcard=60`, `optimal@pcard=150`, `optimal@pcard=400` |
| no safety rule | `p4open` (optimal-6 search without the never-bust-when-safe rule) |
| more search / exact endgame | `optimal@eg=13`, `optimal@nodes=16000`, `optimal@deep=1+persist=1` |
| other value models | `optimal@m=streak-long-v1`, `optimal@m=streak-full-v3` |
| play-style beliefs (new) | `optimal@s4=1500` (chain hunter: 4th clear believed +1,500), `optimal@perfect=2000` (guards the perfect deck), `optimal@perfect=500` (relaxed about busts) |
| lineage / other styles | `p4` (optimal-4 era, 10-card endgame), `p4safe`, `sf` (safety-first), `p3` (phase 3), `highroll`, `safe`, `classic-new` (V1 expectimax), `fast-new` (V1 heuristic) |

Engines are paired against the control's per-deck scores. The control is re-run once in the phase-11 batch and
must reproduce its phase-10 scores exactly (determinism check); runs are split over 4 threads everywhere.

## Stage 2 — final: the top 3 of stage 1 + the control on 1,000 fresh decks, VALIDATION 470,000–470,999

- Finalists = the three engines with the highest paired mean vs control in stage 1 (taken even if none is
  positive, so the final always decides). Chosen mechanically from the stage-1 leaderboard; written into this
  folder before the final starts.
- Winner = the finalist with the highest average on the final decks.
- It REPLACES production only if its paired difference vs the control on the final decks is > 0 with the lower
  bound of the Bonferroni-corrected interval (3 comparisons → 98.33 %, ±2.39 SE) above 0, AND avoidable busts,
  Perfect rate and P10 do not get materially worse (as in phase 9: perfect −1 pp, P10 −150 at most). Otherwise the
  honest answer is that production is (tied for) the best.
- Engines that need more compute than the live app has (eg=13, nodes=16000, deep search) are flagged
  "simulation-only" unless their live latency is checked with scripts/liveLatency.ts.

Stage-1 winners are optimistic by construction (the best of ~25 noisy estimates); only stage 2 decides.
