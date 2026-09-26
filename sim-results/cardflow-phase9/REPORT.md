# Phase 9 — "use all the cards": three ideas tested, one kept

Date: 2026-09-26. Starting point: `optimal-5` (never busts when a safe move exists). Criteria were written
before the runs — `ACCEPTANCE.md` beside this file, including the finalist list written after screening
and before the final.

## The premise, measured first

Where the 52 cards go with the production engine (60 live-configuration games, then every benchmark
engine below via the new card-flow counters):

| | cards / game |
|---|---:|
| scored (in a lane that cleared) | 44.5 – 45.1 |
| stranded in a lane when the deck ran out | 2.7 – 3.0 |
| removed by a STAY | 3.0 – 3.6 |
| lost in a bust | 0.9 – 1.1 |

The engine already uses ~86 % of the deck. The ~7 unused cards are mostly structural: two STAYs that
exist to prevent busts, and lanes that are mid-build when the deck ends.

## Screening — 300 paired decks, VALIDATION 440,000–440,299

| candidate | paired vs production | 95 % CI | cards scored |
|---|---:|---:|---:|
| five-card sink, bonus 150 | +33.0 | −24.3 … +90.3 | 44.45 |
| five-card sink, bonus 400 | −32.2 | −123.0 … +58.7 | 44.28 |
| choice-aware chain | +21.5 | −25.9 … +68.9 | 44.52 |
| exact endgame from 12 cards | +18.8 | −8.3 … +45.9 | 44.56 |
| exact endgame from 13 cards | +17.5 | −10.7 … +45.7 | 44.52 |

## Final — 1,000 paired decks, VALIDATION 450,000–450,999

| | production | sink150 | chain | **endgame 12** | all three |
|---|---:|---:|---:|---:|---:|
| Average | 8,717 | 8,718 | 8,708 | **8,737** | 8,729 |
| Paired difference | — | +0.8 | −9.3 | **+20.0** | +11.3 |
| 95 % CI | — | −30.7 … +32.4 | −36.4 … +17.9 | **+7.3 … +32.7** | −25.8 … +48.5 |
| Games won : lost | — | 76 : 80 | 62 : 68 | **72 : 38** | 166 : 145 |
| Median / P10 | 8,900 / 7,000 | 8,900 / 7,000 | 8,850 / 7,000 | 8,900 / 7,000 | 8,900 / 7,050 |
| Avoidable busts / game | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 |
| Perfect (no-bust) decks | 75.6 % | 75.1 % | 76.1 % | 75.6 % | 76.0 % |
| ≥ 9,000 | 46.6 % | 47.1 % | 45.6 % | 47.5 % | 46.3 % |
| Cards scored / game | 44.52 | 44.54 | 44.55 | 44.57 | 44.61 |
| Cards stranded / held / busted | 2.76 / 3.54 / 1.05 | 2.72 / 3.55 / 1.06 | 2.77 / 3.54 / 1.02 | 2.69 / 3.57 / 1.05 | 2.66 / 3.58 / 1.01 |

**Kept: the exact endgame from 12 cards** — the only candidate whose gain replicated (+18.8 in screening,
+20.0 in the final, on two independent deck sets), significant at 95 %, and still significant with the
Bonferroni correction for four finalists (98.75 % CI +3.8 … +36.3). It met criteria 1–4 unchanged
(perfect rate 75.6 % = 75.6 %, P10 7,000 = 7,000, avoidable busts 0.00).

**Criterion 5, live latency** (scripts/liveLatency.ts, 30 games, background pre-search, 1.5 s per card):
the first wiring made the background worker stop pre-searching at 12 cards, so 41 of 1,560 decisions
(2.6 %) fell to a synchronous 33 ms search. Letting the worker keep pre-searching until 10 cards —
the fallback the simulation itself assumes — brought that back to 6 (production: 7). What remains: when
a 12-card solve has not finished, the input path spends up to ~17–29 ms trying before it uses the
pre-searched answer, so p99 decision time is 29.5 ms (production 1.9 ms) and the maximum 37 ms
(production 35 ms). Both are inside the designed 49 ms ceiling and far below a perceptible delay.
**Shipped as `optimal-6`.**

Honest caveat: the +20 is measured with the simulator's model of idle pondering (2,000,000 solver
expansions per card). At a player's pace of ~1.5 s per card the live app gets somewhat less, so live
play realises some but probably not all of the +20.

## What did not work

- **Five-card sink shaping** — screening +33 became +0.8 on 1,000 decks. It did not even raise
  five-card hands meaningfully (0.77 → 0.78 per game). The learned value model already prices a flexible
  finisher about right; adding a bonus on top buys nothing.
- **Choice-aware chain readiness** — verified correct (never worse than greedy on 4,000 random boards,
  strictly better on 7.4 %) and cheap (1.04× cost), but −9.3 on 1,000 decks. The value model was fitted
  to the greedy statistics; feeding it more accurate chain numbers without refitting does not help.
  Refitting the model on the new statistics is the one follow-up this leaves open.
- **All three combined** — +11.3, no better than the endgame change alone.

## The answer to "use all the cards"

None of the three moved card usage: every engine scored 44.5–44.6 cards per game. The deck is already
used close to its practical limit; what separates a 9,000 game from an 8,000 one is how the cards are
grouped into consecutive clears, not how many of them are used.
