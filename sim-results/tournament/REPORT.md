# Engine tournament — 26 engines and strategies, one winner (2026-09-26)

Request: *"test a bunch of engines and strategies and give me the best one out of all"*. Plan, engines and decision
rule were committed before any result existed (`ACCEPTANCE.md`); the finalists were written down before the final
(`FINALISTS.md`). Every game is scored with the real rules. "Best" = highest expected (average) final score.
The conclusion below was attacked by four independent reviewers before it was written (statistics recomputed from
the raw scores, the low-tail claim tested for replication, a process audit, and a switch-feasibility check); their
corrections are folded in.

## The answer

**The highest-scoring engine is `p4open`: the production engine with its "never bust when a safe move exists"
rule switched off** — same value model, same search, same 12-card exact endgame, same speed.

| 1,000 fresh decks (VALIDATION 470,000–470,999) | production (`optimal`) | **`p4open`** |
|---|---:|---:|
| Average | 8,765 | **8,814** |
| Paired gain (95 % CI) | — | **+48.9** (+7.9 … +89.9) |
| Decks won : lost : tied | — | 198 : 150 : 652 (sign test p = 0.012) |
| Median / P10 | 8,950 / 7,200 | 8,900 / 7,250 |
| Worst 5 % of games (mean) | 5,231 | **5,872** |
| Games under 6,000 | 26 | **11** |
| Perfect (no-bust) decks | **78.1 %** | 75.0 % |
| Busts / game (avoidable) | **0.29 (0.00)** | 0.40 (0.19) |
| ≥ 9,000 / ≥ 10,000 | 49.9 % / 15.5 % | 49.6 % / 15.9 % |

**But it does not automatically replace production**, under the rule declared in advance:

- the gain misses the multiple-comparison bar by a hair (Bonferroni lower bound −1.1; the test had only ~30–50 %
  power for a gain this size, so "not significant" is weak evidence against it);
- it fails, by construction, the two safety limits carried over from phase 9: avoidable busts 0.19 per game
  (limit 0.01) and Perfect −3.1 pp (limit −1 pp; the drop is real, 95 % CI −4.7 … −1.5 pp).

So the tournament's honest verdict is a **choice for you**, not a mechanical promotion:

- **`p4open`** — about **+40 to +50 points per game** (pooled with the independent phase-8 test: +37.5, 95 % CI
  +7.8 … +67.2) and **fewer bad games** (about 1.4 pp fewer games under 6,000; worst 5 % of games ≈ +500 higher,
  95 % CI +260 … +740, pooled over 2,300 decks). It busts on purpose — almost always late (median card 42) after
  both STAYs are spent, using a bust as a "third STAY" to empty a clogged lane — and so loses the 1,000-point
  Perfect bonus about 3 games in 100 more often.
- **production (`optimal`)** — never busts when a safe move exists (your phase-8 requirement), 3 pp more Perfect
  decks, but it sometimes walks into a board lock (lanes at 18–20, no STAYs left, tens still to come) that costs
  several forced busts later.

Neither loses games to "all three lives gone" less often (12 vs 11 in the final); the difference is in the
5,000–7,000 band. The deliberate busts are only part of the story: about a third of the average gain comes from
games where `p4open` busts on purpose, the rest from different STAY and lane choices once the rule no longer
shapes its search. Almost all of `p4open`'s average gain comes from those low-scoring decks (≈ +42 of +49), so the
higher average and the better low tail are one effect, not two.

## Stage 1 — 26 engines on the same 300 decks (VALIDATION 460,000–460,299)

Full table: `stage1-leaderboard.md`. Production reproduced **deck-for-deck identically** in two separate runs on two
code versions (determinism check).

| # | engine | average | vs production (95 % CI) |
|---:|---|---:|---:|
| 1 | `p4open` — production without the no-bust rule | 8,850 | +107 (+23 … +192) |
| 2 | `p4` — same, 10-card endgame (optimal-4, shipped until 2026-09-25) | 8,822 | +80 (−9 … +169) |
| 3 | `p4safe` — p4 with the root no-bust rule | 8,790 | +48 (−39 … +135) |
| 4 | `optimal@nodes=16000` — twice the search | 8,790 | +48 (−41 … +136) |
| 5 | `optimal@m=streak-full-v3` — value model retrained on corrected rules | 8,772 | +30 (−46 … +105) |
| 6 | `optimal@m=streak-long-v1` — other value model | 8,761 | +19 (−78 … +115) |
| 7 | `optimal@perfect=2000` — guards the Perfect bonus harder | 8,757 | +15 (−5 … +35) |
| 8 | `optimal@s4=1500` — chain hunter | 8,747 | +5 (−29 … +39) |
| 9 | `optimal@eg=13` — exact endgame from 13 cards (3 × compute) | 8,746 | +4 (−14 … +22) |
| 10 | **`optimal` — production** | **8,742** | — |
| 11 | `optimal@perfect=500` — relaxed about busts | 8,732 | −10 (−25 … +5) |
| 12 | `optimal@deep=1+persist=1` — deeper search schedule | 8,728 | −14 (−35 … +7) |
| 13 | `optimal@pcard=60` — "use every card", mild | 8,725 | −18 (−141 … +106) |
| 14 | `highroll` | 8,700 | −42 |
| 15 | `p3` — phase-3 engine | 8,629 | −114 |
| 16 | `safe` | 8,611 | −132 |
| 17 | `optimal@pcard=150` | 8,601 | −141 |
| 18 | `optimal@p21=200` — short 21s at half value | 8,583 | −160 |
| 19 | `sf` — safety-first | 8,571 | −172 |
| 20 | `optimal@p5=1100+p521=1500` — five-card chase, mild | 8,496 | −247 |
| 21 | `classic-new` — V1 expectimax | 8,461 | −282 |
| 22 | `optimal@pcard=400` | 8,277 | −466 |
| 23 | `optimal@p5=1600+p521=2500` — five-card chase, strong | 8,003 | −740 |
| 24 | `fast-new` — V1 heuristic | 7,889 | −854 |
| 25 | `optimal@p21=-2000` — five-card only unless forced | 2,108 | −6,634 |
| 26 | `optimal@p21=-100000…` — five-card only, literally | 1,942 | −6,800 |

## Stage 2 — the final (1,000 decks never used before, VALIDATION 470,000–470,999)

| | average | vs production (95 % CI) | won : lost | Perfect | avoidable busts |
|---|---:|---:|---:|---:|---:|
| `p4open` | **8,814** | **+48.9** (+7.9 … +89.9) | 198 : 150 | 75.0 % | 0.19 |
| `p4` | 8,789 | +23.8 (−18.7 … +66.2) | 208 : 199 | 75.1 % | 0.18 |
| `optimal` (production) | 8,765 | — | — | **78.1 %** | **0.00** |
| `p4safe` | 8,734 | −30.7 (−70.3 … +8.9) | 152 : 200 | 76.7 % | 0.00 |

- The stage-1 leaders shrank as expected (winner's curse): `p4open` +107 → +49. Within the family the differences
  replicated: the 12-card endgame is worth ≈ +25 (`p4open` vs `p4`, SE 7), the old root-only rule costs ≈ 50
  (`p4` vs `p4safe`, replicated on 2,000 older decks).
- `p4open` clearly beats both other finalists (+25 over `p4`, +80 over `p4safe`).

## What the reviewers corrected or added

- The low-tail advantage is real and replicates in direction on 2,300 independent decks, but the final alone
  overstates it (+641 there; ≈ +500 pooled). The worst-1 % gain did **not** replicate. Worst-5 % was not a
  pre-declared metric; P10 was, and it did not get worse.
- The final effectively tested one idea (the no-bust rule at three strengths). Combinations — `p4open` with twice
  the search, the v3 value model or the Perfect guard, whose stage-1 estimates were positive — were never tested;
  "best" means best among the 26 tested.
- Switching is small and does not change the speed you feel (two constants in `src/engine/strategyEngineV2.ts`,
  lines 308 and 328–332; p50 ≈ 0.2 ms, p99 ≈ 30 ms either way), but three things must go with it: two tests that
  pin the current configuration, the engine's id / description / expected-score numbers in
  `src/config/optimalEngine.ts`, and an existing message bug — with no STAYs left the app explains every bust as
  "No safe column and no Holds left", which would be false for nearly every bust `p4open` chooses on purpose.

## Reproduce

```
npx tsx scripts/pairedBenchmark.ts --engines optimal,p4open,p4,p4safe --set validation --start 470000 --games 1000 --threads 4 --out final.json
npx tsx scripts/leaderboard.ts --ref optimal --files sim-results/fivecard-phase10/screen-300.json,sim-results/tournament/stage1-T1.json,sim-results/tournament/stage1-T2.json
```

## Provenance

Stage-1 batches: the phase-10 run was launched at 84999db (its JSON records 9a17552, the HEAD when the file was
written; no engine code changed between the two), T1 ran at 5f43ba1, T2 at 2b7d53b and the final at da4b85f, each
from a frozen copy of the code. 2b7d53b was a local benchmark commit (not pushed): the
phase-11 knobs before their review fixes plus the style knobs. Every T2 engine name builds a field-for-field
identical engine in the pushed commit 4e89cc0, and production's 300 per-deck scores are identical between the
phase-10 and T2 runs; the reviewers re-ran decks at HEAD and reproduced the stored scores exactly.
