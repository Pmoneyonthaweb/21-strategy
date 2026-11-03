# Phase 13 — The opponent study (2026-09-27)

The user plays one opponent who keeps finishing higher (his last 50 games: average 8,799, 8 games over 10,000,
15 in the 9,000s). He supplied five of our replays and five screen recordings of the opponent playing THE SAME
five decks. Question: why does he score more, can an engine copy him, and what beats him?

Everything below was measured, not guessed. Criteria for the 400-deck run were written down before it ran
(ACCEPTANCE.md). Scripts: `scripts/opponentReplay.ts`, `opponentCompare.ts`, `opponentFit.ts`, `opponentRollout.ts`.

## 1. The five head-to-heads (identical decks, verified transcripts)

| deck | our live game | opponent | margin | opponent: scoring cards / streak pts / chains ≥ 2 | ours |
|---|---:|---:|---:|---|---|
| v1 | 9,300 | 10,000 | +700 | 16 / 2,000 / 4 (two 3-chains) | 16 / 1,500 / 4 (one 3-chain) |
| v2 | 8,350 | 8,600 | +250 | 15 / 1,000 / 4 | 14 / 1,750 / 1 (a 4-chain; a deliberate bust cost the perfect bonus – optimal-7 evening) |
| v3 | 8,600 | 9,500 | +900 | 16 / 1,500 / 4 (one 3-chain) | 15 / 1,000 / 4 |
| v4 | 9,550 | 10,350 | +800 | 14 / 3,750 / 3 (TWO 4-chains) | 13 / 2,750 / 3 (one 4-chain) |
| v5 | 8,650 | 9,050 | +400 | 15 / 1,250 / 5 | 14 / 1,250 / 5 |

Opponent 9,500 vs 8,890 on average, 5–0, +610/game. Every transcription (`v1..v5.json`: the 52-card order and his
column per card) replays through the canonical engine to his on-screen scores; the frames were spot-checked
independently (0 mismatches). Our five games were replayed from the app's own replay files (`ours-v1..v5.json`).

Over the five decks he scored 76 cards to our 72 and collected 9,500 streak points to our 8,250. He never busted
avoidably; he STAYed 1–2 times per deck, like us. His signature positions: five-card hands built from low cards
(v1 card 16, v4 cards 40 and 49) and two scoring lanes ripening at the same time (v1's two 3-chains, v4's second
4-chain at cards 49–52).

## 2. The last 12 cards: he is exactly optimal, our LIVE play was not

The exact solver (`replayOracle.oracleCheck`, 12-card window) rates every decision of both players against the
provably best line:

| deck | opponent, points left on the table | our live game |
|---|---:|---:|
| v1 | 0 | 0 |
| v2 | 0 | 75 (card 41: PLAY C4, best PLAY C1, −71) |
| v3 | 0 | 56 |
| v4 | 0 | 0 |
| v5 | 0 | 0 |

He was exactly optimal in 5 of 5 endgames. Ours lost 131 points in two games, and the replays say why: at cards 41–42
(12 and 11 cards left) our decisions came from the background pre-search (`searchSource: "ponder"`), not from the
exact solver, in v2, v3 and v4 (v1 and v5 reached "endgame" at 42 and 41). The player entered cards every 1.3–2.5 s;
the main-thread endgame pre-solve (8 ms slices, ≤ 2.5 s of compute, started 80 ms after the move) had not finished.
The simulation that produced the +20/game for the 12-card window assumes 2,000,000 solver states between two cards;
live we were getting roughly a third of that. Cold 11-card positions need anything from 124,000 states (0.17 s) to
81,700,000 states (103 s); 13–14 cards are out of reach (80–113 M states).

**Fix (branch phase13-live, merged):** the background worker now owns the exact endgame too – `OPTIMAL_WORKER_SEARCH` =
the benchmarked pre-search plus the 12-card exact solver with a 2,500,000-state budget per position, most-likely ranks
first, memo kept between cards; an exact pre-search is taken by the input path as the EXACT endgame with no
synchronous solve at all. Outside the window the worker's decisions are unchanged. The main-thread slices stay as a
fallback. Live latency after the change: measured with `scripts/liveLatency.ts --engine optimal --ponder --think-ms 1500` (20 games, 1,014 decisions, the same
code path as the app, on a machine that was also running a benchmark):

| | before (main-thread slices only) | after (worker pre-solve, pre-search first) |
|---|---:|---:|
| decisions inside the 12-card window decided by the EXACT solver | 178 of 228 (78 %) | **189 of 228 (83 %)** |
| decided by the pre-search instead | 20 | 12 |
| fell to the input-path search | 1 | 0 |
| decision latency p99 / max | 29.5 / 55.7 ms | 29.5 / 29.6 ms (ceiling 49) |
| background work per position, mean / p99 | 138 ms / 0.7 s | 188 ms / 3.7 s (off the UI thread) |

The twelve that remain are positions the 2,500,000-state budget does not finish at that pace – the same positions the
simulation does not finish either (its budget is 2,000,000 between cards). With the solver tried FIRST, 12 window
decisions had no pre-search ready and fell to a 36–45 ms input-path search; yielding the pre-search of every rank first
and upgrading to exact removed that (second commit on the branch).

Checked in the real browser (Vite dev server, a real Web Worker): the worker answers the pre-search of every rank within
about 130 ms of a request and then posts exact upgrades flagged exact where the solve finishes – on a 6-card position
every rank was exact within 100 ms, and the exact value differed from the pre-search estimate by up to 900 points; a
12-card position with two busts and all ten ranks still in the deck did not solve within the 2,500,000-state budget
(2.6 s), so those decisions stay on the pre-search, exactly as in the simulation.

## 3. The middle game: is his edge skill or luck? (paired causal rollouts)

At every decision (with more than 12 cards left) where his move and our engine's move leave DIFFERENT boards, both
resulting positions were played to the end of the deck under the SAME continuation policy (`optimal@nodes=2000+eg=8`),
on the SAME 1,000 random orders of the cards still unseen (paired, sampled without replacement). The mean difference
of the final scores is what his move was worth relative to ours, with no value model at the leaf and no knowledge of
the real order. The real order was played too (the "hindsight" column – that is luck).

| deck | real divergences (> 12 cards left) | Σ expected value of his moves − ours | clearly his / clearly ours / unclear | on the real order (luck) |
|---|---:|---:|---|---:|
| v1 | 9 | +104 ± 87 | 3 / 2 / 4 | −950 |
| v2 | 5 | +193 ± 86 | 2 / 0 / 3 | +2,550 |
| v3 | 8 | +312 ± 89 | 2 / 1 / 5 | +500 |
| v4 | 6 | −21 ± 68 | 0 / 1 / 5 | −600 |
| v5 | 8 | +445 ± 112 | 4 / 2 / 2 | +900 |
| **all** | **36** | **+1,033 ± 200 (≈ +207 / game)** | **11 / 6 / 19** | **+2,400 (≈ +480 / game)** |

("clearly" = the mean is more than two standard errors from zero; 1,000 paired rollouts per divergence; rollout-v1..v5.json.)

His clearly better moves, largest first: v3 #21 (+329: a 7 onto 4-2-5 = an 18 of four cards – a five-card hand with any
2 or 3, not a 20 T-catcher), v5 #12 (+274: 2+9+T = 21 now, we play the T onto a 19), v5 #11 (+176: he KEEPS a four-card
12 alive instead of cashing it as a five-card 17), v1 #13 (+145: an A onto 2-7-2 – a four-card 12 again), v2 #9 (+119),
v5 #29 (+111), v1 #39 (+94), v5 #21 (+91), v2 #8 (+72), v1 #40 (+46), v3 #36 (+37).
Ours clearly better: v5 #10 (−223), v1 #38 (−192), v3 #16 (−84), v4 #40 (−77), v5 #40 (−30), v1 #33 (−2).

Reading: his mid-game choices ARE worth more in expectation than ours on these decks, and by more than the endgame gap.
Where he is clearly better the pattern is consistent: he treats a **low four-card lane as an asset** (a 12 or an 18 of
four cards scores with most of the deck and can become a five-card 21) and builds or keeps one where our value model
prefers a T-catcher or cashes it early; and he **takes a 21 when it is there** (v5 #12) where our model keeps building
a chain. The model's chain expectation is higher than what the rollouts deliver. Where we are clearly better (v1 #38,
v5 #10, v4 #40, v5 #40) the positions are near the exact window, where the deeper calculation wins.

**Deeper search does not copy him.** At every one of his clearly-better positions the 32,000-node and the late-boosted
engines still play our move. The 160,000-node evaluation (20× production) agrees with HIM at four of the eleven (v3 #21,
v5 #11, v5 #29, v3 #36 – regret 0) and still prefers our move at the other seven (v5 #12, v1 #13, v5 #21, v2 #9, v2 #8,
v1 #39, v1 #40). So part of the gap is depth the live budget cannot afford, and the larger part is the EVALUATION.
(Correction of 2026-09-27 evening: the first version of this paragraph said the deep evaluation rejected all eleven.)

## 4. Likeness: which configuration plays most like him

Each engine was asked, from HIS position before every card, what it would play (board-equivalent moves count as agreement).

| engine | agrees with him | early (> 34 left) | middle | last 12 | Σ regret of ITS moves under the 160k-node evaluation |
|---|---:|---:|---:|---:|---:|
| production `optimal` | 222 / 260 | 70 / 90 | 94 / 110 | 58 / 60 | 460 |
| `p4open` (busts allowed) | 223 | 70 | 95 | 58 | 439 |
| `optimal@nodes=32000` | 224 | 71 | 94 | 59 | 350 |
| `optimal@late=24x8` | 224 | 70 | 95 | 59 | 383 |
| `optimal@eg=14` | 222 | | | | – (13–14-card solves do not finish) |

All within one or two decisions of each other: no configuration of the current model reproduces his middle game
better than 95 of 110. Belief-tilted variants ("his style": weaker streak belief, dearer 21s and five-card hands):

| variant (what the POLICY believes; every game is scored with the real rules) | agrees with him | early | middle | last 12 | Σ regret of its moves under the 160k-node evaluation |
|---|---:|---:|---:|---:|---:|
| streak table believed 150 / 300 / 600 (real 250 / 500 / 1,000) | 225 / 260 | 74 / 90 | 94 / 110 | 57 / 60 | 640 |
| streak table believed 200 / 400 / 800 | **226 / 260** | 73 | 95 | 58 | 581 |
| a 21 believed 500 (real 400) | 224 | 73 | 93 | 58 | 474 |
| a five-card hand believed 1,000 (real 800) | 218 | 70 | 93 | 55 | 924 |
| 21 = 500 and five-card = 1,000 | 221 | 71 | 92 | 58 | 493 |

Of his eleven clearly-better moves (section 3) the weaker-streak variants reproduce two (v5 #12 and v5 #21), the other
variants one or none, and none reproduces v3 #21, v5 #11, v1 #13 or v2 #9 – the four-card-lane decisions. Four more
agreements out of 260 is a nudge, not a mimic: **his middle game is not a setting of the current model.** The best a
side engine can do today is production plus the worker endgame; copying his lane valuation needs a different value
function (section 7). Paired 400-deck run of the two weaker-streak variants on the same decks (EXPLORATORY: chosen after
the data was seen, so a screen, not a confirmation): 

| variant | average | paired vs production | perfect | streak pts | ≥ 9,000 / ≥ 10,000 |
|---|---:|---|---:|---:|---:|
| streak believed 200 / 400 / 800 | 8,693 | +26.8 (SE 39.9, CI −51 … +105), wins 23 % / ties 50 % / losses 27 % | 78.5 % (+1.5 pp) | 1,364 (−49) | 44.8 % / 13.8 % |
| streak believed 150 / 300 / 600 | 8,732 | +65.8 (SE 52.2, CI −37 … +168), wins 35 % / ties 28 % / losses 37 % | 81.3 % (+4.2 pp) | 1,331 (−81) | 46.5 % / 12.0 % |

Both intervals include zero. The direction is worth knowing: believing the streak table is 40 % smaller makes the engine
chase chains less (−81 streak points), bust less (0.23 vs 0.29 unavoidable busts per game), finish 4 pp more perfect
decks and score above 9,000 more often – and above 10,000 less often. That is a different trade, not a copy of him; a
1,000-deck run on fresh decks would settle whether the +66 is real (paired-400-style.json).

## 5. The 400-deck paired run (predeclared; VALIDATION 480,000–480,399, never used before)

Candidates chosen by the ACCEPTANCE rule (best likeness among those whose deep-evaluation regret is not above
production's): `optimal@nodes=32000` and `optimal@late=24x8`. `sim-results/opponent/paired-400.json`.

| | production `optimal` | `optimal@nodes=32000` | `optimal@late=24x8` |
|---|---:|---:|---:|
| average | 8,667 ± 126 | 8,740 ± 120 | 8,678 ± 124 |
| median | 8,800 | 8,850 | 8,800 |
| P10 | 7,050 | 7,200 | 7,050 |
| ≥ 9,000 | 44.3 % | 45.8 % | 43.8 % |
| ≥ 10,000 | 13.8 % | 13.3 % | 13.0 % |
| perfect decks | 77.0 % | 78.8 % | 76.3 % |
| avoidable busts / game | 0.00 | 0.00 | 0.00 |
| streak points / game | 1,413 | 1,424 | 1,415 |
| 3-chains / 4-chains per game | 0.75 / 0.13 | 0.80 / 0.13 | 0.77 / 0.13 |
| seconds for 400 games | 316 | 427 | ~500 |
| **paired vs production** | – | **+73.8 (SE 43.4, 95 % CI −11 … +159)**, wins 26 % / ties 49 % / losses 25 % | +11.5 (SE 26.4, CI −40 … +63), wins 18 % / ties 64 % / losses 18 % |

**Verdict under the predeclared rule: nothing is promoted.** The late boost does nothing. Four times the search is worth
about +74 points/game on these decks, but the 95 % interval includes zero (400 decks resolve ≈ ±85); it also costs
4× the background time per position, which at the player's pace means fewer ranks pre-searched. It stays a candidate
for a 1,000-deck confirmation (that resolves ≈ ±55), not a production change.

## 6. So why does he beat us? The honest answer

1. **Variance first.** On the real orders his divergent moves paid +2,400 points over five games; their
   expected value was +1,033 ± 200. He also happened to play five decks he won 5–0 – the user picked these
   because he lost them. His own 50-game average is 8,799; production simulates 8,737 (1,000 decks) and 8,667 on
   these 400. On average he is about as good as the engine – slightly better, not 600 points better.
2. **A real mid-game edge of the "bird in the hand" kind.** In expectation his choices were worth ≈ 207
   points/game more than ours on these decks – concentrated in a handful of decisions where he cashes a score and
   our value model prefers to keep building. No amount of search fixes that; the model's chain expectation is the
   thing to recalibrate.
3. **Our live endgame was weaker than our simulated endgame** (131 points in two of the five games). Fixed in the
   worker (section 2).
4. **His five-card hands and synchronised lanes** are not a separate trick – they are what the same calculation
   produces when it values cashing correctly; the engine already plays 0.79 five-card hands per game.

## 7. What beats him (in order of evidence)

1. Ship the worker exact endgame (done here): removes the only measured LIVE-vs-SIM gap.
2. Recalibrate the value model for "score now vs build": the rollout positions in `rollout-v*.json` are labelled
   training/evaluation cases; the next step is a belief-tilt or retrained model checked on 1,000 fresh paired decks
   with the same rule (CI lower bound > 0, avoidable busts 0.00, perfect rate within 1 pp).
3. Confirm or bury `nodes=32000` on 1,000 fresh decks, and if it holds, move the extra nodes into the worker only.

## 8. Files

- `v1..v5.json` – his games (deck order, moves, checkpoints, final); `ours-v1..v5.json` – our replays on the same decks.
- `compare-all.json`, `compare-deep.json` – per-card side-by-side and the 160k-node evaluation; `fit*.json` – likeness.
- `rollout-v1..v5.json` – the paired causal rollouts (1,000 per divergence).
- `paired-400.json` – the 400-deck paired run. `ACCEPTANCE.md` – the criteria, written before the run.


---

# Phase 14 — "replay his games with our engine; match him, then beat him" (2026-09-27, evening)

The user's instruction after phase 13: replay the opponent's games with the engine, check whether it makes the same or
very similar moves for the same scores, and if not keep working until it matches him, "so we can build an actual edge".
Criteria were written before any candidate was tried (`ACCEPTANCE-2.md`): a candidate must reproduce ≥ 7 of his 11
clearly-better decisions while keeping ≥ 5 of the 6 where production is clearly better, and ONLY fresh paired decks
promote (screen 200 decks 490,000–490,199, confirm 1,000 decks 500,000–500,999, CI lower bound > 0).

## 1. Where the engine stood (`scripts/opponentMatch.ts`: the engine plays his 52-card orders itself, and is asked his move from his positions)

| engine | his five decks, total (his 47,500) | agrees with his 260 decisions | his 11 clearly-better moves reproduced |
|---|---:|---:|---:|
| production `optimal` (optimal-6) | 42,800 | 221 | 0 |
| `optimal@nodes=32000` | 44,350 | 223 | 0 |
| `optimal@s2=150+s3=300+s4=600` (weaker streak belief) | 42,250 | 225 | 2 |

(Our five LIVE games scored 44,450 – they were played by optimal-7, the no-bust rule off.) So no: the engine did not make
his moves, and on his decks it scored 940 per deck less than he did.

## 2. What was built (three families, in parallel, each in its own worktree)

Every candidate is an opt-in `@knob` on production; with the knob absent, production is bit-identical (asserted by tests).

- **Root lane rules – the mimic** (`optimal@rules=abcd`, named `p14rules`; `src/engine/laneRules.ts`): the decision
  catalogue's four classes, gated at ≥ 13 cards still to come and never inside the exact window – **A** a low four-card lane
  is an asset (build it, keep it instead of cashing a plain five-card, keep two-card seeds low), **B** take the offered score at
  streak 0 when the alternative build is dead (bust share ≥ 0.45, four-card ≥ 17) or a redundant ten-catcher, **C** a
  non-scoring ten goes to the empty lane or a total ≤ 14, never a two-card 15–17, **D** never cover the lone Ace; at streak 0
  with dense tens do not cash it for a cold 400. Applied in `pickBest`, the one root choice shared by the simulation, the
  pre-search consumer and the live input path (tests prove live == simulation on 26 fresh positions with the rules on).
- **Leaf-value knobs** (`@four`, `@four18`, `@gamma`; named `leaf4`, `leaf4x`, `leaf18`): +X per four-card lane at hard ≤ 12,
  +Y per four-card 13–18, and a "bird in hand" factor on the model's future estimate – leaf only, never the solver.
- **Search variants** (existing knobs): more nodes, deeper schedule, more extensions, more STAY plies, wider root, no easy
  stop, bigger close boost, pure-value tie-break, more solver states.

| candidate | his five decks | agrees /260 | his 11 reproduced | our 5 kept |
|---|---:|---:|---:|---:|
| **`optimal@rules=abcd`** | **46,200** | **235** | **10** | 5 |
| `optimal@rules=ab:300` (only within 300 points of the best) | 47,100 | 230 | 7 | 5 |
| `optimal@rules=a` | 46,600 | 226 | 4 | 5 |
| `leaf4` = four=200+four18=100+gamma=0.9 | 44,950 | 226 | 4 | 5 |
| `leaf4x` = four=200+four18=200+gamma=0.95 | 41,000 | 224 | 5 | 5 |
| best search variant (`holdsPly=2`) | 44,550 | 221 | 0 | 5 |

**The engine now plays like him.** `optimal@rules=abcd` reproduces 10 of his 11 clearly-better decisions and 235 of his 260
moves, and plays his five decks to 46,200 (he: 47,500; `ab:300` reaches 47,100). That is the "side engine that replicates
his strategy" – it exists, it is one command, and it is what the next question is asked of.

## 3. Does playing like him win? Fresh decks say no

Screen: 200 decks never used before (VALIDATION 490,000–490,199), every candidate paired deck by deck against production's
frozen scores (`base-screen-200.json`, production mean 8,839).

| candidate | mean | paired vs production | wins / ties / losses | perfect decks (production 82.0 %) |
|---|---:|---|---|---:|
| `rules=abcd` (the mimic) | 8,735 | **−104.5 ± 67.1** (CI −236 … +27) | 53 / 87 / 60 | 81.5 % |
| `rules=ab:300` | 8,834 | −5.3 ± 41.2 | 29 / 138 / 33 | 82.0 % |
| `rules=a` | 8,774 | −65.0 ± 46.7 | 15 / 163 / 22 | 81.0 % |
| `leaf4` | 8,736 | −103.5 ± 65.7 | 51 / 88 / 61 | 79.0 % |
| `leaf4x` | 8,739 | −100.3 ± 70.6 | 63 / 73 / 64 | 77.0 % |
| `nodes=16000` | | −54.0 ± 47.8 | | 79.5 % |
| `tactical=3` | | −43.5 ± 42.6 | | 80.5 % |
| `holdsPly=2` | | +19.5 ± 47.8 | | 82.0 % |

Tuning range (100 decks, 495,000–495,099, never used for selection before): `rules=ab` −2, `rules=abcd` −38, `leaf4` +54 ± 91,
`leaf4x` +28 ± 84, `four18=100` −45 – all noise.

Confirmation (1,000 decks, 500,000–500,999, paired in one process, `confirm-1000-search.json`):

| engine | average | paired vs production | perfect | ≥ 9,000 | ≥ 10,000 |
|---|---:|---|---:|---:|---:|
| production | 8,766 | – | 75.7 % | 49.3 % | 15.8 % |
| `optimal@nodes=32000` | 8,787 | **+20.1 ± 24.3** (CI −28 … +68) | 76.7 % | 51.1 % | 15.8 % |
| `optimal@holdsPly=2` | 8,747 | −19.3 ± 24.3 | 75.5 % | 49.2 % | 16.7 % |

**Nothing is promoted.** The full mimic loses about 105 points per game on decks he never played; the milder variants are
within noise of production; the +74 that four times the search showed on 400 decks shrank to +20 on 1,000 and is not
distinguishable from zero. Production optimal-6, with the worker endgame from phase 13, stays.

## 4. What this means

1. **Matched, measured, and not an edge.** The engine can replay his style almost move for move, and doing so is worth
   less than production's own judgement over many decks. The positions where the paired rollouts said he was better were
   judged with a 2,000-node continuation; re-running the same 36 divergences with an 8,000-node continuation (300 paired
   rollouts each, rollout8k-v*.json) gives +1,281 in total and the top five hold (v3 #21 +315, v5 #12 +275, v5 #11 +190,
   v1 #13 +121, v5 #21 +115): at THOSE positions his moves are better even against production-strength play. The rules
   that reproduce them also fire in about 1.4 other decisions per game (b 0.53, c 0.60, d2 0.23 per game) where they are
   not better, and the sum is negative. The catalogue positions are a selected sample (where he differed AND won), so a rule
   fitted to them generalises badly; rules=ab:300 – the same rules allowed only within 300 points of the search value –
   is neutral (−5 ± 41), which is the honest ceiling of copying him.
2. **He is not a stronger player than the engine in expectation.** Production simulates 8,766 on these 1,000 decks and
   8,737 on the earlier 1,000; his last 50 games average 8,799 – the same player within noise (a 50-game average has a
   standard error of about 190 points). His 8 games over 10,000 in 50 (16 %) match the engine's 15.8 %.
3. **His five wins were** the live endgame gap (fixed in phase 13), a handful of positions where his choice happened to
   pay, and mostly the order of the cards (+2,400 of his +3,050 was hindsight).
4. **Where a real edge could still come from:** the value model. The cheap re-weightings of four-card lanes and
   cash-first lost; a retrained model needs production-strength labels on positions the policy avoids (hours of
   generation; every refit so far lost points – README "Value model – built, measured, rejected"). It is the honest next
   research project, not a knob.

## 5. What to do at the table

- Let the engine play its own game; do not copy his four-card-lane habit (it costs ~100 points a deck on average).
- Give the worker its time in the last 12 cards (about two seconds per card): that is where the recordings showed the
  live engine below its simulated self, and it is now solved in the background.
- Expect to beat him about half the time on equal decks, more often over a session: the engine's average is his average,
  its worst decks are fewer (0.00 avoidable busts), and its perfect-deck rate is 76–82 %.

## 6. Files

- `scripts/opponentMatch.ts` – his decks replayed by any engine, agreement and clearly-better counts.
- `src/engine/laneRules.ts` (+ `src/tests/laneRules.test.ts`) – the mimic's rules; engines `p14rules`, `p14rules300`,
  `p14ab`, `p14ab300`, or any `optimal@rules=<letters>[:<margin>]`.
- Leaf knobs: `optimal@four=…+four18=…+gamma=…`, engines `leaf4`, `leaf4x`, `leaf18` (+ `src/tests/p14LeafKnobs.test.ts`).
- Evidence: `p14-rules-*.json`, `p14-leaf-*.json`, `p14-search-*.json`, `base-screen-200.json`, `base-confirm-1000.json`,
  `confirm-1000-search.json`, `match-baseline.json`, `rollout8k-v*.json`.


---

# Phase 15 — value research: can the engine's judgement in close decisions be improved? (2026-09-27, night)

The user asked for all remaining research that could raise the scores. Phase 14 had shown that search changes and hand-made
evaluation tilts do not help, so this round went after the value model's judgement in close decisions. Criteria and fresh deck
ranges were committed first (`ACCEPTANCE-3.md`: screen VALIDATION 510,000–510,399, confirm 520,000–520,999, both with
production's scores frozen). The run was interrupted once by a usage limit and resumed; at the user's request all jobs were
stopped before the last screen.

## 1. The data: 3,333 close decisions of production's own play
`scripts/labelPositions.ts` played production on TRAIN decks 200,000–200,159 and, at every decision with ≥ 13 cards to come
whose best two root values were within 200 points (≈ 21 per game), labelled the top moves with 32 PAIRED causal rollouts
(`optimal@nodes=2000+eg=8` continuation). Files: `p15-rerank-labels-*.jsonl`.

## 2. The central finding: the value model is well calibrated, and small rollout votes lose to it

| test | result |
|---|---|
| naive "ceiling" (choose and judge the best move on the same 32 rollouts) | +66 per close decision – selection noise |
| **honest split-half** (choose on 16 rollouts, judge on the other 16) | **−16.0 ± 2.7 per close decision** |
| per-rollout paired noise | 1,115 points (SD) |
| true difference, alternative − production, by the search's own value gap | 0–25: −7 · 25–50: −18 · 50–100: −52 · 100–200: −147 |

The search's value gaps track the rollout truth almost one for one; true differences between near-tied moves are tens of
points while one rollout's noise is a thousand.

**Large votes** (`scripts/extendLabels.ts`: 257 of the positions re-opened with 512 paired rollouts per candidate, every
regenerated rollout identical to the labeller's – 19,520 of 19,520; choose on V rollouts, judge on the independent last 256):

| rollouts in the vote | gain per close decision vs production |
|---:|---|
| 8 | −21.7 ± 5.3 |
| 16 | −15.2 ± 4.5 |
| 32 | −6.3 ± 4.5 |
| 64 | +1.7 ± 3.9 |
| 128 | +4.7 ± 3.8 |
| 256 | **+8.0 ± 3.5** |

So real headroom exists – about 8–10 points per close decision, ≈ 170–200 per game – but only a vote of hundreds of rollouts
sees it, at roughly 90 s of computation per decision (hundreds of times the live budget). Research evidence, not an engine.
(The run was stopped at 257 of 320 planned positions.)

## 3. The three lines

| line | what | result | status |
|---|---|---|---|
| 1. re-ranker | a 40-feature model of the rollout advantage, fitted on decks 200,000–200,099, judged on the 60 held-out decks | best λ +1.0 ± 1.3 per close decision (all CIs include 0); partial correlation beyond the search gap 0.11 | null – `@rerank`, weights marked "not recommended" |
| 2. rollout tie-break | settle near-tied root moves by N paired playouts (`@rolltie=N:gap[:nodes]`) | 16–32 rollouts lose (above); ≥ 64 break even at 4–38 s per decision | research tool only; never on a live path |
| 3. 13-card exact endgame | window 13 instead of 12 at today's solver budgets (`optimal@eg=13`) | screen +17.0 ± 10.0 (400 decks) → **confirmation −2.0 ± 4.2** (1,000 decks, CI −10 … +6; 36 decks differ) | not shipped |
| 3b. solver reductions | two new EXACT reductions (dealt-card multisets; streak when nothing can score next), bit-for-bit verified on 200 positions; 13-card solves 1.4–1.9× fewer states, 6–10-card solves ≈ 2.6× faster | the memo key was already canonical (lanes sorted, equivalent contents merged, empty lanes interchangeable); still only half of 13-card positions fit the worker's budget | `@egred=1`, off by default; its screen was stopped by the user |

## 4. Verdict
Nothing from phase 15 raises the simulated average; production optimal-6 stays. What was learned: the engine is close to the
limit of what the live app can compute – its close decisions are well calibrated, and the remaining headroom (≈ 8–10 points per
close decision) is visible only to a computation hundreds of times too slow for play. A value model trained on such
large-vote labels is the one research direction left with a plausible payoff (estimated +20–40 per game at best, days of
compute to confirm). The only measured lever that raises the average is the no-avoidable-bust rule (off: +37.5 pooled over two
1,000-deck tests, 95 % CI +7.8 … +67.2, at −3 pp perfect decks) – the user's choice.

Files: `p15-rerank-labels-*.jsonl`, `p15-rerank-fit.*`, `p15-extend-*.jsonl` + `p15-extend-analysis.txt`,
`p15-rolltie-*`, `p15-eg13-*`, `base-screen-400.json`, `base-confirm2-1000.json`.
