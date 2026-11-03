# Phase 14 — safe streak planning and more 9,000+ games (2026-09-28)

Brief: *raise the share of games reaching 9,000 while completing the deck and protecting the Perfect bonus; no
deliberate bust when a legal non-busting action exists; one user-facing strategy; implement, test and measure with
predeclared gates.* Declaration before any run: `ACCEPTANCE.md`. Finalist selection: `FINALIST.md`.

## Result in one table (1,000 untouched paired decks, VALIDATION 490,000–490,999)

| | frozen baseline `optimal7` | safety control `safectl` | **finalist → production `optimal-8`** |
|---|---:|---:|---:|
| mean score | 8,847 | 8,836 | **8,835** |
| median / P10 / P90 | 8,900 / 7,200 / 10,350 | 8,950 / 7,000 / 10,500 | 9,000 / 7,000 / 10,500 |
| **≥ 9,000** [Wilson 95 %] | 48.9 % [45.8, 52.0] | 49.8 % [46.7, 52.9] | **52.0 % [48.9, 55.1]** |
| ≥ 9,500 / ≥ 10,000 | 32.1 % / 18.3 % | 32.7 % / 19.1 % | 32.6 % / 18.7 % |
| Perfect (completed, zero busts) | 73.6 % [70.8, 76.2] | 78.2 % [75.5, 80.6] | **78.1 % [75.4, 80.6]** |
| busts per game / games with a bust | 0.42 / 26.4 % | 0.29 / 21.8 % | 0.29 / 21.9 % |
| **avoidable immediate busts** (1,000 games) | **221** | **0** | **0** |
| locally forced busts | 203 | 292 | 293 |
| games under 6,000 / worst | 8 / 2,000 | 17 / 2,000 | 17 / 2,000 |

Paired, finalist − control: mean **−1.3** [−13.3, +11.0], 9,000+ **+2.2 pp [+1.1, +3.4]**, Perfect −0.1 pp [−0.5, +0.2],
P10 +0 [−100, +50], 46 wins / 900 ties / 54 losses. Finalist − frozen baseline: mean −12.3 [−55.9, +31.2], 9,000+
+3.1 pp [+1.1, +5.1], Perfect +4.5 pp [+2.9, +6.2], 223 / 534 / 243.

**Promotion gates (vs the control):** 0 avoidable busts — pass; 9,000+ lower bound > 0 (+1.1 pp) — pass; mean lower
bound > −50 (−13.3) — pass; Perfect lower bound > −2 pp (−0.5) — pass; P10 within 100 (equal) — pass; live latency —
pass (below). **All six passed, so the finalist is production (`optimal-8`).**

**The aspirational 80 % was not reached.** The observed 9,000+ rate is 52.0 %; the upper end of its 95 % interval is
55.1 %. The gain over the control is real but small (+2.2 pp, about 22 more 9,000+ games per 1,000).

## What was built

1. **One safety policy everywhere.** Before, the root filter and the tree filter existed (optimal-6), but the exact
   endgame solver (last 12 cards) still valued lines through deliberate busts it would then refuse to play. It now has
   a SAFE-ONLY mode: a busting move is considered only when every legal move busts; a STAY is always followed by a
   play on the emptied lane, which never busts, so with a STAY left no bust is ever forced. `SAFE_EVERYWHERE` is the
   single production switch (`PRODUCTION_SAFETY`) used by the live search, the background pre-search and the
   simulation configuration. Every answer leaving the recommender (primary engine and fallback) passes
   `enforceNoAvoidableBust`, which records `bustClass: 'locally_forced_bust'` when every action busts, or
   `'safety_override'` if a busting answer ever had to be replaced (never observed); the replay recorder stores it.
   Pre-searched worker answers are keyed on model + rules + full search configuration + full state and are only used
   when their move list equals the current (filtered) one, so a stale or foreign answer cannot introduce a bust
   (tested with a forged pre-search).
2. **Exact, choice-aware streak evaluator** (`src/engine/streakPlanner.ts`): for every next rank weighted by unseen
   count, every lane that clears it, recursing with that rank removed and that lane emptied; at most four clears (each
   clear empties a lane and no one-card clear exists); equivalent lanes evaluated once and mapped back to physical
   lanes. Plus union coverage ("the next card clears somewhere", each rank counted once), locked cards and ten-landing
   capacity.
3. **Target-aware exact endgame**: `E[final] + bonus × P(final ≥ 9,000)` with the distance to 9,000 (50-point steps)
   in the state and memo key; after 9,000 is banked it is plain expected score, so it never plays weaker once the target
   is secured, and it cannot bust on purpose (safe-only). Production uses bonus 1,500; the value is a planning weight,
   never shown as points (the debug panel and the move terms label it).
4. **Measurement tooling**: `pairedBenchmark --replays` writes every game (dealt order + move per card);
   `scripts/verifyReplays.ts` re-plays every game through the app's own game engine (not the simulator that produced it),
   checks the deck against its seed, the legality of every move and the score, and classifies every bust
   independently; `scripts/phase14Report.ts` computes the full table with Wilson and paired-bootstrap intervals.

## Which ideas helped (400-deck screen, VALIDATION 480,000–480,399, each = control + one change)

| idea | engine | 9,000+ vs control (paired) | mean vs control | verdict |
|---|---|---:|---:|---|
| 9,000-target objective | `tbonus=1500` | **+2.5 pp [+1.0, +4.2]** | −1.5 | **helped** – confirmed on the 1,000-deck test (+2.2 pp) |
| (weights 500 / 4,000) | `tbonus=500/4000` | +1.0 / +2.2 pp | −3 / −6 | smaller / no better |
| exact streak value as leaf shaping | `streakw=0.25` | +2.0 [−2.8, +6.8] | +30 [−90, +148] | inconclusive; changes many decisions (143/136/121), high variance |
| union coverage (11/ten prep, congestion) as leaf shaping | `cover=150` | +0.0 [−3.7, +3.7] | +46 [−47, +138] | no measurable 9,000+ effect |
| choice-aware chain readiness in the model features | `chain=1` | +2.2 [+0.3, +4.3] | +14 | ablation only: changes feature semantics without refitting the model (phase 9 measured −9 points on 1,000 decks) |
| discourage five-card hands (policy belief only) | `p5=700+p521=900` | +2.2 [−1.0, +5.5] | +47 [−19, +116] | not supported; 10,000+ rate −1.8 pp |

The two shaping ideas sit on top of a learned value that already predicts streak points, so they partly double-count;
none was separated from noise at 400 decks, and the brief rules out an expensive retraining campaign without a concrete
measured weakness. They stay in the harness (`@streakw=`, `@cover=`) as research knobs, off in production.

## The cost of the safety requirement (reported openly)

Control vs frozen optimal-7 on the same 1,000 decks: mean −11 [−54, +32] (not distinguishable from zero), 9,000+
+0.9 pp [−1.1, +2.8], Perfect +4.6 pp [+2.9, +6.3], 221 → 0 avoidable busts — but **games under 6,000: 8 → 17** and
P10 7,200 → 7,000. The deliberate bust works as a "third STAY" on the worst decks; without it a clogged board takes
more locally forced busts later. The finalist keeps that low-tail cost (17 games under 6,000). The unrestricted
baseline is not eligible under the requirement, whatever its tail.

## Low-score and swing cases (both directions; `final-1000.json` + `replays/`)

- **Worst 10 finalist games** (2,000–5,650): all end with every bust locally forced (3 busts in 7 of them, out of
  lives with 38–49 cards played, both STAYs spent). On 3 of them the control scored the same and optimal-7 too; on the
  others optimal-7 scored 1,100–3,800 more by busting on purpose earlier (e.g. deck 490711: 3,300 vs 7,100) — the
  price above. None is a rule mismatch, stale recommendation, input error, timeout or intentional-bust bug (0 failures,
  0 fallbacks, 0 avoidable busts, 0 replay mismatches).
- **Finalist vs control, 100 differing decks**: crossed 9,000 upward on 28, downward on 6. Largest gain deck 490315
  (7,200 → 9,050: the control took a forced bust at card 46, the target line did not). Largest loss deck 490486
  (8,550 → 6,900): chasing 9,000 from ~8,550 the finalist chose a safe placement that led to a locally forced bust at
  card 44 — an earlier board-planning choice under the target objective, not a deliberate bust. Other losses are
  high-scoring decks where it secured 9,000 and gave up streak upside (490331: 10,350 → 9,050).

## Integrity and correctness checks

- **Replays**: 3,000 games (3 engines × 1,000) re-played through the app's game engine: 0 score mismatches, 0 deck
  mismatches, 0 illegal moves; independent bust classification agrees with the simulator (221 avoidable for optimal-7,
  0 for the control and the finalist) — `replays-verification.json`.
- **Tests** (`src/tests/phase14Safety.test.ts`, 17 tests; full suite 519 passed + 1 expected fail): safe-only,
  target-aware and combined endgame solvers equal an independent brute force on random positions; the restricted
  solver is never worth more than the unrestricted one and differs where a deliberate bust would pay; the
  [5,6] / [2,2,3,4] case for EVERY following rank with the canonical transition (non-ten: 2,700 vs 1,500; ten: 2,900
  each), and the planner keeps the flexible finisher while "highest payout now" would not; 12 tens can be absorbed
  without a bust, 13 cannot (exhaustive over every move sequence), and the production engine's first bust on that deck
  is the 13th ten with every action busting; union coverage counts a shared rank once, depleted ranks contribute
  nothing; no avoidable bust in 12 full production games; a forged pre-search favouring a bust is rejected; the endgame
  root never busts while a safe action exists; same prefix + different hidden suffix → identical decisions.
- **Information**: the policy receives the compact visible state (lanes, remaining counts, STAYs, busts, streak, banked
  score) only; the simulator owns the deck. No seed, deck index or suffix reaches any chooser (tested above).

## Latency (gate 6) — `scripts/liveLatency.ts --engine optimal --games 30 --ponder`, idle 4-core Xeon 2.1 GHz, Node 22

| | control (before the switch) | production optimal-8 |
|---|---:|---:|
| decision p50 / p95 / p99 / max | 0.16 / 1.67 / 29.6 / 49.1 ms | 0.15 / 1.60 / 29.6 / 40.5 ms |
| background pre-search hit rate | — | 93.9 % |
| timeouts / fallbacks | 0 / 0 | 0.06 % (1 of 1,560) / 0 |
| background pre-search per position p50 / p99 | 99.7 / 395 ms | 100.5 / 399 ms |

Budget: 28 ms base / 49 ms tactical, unchanged.

## Scoring contract (unchanged, `r130489e2`; evidence levels from `RULE_ASSUMPTIONS` in src/config/gameRules.ts)

| rule | evidence | text |
|---|---|---|
| streak-formula | OBSERVED | 2nd consecutive clear +250, 3rd +500, 4th +1,000 – seen in real games; a 5th cannot happen with 4 lanes |
| streak-definition | ASSUMED | a non-scoring placement or a bust resets the streak; a STAY does not |
| combo-stacking | ASSUMED (observed for the five-card 21) | only the highest award applies |
| soft-21 | VERIFIED (by rule text) | A+10, A+A+9 … count as 21 and clear at once |
| five-card-clears | ASSUMED | a lane clears and scores on its fifth non-busting card |
| bust-clears | ASSUMED | a busted lane is emptied with the busting card; costs a life |
| hold-scoring | OBSERVED | a STAY scores nothing, costs no life, keeps the Perfect bonus |
| end-of-deck | ASSUMED | cards left in lanes score nothing; the third bust ends the game keeping the score |
| no-time-scoring | ASSUMED | no time bonus or penalty |
| three-sevens-shape | VERIFIED (arithmetic) | 7-7-7 is always exactly three sevens and a 21 |

Replay agreement checks internal consistency of our two engines, not agreement with Triumph. The contract did not change
in this phase; every engine above ran under it.

## Engine strength is not a match win rate

The numbers above compare engines on identical decks. They are not a Triumph win rate: real opponents are matched by
rating, and the real record kept by the app (19–22–2 in the screenshots analysed earlier) is separate evidence. A 9,000
game does not guarantee a win. No synthetic-opponent data was used to select this engine.

## Disclosure found at merge time (2026-09-28): the final-test range was not untouched project-wide

This campaign ran on the branch `claude/affectionate-lovelace-nph8by`. When it was merged into `main`, `main` turned out to
carry a parallel session's own "phase 14" (the opponent study, `sim-results/opponent/`), whose screens and tuning runs
used **VALIDATION 490,000–490,199** – the first 200 of this campaign's 1,000 final-test decks – and 500,000–500,999 for
a confirmation. This campaign never saw those files: its selection used only 480,000–480,399, and its finalist and
gates were frozen before the final test ran. So the final test is still independent of THIS campaign's choices, but the
decks were not unused across the project. Checked on the 800 decks the other session never touched (490,200–490,999),
from the same saved per-game records, the conclusion is recomputed below.

| 800 decks 490,200–490,999 | control | finalist (optimal-8) | optimal-7 |
|---|---:|---:|---:|
| mean | 8,822 | 8,823 | 8,837 |
| ≥ 9,000 | 49.5 % | 52.1 % | 48.6 % |

Finalist − control on these 800 decks (paired bootstrap, 10,000 resamples): 9,000+ **+2.6 pp [+1.4, +4.0]**, mean
+1.7 [−11.8, +15.6], Perfect −0.1 pp [−0.6, +0.3]. Every statistical gate still passes; the promotion stands.

## Reproduce

```
npx tsx scripts/pairedBenchmark.ts --engines "safectl,optimal7,safectl@tbonus=500,safectl@tbonus=1500,safectl@tbonus=4000,safectl@streakw=0.25,safectl@cover=150,safectl@chain=1,safectl@p5=700+p521=900" --set validation --start 480000 --games 400 --threads 4 --out screen-400.json   # commit c0245f4
npx tsx scripts/pairedBenchmark.ts --engines "safectl,optimal7,safectl@tbonus=1500" --set validation --start 490000 --games 1000 --threads 4 --out final-1000.json --replays replays   # commit ba0d9c9
npx tsx scripts/phase14Report.ts --file final-1000.json --ref safectl --baseline optimal7 --out final-1000-report.md
npx tsx scripts/verifyReplays.ts --dir replays --set validation --out replays-verification.json
npx tsx scripts/liveLatency.ts --engine optimal --games 30 --ponder
```

Benchmarks are deterministic (node budgets, no clock) for a given thread count; the files record commit, rules
version, thread count and machine. `phase14-results.zip` bundles this folder.

No claim here is of optimality, a guaranteed bust-free game, a guaranteed win, or the highest possible score on every
deck; 13 tens in a row force a bust whatever the policy.
