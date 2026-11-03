# The Dream Game — the highest score the rules allow, solved exactly

Date: 2026-09-26. Question: *if you could choose the ORDER of all 52 cards AND every placement, what is the highest
score the rules allow, and what does that game look like?* Rules: `src/config/gameRules.ts` (4 lanes, 21 = 400,
7-7-7 = 600, five cards = 800, five-card 21 = 1,000, streak +250 / +500 / +1,000 for the 2nd / 3rd / 4th consecutive
clear, 2 STAYs, 3 lives, Perfect +1,000 when all 52 cards are placed with no bust).

Everything below was produced by three commands and checked by a fourth (all single-threaded; every number names the
command that produced it; the machine-readable record is `sim-results/dream/dream-deck.json`):

| step | command | what it does | time |
|---|---|---|---:|
| 1 | `npx tsx scripts/dreamDeck.ts groups --out <file>` | enumerates every clear group / non-clearing lane content / bust group from the column table | 35 ms |
| 2 | `python3 scripts/dreamDeck.py --groups <file>` | solves the exact integer programme (scipy 1.17.1 `milp` = HiGHS, Python 3.11.15) for every variant, writes `dream-deck.json` | 24.6 s for all 29 ILPs (variant a alone: 1.18 s) |
| 3 | `npx tsx scripts/dreamDeck.ts witness` | builds an explicit 52-card game from each optimal plan and replays it through **both** engines (`compactApply` and `gameEngine.applyCard`) | 0.8 s |
| 4 | `npx vitest run src/tests/dreamDeck.test.ts` | 17 tests: enumeration vs. rules (independent brute force), witnesses on both engines, variant (c) = 15,400, per-rank accounting, ILP re-solved from a fresh enumeration | 13 s |

## 1. The answer: **15,650 points**

The dream game clears **18 times** and strands exactly **one card (a 2)** in a lane at the end. No STAY, no bust.

| ingredient | count | points |
|---|---:|---:|
| A + ten (the only 2-card clear; capped by the 4 aces) | 4 | 1,600 |
| 3-card 21 with a ten: 2-9-T ×3, 3-8-T ×4, 4-7-T ×1, 5-6-T ×4 | 12 | 4,800 |
| 4-card 21: 4-4-4-9 | 1 | 400 |
| 7-7-7 | 1 | 600 |
| **base points** | **18 clears** | **7,400** |
| four chains of four consecutive clears (+250 +500 +1,000 each) | 4 | 7,000 |
| one closing chain of two (+250) | 1 | 250 |
| Perfect (52 cards placed, 0 busts) | | 1,000 |
| **total** | | **15,650** |

Cards: 4×2 + 12×3 + 4 + 3 = 51 scored, 1 stranded. Pips: 4×11 + 14×21 = 338 of the deck's 340 — the stranded card
must carry exactly 2 pips, so it is a 2 and nothing else could be. All 16 tens are scored (4 in A+T, 12 in the T-pair
21s). Source: `python3 scripts/dreamDeck.py` → `variants.a.solution`; the replay in §4 reproduces every figure.

### Why nothing beats it (the proof in words)

1. **Upper bound (integer programme).** Any bust-free game consists of clears, each a lane content that clears on its
   last card (a *clear group*: 501 multisets, enumerated from the column table), plus unscored cards that can only sit
   in a lane at the end (≤ 4 lanes) or have been thrown away by a STAY (≤ 2 more lanes); every such lane holds a
   *non-clearing content* (513 multisets). Every card is in exactly one of those. A streak can never exceed 4 (every
   clear empties a lane, one card never clears an empty lane), and the chain bonus 0 / 250 / 750 / 1,750 is
   superadditive, so *c* clears earn at most 1,750·⌊c/4⌋ + bonus(c mod 4). Maximising base + streak + 1,000 over
   integer counts of groups and dump lanes under the ten per-rank equalities is the ILP of `scripts/dreamDeck.py`
   (2,127 integer variables, 13 rows; HiGHS proved optimality at the root node, gap 0). Its optimum is 15,650.
2. **Witness.** `npx tsx scripts/dreamDeck.ts witness` builds the game of §4 from that plan and replays it through the
   compact engine *and* the UI game engine: both report 15,650, 52 cards, 0 busts, 18 clears, longest streak 4.
3. **Busts cannot help.** With ≤ 2 deliberate busts allowed (variant d) the optimum is unchanged and uses none; even if
   any cards could vanish for free (which also covers a 3rd bust that ends the game) no bust game can exceed
   **14,650** (variant d*), because forfeiting the 1,000 Perfect bonus is never repaid.
4. **19 clears are impossible**: only A+T clears with 2 cards and there are 4 aces, so 19 clears need ≥ 4×2 + 15×3 = 53
   cards (ILP with 19 clears forced: infeasible, `extras.clears19`).

## 2. Variants (`python3 scripts/dreamDeck.py`, section `variants` of the JSON)

| variant | optimum | clears | structure | stranded / thrown away | STAYs | busts | solve |
|---|---:|---:|---|---|---:|---:|---:|
| **(a) the real game** (≤ 2 STAYs, no bust) | **15,650** | 18 | 4 A+T, 12 3-card 21, 1 4-card 21, 7-7-7 | one 2 | 0 | 0 | 1,179 ms |
| (b) no STAY | 15,650 | 18 | same kinds (3-4-4-T as the 4-card 21, 4-8-9 replaces a T-pair) | one 2 | 0 | 0 | 2,798 ms |
| (c) every card must score (phase-11 check) | **15,400** | 17 | 1 A+T, 14 3-card 21, 7-7-7, five-card hand A-2-3-4-4 (hard 14) | none | 0 | 0 | 343 ms |
| (d) deliberate busts allowed (≤ 2, Perfect forfeited) | 15,650 | 18 | same as (a) — the optimum uses no bust | one 2 | 0 | 0 | 2,013 ms |
| (d*) relaxation: any card may vanish, no Perfect (bound for every game with a bust) | 14,650 | 18 | same as (a) | one 2 vanishes | – | – | 3,048 ms |
| (e) no five-card hands | 15,650 | 18 | same as (a) — the optimum has none anyway | one 2 | 0 | 0 | 37 ms |
| (f) maximum number of five-card 21s (= 4) | 12,250 | 11 | 4 five-card 21s (A-2-3-T-5 ×3, 2-3-4-6-6), 1 A+T, 5 3-card 21s, 7-7-7 | 12 cards in 6 lanes: T-T ×5, 9-T | 2 | 0 | 263 ms |

Variant (c) reproduces the phase-11 figure 15,400 with exactly the phase-11 shape (fifteen 3-card 21s of which one is
7-7-7, one A+T, one five-card hand of hard total 14, no STAY, no bust): 14×400 + 600 + 400 + 800 + 4×1,750 + 1,000.
The `d*` relaxation is not a real game; it is the upper bound that closes the bust question.

### The best distinct structures (variant a, `structureRanks`)

| rank | score | structure | what is not scored |
|---:|---:|---|---|
| 1 | 15,650 | 4 A+T · 12 3-card 21 · 4-4-4-9 · 7-7-7 (18 clears) | a 2 |
| 2 | 15,600 | 4 A+T · 11 3-card 21 · 7-7-7 · five-card 21 3-4-4-4-6 (17 clears) | 5, 8, T in three lanes |
| 3 | 15,600 | 3 A+T · 12 3-card 21 · 7-7-7 · five-card 21 A-2-4-T-4 (17 clears) | 4 and 9 in two lanes |

### What each ingredient is worth (ILP re-solved with the ingredient forbidden, `extras`)

| take away … | best score | change | what replaces it |
|---|---:|---:|---|
| 7-7-7 | 15,450 | −200 | 3 A+T + soft A-5-5 + 13 T-pair 21s + 6-6-9 (still 18 clears, still one 2 stranded) |
| the 4-card 21 | 15,600 | −50 | a five-card 21 (17 clears, 3 cards stranded) |
| the 2-card A+T | 15,200 | −450 | T-T-A ×3, a soft A-4-6, a five-card 21 (16 clears) |
| every 2-, 4- and 5-card hand (3-card hands only) | 14,800 | −850 | 17 three-card 21s, one card stranded |
| the streak rule itself (hypothetical: chains pay nothing) | 8,600 | −7,050 | 17 clears, 4 A+T, 7-7-7, one five-card 21 — points move from *when* to *what* |

### The five-card trade-off (`fiveCard21Sweep`: best game with exactly *f* five-card 21s)

| five-card 21s | best score | clears | cards not scored |
|---:|---:|---:|---:|
| 0 | **15,650** | 18 | 1 |
| 1 | 15,600 | 17 | 3 |
| 2 | 14,400 | 15 | 6 |
| 3 | 13,450 | 13 | 11 |
| 4 | 12,250 | 11 | 12 (needs both STAYs) |
| 5 | infeasible in a bust-free game; 9,900 with two deliberate T-T-T busts, and 9,900 even if any card could vanish | | |

Five five-card hands *of any kind* are likewise impossible without busts (`extras.fiveHandsAnyKindX5`): the phase-11
"at most 5" was a pip bound; the exact answer for a bust-free game is **4** (`extras.maxFiveCardHands`, best score with
four: 12,250).

## 3. Method in detail

**Enumeration** (`scripts/dreamDeck.ts groups`). Every rank sequence, bounded by the deck's copies, is dealt into an
empty lane through the generated column table (`getColumnTable(GAME_RULES)`): a sequence that clears records a
*clear group* (multiset, kind, base points from the table, hard pips, aces, tens, and the order as a legality witness),
one that busts records a *bust group*, and every intermediate state records a *non-clearing lane content*. Result:
**501 clear groups** (1 A+T, 16 three-card 21s — ten hard no-ace triples, T-T-A, five soft — 49 four-card 21s, 7-7-7,
351 five-card hands under 21, 83 five-card 21s), **513 non-clearing contents**, **1,097 bust groups**. The test
re-derives all three sets by brute force over *actual cards* through `evaluateColumn` (no table) and finds them equal.

**Integer programme** (`scripts/dreamDeck.py`). Variables x_g (uses of clear group g), d_h (dump lanes with content h),
b_k (deliberate busts of bust group k; 0 outside variant d), S ∈ {0,1,2} STAYs, k4 and binaries r1, r2, r3 for the chain
decomposition, p for Perfect. Constraints: per rank Σ n_{g,r} x_g + Σ n_{h,r} d_h + Σ n_{k,r} b_k = deck_r (10 rows);
Σ d_h ≤ 4 + S; Σ x_g = 4 k4 + 3 r3 + 2 r2 + r1 with r1 + r2 + r3 ≤ 1; in variant d, Σ b_k + 2p ≤ 2. Objective
Σ base_g x_g + 1,750 k4 + 750 r3 + 250 r2 + 1,000 p. Structure ranks use indicator binaries y_{k,m} = [kind k is used m
times] and a no-good cut per structure already listed. All 29 ILPs (6 variants, the six-step five-card sweep, 3
structure ranks, 14 extra facts) solve with `mip_rel_gap = 0` (proved optimal); the slowest took 3.0 s.

**Witness** (`scripts/dreamDeck.ts witness`). The plan's groups are arranged into chains of four (the remainder last).
Each chain is a *build* phase — every group's cards except its last, in the group's legal order, into its own lane — and a
*fire* phase — the four closing cards back to back. Dump contents that need a STAY are built first and emptied by a STAY
when the lane is next needed; the remaining dump contents go into the empty lanes after the last clear. The game is then
replayed through `compactApply` (with the STEP outcome checked card by card: no unplanned clear or bust) and,
independently, through `gameEngine.applyCard` with `PLAY` / `HOLD_AND_PLAY` moves. Every real-game variant (a–f)
reproduces its ILP optimum on both engines, card for card.

## 4. The dream game, card by card

Order (T = any ten-value card): `AAAA TTTT 29 29 29 38 TTTT 38 38 38 444 TTT9 47 56 56 56 TTTT 56 77 T7 2`

Replayed by `npx tsx scripts/dreamDeck.ts witness` — `compactApply`: 15,650 · 52 cards · 0 busts · 18 clears · base
7,400 · streak 7,250 · Perfect 1,000; `gameEngine.applyCard`: identical, including every row below.

| # | card | lane | action | lane after | points | streak |
|---:|:---:|:---:|---|---|---:|---:|
| 1 | A | L1 | PLAY L1 | A |  | 0 |
| 2 | A | L2 | PLAY L2 | A |  | 0 |
| 3 | A | L3 | PLAY L3 | A |  | 0 |
| 4 | A | L4 | PLAY L4 | A |  | 0 |
| 5 | 10 | L1 | PLAY L1 | CLEAR A-T | 400 | 1 |
| 6 | 10 | L2 | PLAY L2 | CLEAR A-T | 650 | 2 |
| 7 | 10 | L3 | PLAY L3 | CLEAR A-T | 900 | 3 |
| 8 | 10 | L4 | PLAY L4 | CLEAR A-T | 1,400 | 4 |
| 9 | 2 | L1 | PLAY L1 | 2 |  | 0 |
| 10 | 9 | L1 | PLAY L1 | 2-9 |  | 0 |
| 11 | 2 | L2 | PLAY L2 | 2 |  | 0 |
| 12 | 9 | L2 | PLAY L2 | 2-9 |  | 0 |
| 13 | 2 | L3 | PLAY L3 | 2 |  | 0 |
| 14 | 9 | L3 | PLAY L3 | 2-9 |  | 0 |
| 15 | 3 | L4 | PLAY L4 | 3 |  | 0 |
| 16 | 8 | L4 | PLAY L4 | 3-8 |  | 0 |
| 17 | 10 | L1 | PLAY L1 | CLEAR 2-9-T | 400 | 1 |
| 18 | 10 | L2 | PLAY L2 | CLEAR 2-9-T | 650 | 2 |
| 19 | 10 | L3 | PLAY L3 | CLEAR 2-9-T | 900 | 3 |
| 20 | 10 | L4 | PLAY L4 | CLEAR 3-8-T | 1,400 | 4 |
| 21 | 3 | L1 | PLAY L1 | 3 |  | 0 |
| 22 | 8 | L1 | PLAY L1 | 3-8 |  | 0 |
| 23 | 3 | L2 | PLAY L2 | 3 |  | 0 |
| 24 | 8 | L2 | PLAY L2 | 3-8 |  | 0 |
| 25 | 3 | L3 | PLAY L3 | 3 |  | 0 |
| 26 | 8 | L3 | PLAY L3 | 3-8 |  | 0 |
| 27 | 4 | L4 | PLAY L4 | 4 |  | 0 |
| 28 | 4 | L4 | PLAY L4 | 4-4 |  | 0 |
| 29 | 4 | L4 | PLAY L4 | 4-4-4 |  | 0 |
| 30 | 10 | L1 | PLAY L1 | CLEAR 3-8-T | 400 | 1 |
| 31 | 10 | L2 | PLAY L2 | CLEAR 3-8-T | 650 | 2 |
| 32 | 10 | L3 | PLAY L3 | CLEAR 3-8-T | 900 | 3 |
| 33 | 9 | L4 | PLAY L4 | CLEAR 4-4-4-9 | 1,400 | 4 |
| 34 | 4 | L1 | PLAY L1 | 4 |  | 0 |
| 35 | 7 | L1 | PLAY L1 | 4-7 |  | 0 |
| 36 | 5 | L2 | PLAY L2 | 5 |  | 0 |
| 37 | 6 | L2 | PLAY L2 | 5-6 |  | 0 |
| 38 | 5 | L3 | PLAY L3 | 5 |  | 0 |
| 39 | 6 | L3 | PLAY L3 | 5-6 |  | 0 |
| 40 | 5 | L4 | PLAY L4 | 5 |  | 0 |
| 41 | 6 | L4 | PLAY L4 | 5-6 |  | 0 |
| 42 | 10 | L1 | PLAY L1 | CLEAR 4-7-T | 400 | 1 |
| 43 | 10 | L2 | PLAY L2 | CLEAR 5-6-T | 650 | 2 |
| 44 | 10 | L3 | PLAY L3 | CLEAR 5-6-T | 900 | 3 |
| 45 | 10 | L4 | PLAY L4 | CLEAR 5-6-T | 1,400 | 4 |
| 46 | 5 | L1 | PLAY L1 | 5 |  | 0 |
| 47 | 6 | L1 | PLAY L1 | 5-6 |  | 0 |
| 48 | 7 | L2 | PLAY L2 | 7 |  | 0 |
| 49 | 7 | L2 | PLAY L2 | 7-7 |  | 0 |
| 50 | 10 | L1 | PLAY L1 | CLEAR 5-6-T | 400 | 1 |
| 51 | 7 | L2 | PLAY L2 | CLEAR 7-7-7 | 850 | 2 |
| 52 | 2 | L1 | PLAY L1 | 2 | 1,000 | 0 |

Running total after card 8: 3,350 · 20: 6,700 · 33: 10,050 · 45: 13,400 · 51: 14,650 · 52: 15,650 (Perfect).

## 5. What this teaches

- **The streak is almost half the game.** 7,250 of the 15,650 points are chain bonuses; a chain of four pays 1,750,
  more than the base value of its four 21s (1,600). Without the streak rule the best possible game would be 8,600.
  Everything in the dream game is arranged so that clears come in fours: build four lanes, fire four cards.
- **Count clears, not cards.** The ceiling is 18 clears (19 would need 53 cards) and the optimum reaches it by
  *stranding a card on purpose*: the 52nd card, a 2, sits unscored. Scoring all 52 (variant c) is worth 250 points
  *less* because it forces 17 clears and an 800-point five-card hand instead of 18 clears.
- **A + ten is the most valuable hand per card in the game.** It is the only 2-card clear (400 + its share of the chain
  for two cards), and it is capped at four by the aces. Taking it away costs 450 — more than 7-7-7 (200) or the
  4-card 21 (50).
- **The tens dictate the shape.** Sixteen tens must be scored (a dumped ten needs a lane; a lane holds at most two,
  T-T). A clear holds at most one ten unless it is T-T-A, and the aces are better spent on A+T — so 16 of the 18 clears
  contain exactly one ten, and only two clears (7-7-7 and 4-4-4-9) are ten-free. Every 400-point 3-card 21 in the dream
  game is "ten + a pair adding to 11": 2-9, 3-8, 4-7, 5-6.
- **Five-card 21s do not pay.** A five-card 21 is worth 1,000, but it spends two extra cards of small denominations and
  costs a clear somewhere else: the best game with one has 15,600, with two 14,400, with three 13,450, with four 12,250,
  and five cannot fit without busting. At most four five-card hands of any kind fit a bust-free game.
- **STAYs and busts are useless when you control the deck.** The optimum needs no STAY (one stranded card fits in a
  lane), and any bust costs the 1,000 Perfect bonus plus at least a lane's cards; no bust game can exceed 14,650.
- **7-7-7 fits exactly once** because the fourth 7 closes 4-7-T; the 4-card 21 4-4-4-9 exists to make the pip
  arithmetic come out to a single stranded 2 (with 18 clears the stranded cards must total exactly 2 pips).
- **Scale of the gap to reality.** The production engine averages 8,814 on the VALIDATION set and the best recorded
  human game is 11,000 (`regressions/human/human-11000.json`); the dream game is 15,650 — 1.8× the engine's average and
  42 % above the human record — and even perfect foresight on a random deck cannot reach it, because the random deck
  does not deal the right cards in the right order.

## 6. Files

- `scripts/dreamDeck.ts` — enumeration (`groups`), witness construction and both replays (`witness`); functions exported for the test.
- `scripts/dreamDeck.py` — the integer programme (all variants, structure ranks, five-card sweep, extra facts); `--quick` for the test.
- `src/tests/dreamDeck.test.ts` — 17 tests (see the table at the top).
- `sim-results/dream/dream-deck.json` — every solution (groups, dumps, per-rank accounting, solve times, MIP gap/nodes) and every witness (order, moves, both engines' per-card rows).
