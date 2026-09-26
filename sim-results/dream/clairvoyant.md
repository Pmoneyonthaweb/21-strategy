# The perfect-foresight ceiling on random decks (VALIDATION 470,000–470,096)

**Question.** How much could *any* strategy gain from better prediction? Upper bound: a player who knows the
whole card order in advance but cannot change it (the "clairvoyant"). This note gives that bound on the very
decks the engines were benchmarked on (`sim-results/tournament/final-1000.json`, game *g* = deck 470,000 + *g*),
the per-deck gap to the production engine, and what the perfect-information games look like.

**Headline.** On 97 decks the clairvoyant averages **13,148** (median 13,150, min 11,900, max 14,050; s.e. 52)
against **8,790** for the production engine p4open (8,798 for `optimal`). Perfect information is worth
**4,358 points per deck** (median 4,100, P90 5,500, never below 2,250); the engine never reaches the clairvoyant
score on any deck. **87 % of that gap is chain structure, not more clears**: the clairvoyant scores about
15.6 lanes per deck vs the engine's 14.3, but earns 5,296 streak points per deck (2.56 four-chains) against
the engine's 1,508 (0.14 four-chains, 2.3 two-chains).

---

## 1. Method (`scripts/clairvoyant.ts`)

* Exact layered forward dynamic programme over the known order, one layer per card. State = the four lane codes
  (sorted, so lane order does not matter) + STAYs left + streak (+ busts with `--busts`). The streak is part of
  the state because the streak table (+250 / +500 / +1,000) depends on it.
* **No deliberate busts** (default): a bust move is never taken, so every surviving line places all 52 cards
  without losing a life and therefore collects the +1,000 Perfect bonus. A state with no bust-free move dies (it is
  not a bust-free line). `--busts` lifts this (see §5).
* **STAY enumeration: exhaustive** (`enumerateMoves` mode 1, `--holds 1`, now the script's default). Every STAY is
  explored (STAY lane h and play into h, or into any other non-empty lane, whether or not an empty lane exists).
  The faster mode 3 (`--holds 3`) drops "STAY h, play elsewhere" and every STAY while an empty lane exists. Those
  moves can be mirrored by "play now, STAY h later", so mode 3 never changes the maximum score nor the chain /
  five-card statistics of the canonical line — but "later" may never come: at the last cards the dropped moves
  can throw away cards that would otherwise be left in a lane, so the cards-left / STAY fields of the tie-break
  are exact only in mode 1. The whole sample was solved in both modes (§4 item 3): identical score, chains 4/3/2,
  five-card 21s and five-card hands on 97 / 97 decks; the canonical line differs on 2 decks, in cards left / STAYs
  only (470,007: 2 → 1 card left; 470,070: 3 → 1 card left, 1 → 2 STAYs). **All numbers in this note are mode-1
  numbers.** (An earlier version of this note reported the mode-3 line space — mean cards left 0.918, both STAYs
  used on 92 / 97 — and wrongly called it the tie-break optimum; scores and chain statistics were unaffected.)
* **Line statistics by value packing.** The DP maximises
  `value = (score/50)·1e13 + chains4·1e11 + n521·1e9 + chains3·1e7 + chains2·1e5 + n5·1e3 + (20 − cardsLeft)·10 + (2 − STAYs)`.
  So among all maximum-score lines ONE canonical line is described: the one with the most 4-chains, then most
  five-card 21s, then most 3-chains, then most 2-chains, then most five-card hands, then fewest cards left in
  lanes, then fewest STAYs (the argmax over *all* lines only in STAY mode 1, see the previous bullet). The packing can never change the argmax on score: every score step is a multiple of
  50 (all table points, streak bonuses and the perfect bonus are checked at start-up), so different scores differ
  by ≥ 1e13 in the value, while each counter increments at most once per placed card (≤ 52 < 100 per two-digit
  field, cards left ≤ 16 < 20, STAYs ≤ 2) so the secondary part is < 1e13 by construction. Largest possible value
  15,400/50·1e13 + 1e13 ≈ 3.1e15 < 2^53; run-time checks guard both bounds and every unpacked field.
* A "chain of k" is a maximal run of exactly k consecutive clearing cards (a run closes on the first non-clearing
  placement or at the end of the deck), the same notion as the tournament records' `chains2/3/4`.
* Per deck the script reports best score, chains 4/3/2, five-card 21s, five-card hands, STAYs used, cards left in
  lanes at the end, largest DP layer, states expanded and wall time; `--out` writes rows + summary, `--resume`
  skips solved decks, `--max-minutes` stops starting new decks, `--policy none|v1|v2` (default none),
  `--compare <tournament.json> --engines a,b` pairs the solved decks with the engines' scores and records.
* Speed: typed-array open-addressing hash table per layer + sort network instead of `Map` + `Array.sort`
  (the old script's exact numbers are reproduced 3× faster, §4).

## 2. Commands (all single-threaded, run in this order)

```
# timing, 3 decks in STAY mode 3 and in the exhaustive mode 1
npx tsx scripts/clairvoyant.ts --set validation --start 470000 --games 3 --holds 3 --out <scratch>/time3-holds3.json   # 117 s wall
npx tsx scripts/clairvoyant.ts --set validation --start 470000 --games 3 --holds 1 --out <scratch>/time3-holds1.json   # 181 s wall
# old behaviour (decks 0–2 with the v1 policy, as the unmodified script ran them)
npx tsx scripts/clairvoyant.ts --set validation --start 0 --games 3 --holds 1 --policy v1 --out <scratch>/regress0-holds1-v1.json   # 54 s
# first batch, STAY mode 3: as many decks from 470,000 upward as fit in 35 minutes -> 97 decks
# (kept as <scratch>/clairvoyant-470000-holds3.json; used only for the mode comparison of §4 item 3)
npx tsx scripts/clairvoyant.ts --set validation --start 470000 --games 1000 --holds 3 --resume --max-minutes 35 --out <scratch>/clairvoyant-470000-holds3.json
# THE batch reported here: exhaustive STAY mode 1, the same 97 decks, five --resume chunks of <= 10 min (3,038 s wall in all)
for i in 1 2 3 4 5; do npx tsx scripts/clairvoyant.ts --set validation --start 470000 --games 97 --holds 1 --resume --max-minutes 10 --out sim-results/dream/clairvoyant-470000.json; done
# pairing with the tournament engines
npx tsx scripts/clairvoyant.ts --out sim-results/dream/clairvoyant-470000.json --compare sim-results/tournament/final-1000.json --engines p4open,optimal,p4,p4safe
# bust-allowed variant on cheap decks (one deck per call, appended with --resume; STAY mode 3, see §5)
npx tsx scripts/clairvoyant.ts --set validation --start 470001 --games 1 --holds 3 --busts --resume --out <scratch>/busts.json
```

Timing of the 3 decks 470,000–470,002: mode 3 **54.5 s, 2.7 s, 59.5 s** (peak layers 4,574,563 / 1,150,418 /
4,019,341 states), mode 1 **81.9 s, 3.2 s, 83.8 s** (4,580,763 / 1,151,811 / 4,024,210). The mode-3 batch solved
97 decks in 2,221 s of solver time (mean 22.9 s, median 16.7 s, max 78.3 s). The mode-1 batch that this note
reports solved the same **97 decks in 3,037 s of solver time** (chunks of 606 / 601 / 604 / 635 / 592 s wall):
mean 31.3 s, median 20.6 s, max 119.2 s (deck 470,025) per deck — 1.37× mode 3 in total, 0.92–1.61× per deck
(median 1.31×); median peak layer 1.77M states, largest 5,363,097 (deck 470,029; mode 1 visits 0.02–1.9 % more
states per layer than mode 3); 2.30 · 10^9 states expanded in all.

## 3. Results

### 3.1 The ceiling (97 decks, no busts) — `--compare` output

| | mean | median | min | P10 | P90 | max | s.e. of mean |
|---|---|---|---|---|---|---|---|
| Clairvoyant | **13,147.9** | 13,150 | 11,900 | 12,500 | 14,000 | 14,050 | 52 |

Score histogram (score: decks): 11900:1 12050:1 12250:1 12300:4 12400:2 12500:2 12550:1 12600:3 12650:5 12700:3
12750:1 12800:4 12850:1 12900:4 12950:2 13000:3 13050:6 13100:4 13150:1 13200:4 13250:4 13300:6 13400:5 13450:2
13500:6 13550:3 13650:1 13700:3 13750:1 13800:2 13950:1 14000:8 14050:2. The absolute maximum of any game (order AND
placements chosen freely) is 15,650 — 18 clears with one card stranded (`dream-deck.md`); scoring all 52 cards caps a
game at 15,400 (17 clears: 14 · 400 + 600 + 400 + 800 + 1,000 perfect + 4 · 1,750). No deck in the sample allows more
than 14,050 even with perfect foresight of its order.

### 3.2 What perfect information is worth per deck (clairvoyant − engine, same 97 decks)

| engine | engine mean | median | gap mean | gap median | gap P10 / P25 / P75 / P90 | gap min / max | engine = clairvoyant | engine / clairvoyant |
|---|---|---|---|---|---|---|---|---|
| **p4open** (production "optimal-7") | 8,790.2 | 9,050 | **4,357.7** (s.e. 143) | 4,100 | 2,900 / 3,400 / 5,000 / 5,500 | 2,250 / 11,050 | 0 / 97 | 0.669 |
| optimal (previous build, no-bust rule) | 8,797.9 | 9,100 | 4,350.0 (s.e. 149) | 4,100 | 2,900 / 3,400 / 4,950 / 5,500 | 2,250 / 11,050 | 0 / 97 | 0.669 |
| p4 | 8,721.6 | 9,050 | 4,426.3 | 4,150 | – / – / – / 6,350 | 2,250 / 11,050 | 0 / 97 | 0.663 |
| p4safe | 8,675.3 | 9,050 | 4,472.7 | 4,100 | – / – / – / 6,500 | 2,250 / 11,050 | 0 / 97 | 0.660 |

(p4open's mean on all 1,000 benchmark decks is 8,814.0; on this 97-deck prefix it is 8,790.2, so the prefix is
representative to within 24 points.) 26 of 97 decks have a gap ≥ 5,000; 13 have a gap ≤ 3,000. The gap is much
larger on the decks where the engine busts: p4open with 0 busts (75 decks) trails by 3,851 on average, with 1 bust
(7) by 5,650, with 2 busts (12) by 5,708, with 3 busts (3) by 8,600. The biggest gap (11,050) is deck 470,093:
clairvoyant 13,300 vs p4open 2,250 (game lost to three busts); the smallest (2,250) is deck 470,035: 12,300 vs 10,050.

### 3.3 Where the gap comes from — score decomposition (means per deck)

Every score is `perfect + streak points + base clears`; for the engine the identity was checked against the
records on every deck, for the clairvoyant the streak points follow exactly from the chain counts
(1,750 per 4-chain, 750 per 3-chain, 250 per 2-chain) and the perfect bonus is always earned.

| | score | perfect | streak points | base (clears) | clears / deck | 4-chains | 3-chains | 2-chains | five-card 21s | five-card | STAYs | busts | cards left / stranded |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Clairvoyant | 13,147.9 | 1,000 | **5,296.4** | 6,851.5 | ≈ 15.6 | **2.557** | 0.866 | 0.691 | 0.660 | 0.515 | 1.959 | 0 | 0.887 |
| p4open | 8,790.2 | 773.2 | **1,507.7** | 6,509.3 | 14.32 | **0.144** | 0.907 | 2.299 | 0.691 | 0.897 | 1.784 | 0.412 | 2.722 |
| optimal | 8,797.9 | 804.1 | 1,494.8 | 6,499.0 | 14.34 | 0.144 | 0.845 | 2.433 | 0.711 | 0.814 | 1.773 | 0.278 | 3.113 |
| gap p4open | 4,357.7 | 226.8 | **3,788.7 (87 %)** | 342.3 (8 %) | | | | | | | | | |

(Clairvoyant clears per deck are inferred as (base − 600·n521 − 400·n5)/400; a 7-7-7 would count as 1.5.)
So the clairvoyant does **not** win by clearing many more lanes (≈ 15.6 vs 14.3 — the pip budget of 340 caps
everyone near 16–17 clears) but by arranging the same clears into runs of four: 2.56 four-chains per deck, worth
4,475 streak points, where the engine gets 0.14 four-chains and mostly 2-chains. The engine's 0.41 busts per
deck cost it 227 points of perfect bonus and the associated stranded cards; the remaining 342 points are extra
clears.

### 3.4 What the perfect-information games look like (canonical lines, 97 decks)

* **4-chains:** 1 deck with one, 41 decks with two, 55 decks with three, none with four (a fourth 4-chain would
  need 16 chained clears; the tie-break prefers more 4-chains, so no max-score line on these decks has four).
* **3-chains:** 0 / 1 / 2 / 3 on 39 / 33 / 24 / 1 decks. **2-chains:** 0 / 1 / 2 / 3 on 42 / 44 / 10 / 1 decks.
* **Five-card 21s:** 0 / 1 / 2 on 47 / 36 / 14 decks (mean 0.66). **Five-card hands (800):** 0 / 1 / 2 on
  52 / 40 / 5 decks (0.52). Together 1.17 five-card hands per deck; the engine plays 1.59.
* **STAYs:** both STAYs used on 93 decks, one on 4 (470,027, 470,046, 470,053, 470,087), none on 0 (mean 1.959).
  With foresight a STAY is a free way to dump the cards that do not fit a 21 — it is almost always worth taking.
* **Cards left in lanes at the end:** 0 on 52 decks, 1 on 24, 2 on 10, 3 on 6, 4 on 2, 5 on 2, 6 on 1
  (mean 0.887). The canonical line never SCORES all 52 cards (0 / 97): the "full clear" (15 hard 21s + A+T + one
  five-card 14, no STAY) is not what maximises the score — throwing a few cards away with the STAYs to line up
  4-chains is worth more. (Caveat: this is the canonical line; an equal-score full clear could exist on some deck
  and lose the tie-break on chain counts. The engine records show 0 / 97 games with all 52 cards scored as well.)
* Typical best line: 13,150 points = 1,000 perfect + three 4-chains (5,250) + a couple of shorter runs and
  isolated clears, ≈ 15–17 clears in total, both STAYs used, 0–2 cards left over.

## 4. Sanity checks (all passed)

1. **Clairvoyant ≥ engine on every deck**, for all four engines (`--compare` prints `sanity … OK`; 0 violations
   of 4 × 97 pairs). Smallest margin 2,250 (deck 470,035: clairvoyant 12,300, every engine 10,050).
2. **Score ≥ what the line's own statistics imply** (`impliedMin` = chains4·3,350 + chains3·1,950 + chains2·1,050
   + 600·n521 + 400·n5 + 1,000 perfect): enforced by the script for every deck (it throws otherwise); 0 violations
   on 97 decks. Equality holds on 19 of the 97 decks (470,016, 470,017, 470,020, 470,021, 470,026, 470,027,
   470,033, 470,043, 470,047, 470,055, 470,056, 470,058, 470,064, 470,068, 470,083, 470,084, 470,085, 470,087,
   470,092; `scoreEqualsImpliedMin` in the JSON summary): there every clear of the canonical line — five-card hands
   included — sits inside a chain of ≥ 2 and none is a 7-7-7 (e.g. 470,027: 3 · 3,350 + 2 · 1,050 + 600 + 1,000 =
   13,750 = score). On the other 78 decks the line also has clears outside any chain (or a 7-7-7). (An earlier
   version of this note wrongly stated that equality never occurs.)
3. **STAY mode 1 (exhaustive, reported) vs mode 3 on all 97 decks** (`clairvoyant-470000.json` vs the mode-3 batch
   `<scratch>/clairvoyant-470000-holds3.json`, compared row by row with `<scratch>/diff_modes.py`): identical
   `packed` value on 95 / 97 decks; identical score, chains 4/3/2, five-card 21s and five-card hands on **97 / 97**;
   on 2 decks mode 1 finds a max-score line with the same chain statistics but fewer cards left — 470,007: 2 → 1
   card left (2 STAYs in both modes), 470,070: 3 → 1 card left with 1 → 2 STAYs. So the mode-3 dominance argument
   holds for the score and the chain structure but not for the last two tie-break fields (a STAY that mode 3 drops
   can, at the last cards, throw away cards that the mode-3 line has to leave in a lane), which is why the reported
   run uses mode 1. Mode 1 visits 0.02–1.9 % more states per layer and costs 1.37× the time in total (0.92–1.61× per
   deck). The earlier 8-deck check (470,000–470,002 and the five cheap decks of §5) had found both modes identical —
   all 8 of those decks happen to end with the same line in either mode, so that check could not reveal the difference.
4. **Old behaviour reproduced.** The unmodified script on VALIDATION decks 0–2 with the v1 policy printed deck 0 =
   12,900, mean 13,300, max 13,550, v1 mean 8,266.7, gap mean 5,033.3 / median 5,050 / p90 5,800 (2 m 43 s). The
   new script with `--start 0 --games 3 --holds 1 --policy v1` prints exactly the same numbers in 54 s.
5. **Deck identity.** `shuffledDeckIndices(createRng(deriveSeed(2,000,001, i)))` is byte-identical to
   `engines.deckOf(2,000,001, i)` for i = 470,000, 470,001, 470,002, 470,999 (checked in a one-off script), and
   the tournament records' per-game score equals its `scores[g]` on every paired game (checked in `--compare`).
6. **Packing bound.** Every counter fits its field (checked on every unpacked value), all point values are
   multiples of 50 (checked at start-up), the largest value is < 2^53 (checked at every terminal).
7. **Known facts respected:** no line exceeds 15,400 (max seen 14,050); no run of more than 4 clears was ever
   produced (the script throws on a 5-run); no line has more than 3 four-chains (at most 18 clears are possible in any game).

## 5. The no-bust assumption, measured (`--busts`)

The DP never busts deliberately. A bust throws a lane away like a third STAY, at the cost of a life, the +1,000
Perfect bonus and the streak — so the bust-allowed ceiling can only be higher when the extra "free dump" buys more
than 1,000 points of chain structure. The bust-allowed DP has a 9.5–16× larger peak layer and costs 27–40× the time on the decks tried, so it was run on
the cheapest decks only. Both columns were run in STAY mode 3 (`--holds 3`); the scores are exact in either mode
(§4 item 3), but the STAY / cards-left fields of the lines below are mode-3 values:

| deck | no-bust ceiling | bust-allowed ceiling | gain | bust-allowed canonical line | time |
|---|---|---|---|---|---|
| 470,001 | 12,300 | 12,300 | **0** | 3/0/1 chains, 2 five-card 21s, 2 STAYs, 0 left — a line that busts once (no perfect bonus) and ties the no-bust line | 79.5 s (peak layer 10,878,941 vs 1,150,418) |
| 470,052 | 12,250 | 12,250 | **0** | same line as no-bust (2/1/0, one five-card 21, one five-card, 2 STAYs, 0 left) | 99.9 s (8,077,307 vs 591,365) |
| 470,034 | 12,900 | 12,900 | **0** | same line (3/0/1, 0 five-card 21s, 1 five-card, 2 STAYs, 0 left) | 74.1 s (8,621,579 vs 836,961) |
| 470,042 | 13,700 | 13,700 | **0** | same line (3/0/1, 1 five-card 21, 2 STAYs, 1 left) | 89.7 s (8,191,033 vs 500,493) |
| 470,024 | 12,300 | 12,300 | **0** | same line (2/1/1, 1 five-card, 2 STAYs, 0 left) | 96.9 s (7,357,309 vs 585,349) |
| 470,089 | 12,550 | 12,550 | **0** | same line (2/1/2, 1 five-card, 2 STAYs, 1 left) | 119.2 s (9,502,381 vs 826,610) |

On deck 470,001 the bust-allowed optimum equals the no-bust optimum; the canonical line changes (the tie-break
prefers the 3-four-chain line that busts once and forgoes the perfect bonus, same score), which shows that
"bust as a third dump" and "keep the perfect bonus" are worth about the same there. On the other five decks the bust-allowed DP returns the same score AND the same canonical line. **6 / 6 decks: allowing deliberate busts adds 0 points.** These are the cheapest decks (small state spaces), so this is evidence, not proof, that the no-bust ceiling is the true ceiling; the bust-allowed run has a 9.5–16× larger peak layer and costs 27–40× the time (scratch file `busts.json`, one deck per call, `--busts --resume`).

## 6. Honest limitations

* **No deliberate busts in the main DP.** §5 measures it on six cheap decks only (gain 0 on all six); on hard decks the
  bust-allowed ceiling could be a little higher than the numbers in §3. Every number above is therefore a valid
  lower bound on the true perfect-information ceiling, and an upper bound on any real strategy that never busts
  deliberately. (Every one of the 97 decks has at least one bust-free line – no deck came back unsolved – so the bound is never an artefact of a forced bust.)
* **Sample size.** 97 decks: s.e. 52 on the ceiling, 143 on the gap. The 470,000–470,096 prefix is representative
  of the 1,000-deck benchmark (p4open 8,790 here vs 8,814 overall). The "how many 4-chains" histogram is what
  97 decks allow; the qualitative picture (2–3 four-chains on every deck, both STAYs used, ~15.6 clears) is stable
  across the sample.
* **One canonical line per deck.** The statistics describe the tie-broken line; other max-score lines exist (e.g.
  with fewer 4-chains and more 3-chains). Counts such as "0 / 97 lines score all 52 cards" are properties of the
  canonical line, not proofs about every max-score line. The cards-left and STAY fields are the exact tie-break
  optimum only because the reported run uses the exhaustive STAY mode 1 (§4 item 3); a `--holds 3` run reports
  the optimum of a smaller line space for those two fields (the script now prints a note when it does).
* **What the bound means.** The clairvoyant knows the exact order; a real player only knows the remaining
  multiset. The 4,358-point gap is the value of *perfect* prediction, not an amount a better predictor can
  actually collect. It says where the value lies (chains of four, ~3,800 of the 4,358), not that it is reachable.
* Rules as configured in `src/config/gameRules.ts` (streak table 0/250/500/1,000, highest award only, perfect
  bonus with STAYs allowed). The README's older 8,420 bound was computed with the streak bonus at 0.

## Appendix — per-deck results (`--compare` table)

c4/c3/c2 = chains of 4/3/2 in the canonical clairvoyant line; 5c21 = five-card 21s; left = cards left in lanes;
layer = largest DP layer (states); s = solver seconds. All from the STAY-mode-1 run.

| deck | clairvoyant | p4open | optimal | p4 | p4safe | c4/c3/c2 | 5c21 | STAYs | left | layer | s |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 470000 | 13450 | 9550 | 9550 | 9550 | 9550 | 3/0/0 | 2 | 2 | 1 | 4,580,763 | 81.9 |
| 470001 | 12300 | 8350 | 8350 | 8350 | 8350 | 2/1/1 | 0 | 2 | 0 | 1,151,811 | 3.2 |
| 470002 | 13050 | 10500 | 10550 | 10500 | 10500 | 2/2/1 | 0 | 2 | 0 | 4,024,210 | 83.8 |
| 470003 | 13250 | 9100 | 9100 | 9100 | 9100 | 3/0/0 | 1 | 2 | 0 | 1,052,520 | 10.7 |
| 470004 | 13500 | 9100 | 8600 | 9100 | 9100 | 3/0/1 | 1 | 2 | 0 | 1,132,167 | 9.2 |
| 470005 | 12650 | 9750 | 9750 | 9550 | 9550 | 3/0/0 | 0 | 2 | 3 | 1,768,388 | 13.6 |
| 470006 | 13000 | 9300 | 9300 | 9300 | 9300 | 2/2/0 | 0 | 2 | 0 | 710,144 | 4.7 |
| 470007 | 13100 | 7900 | 6150 | 7900 | 6150 | 3/0/1 | 0 | 2 | 1 | 1,455,701 | 26.9 |
| 470008 | 13050 | 8350 | 8350 | 8350 | 8350 | 3/0/0 | 2 | 2 | 5 | 4,119,713 | 101.9 |
| 470009 | 12400 | 8900 | 8900 | 8900 | 8900 | 2/2/0 | 0 | 2 | 2 | 1,957,001 | 32.3 |
| 470010 | 12050 | 9550 | 9550 | 9550 | 9550 | 2/1/0 | 0 | 2 | 0 | 1,021,493 | 3.3 |
| 470011 | 13050 | 9900 | 9900 | 9900 | 9900 | 3/0/0 | 2 | 2 | 2 | 2,899,281 | 86.1 |
| 470012 | 13950 | 9050 | 9050 | 9050 | 9050 | 3/0/2 | 1 | 2 | 0 | 1,123,676 | 15.3 |
| 470013 | 13100 | 6050 | 5250 | 6050 | 5250 | 3/0/1 | 1 | 2 | 1 | 2,444,269 | 35.1 |
| 470014 | 13400 | 9500 | 9500 | 9500 | 9500 | 3/1/0 | 0 | 2 | 0 | 1,341,569 | 17.7 |
| 470015 | 13500 | 8900 | 8900 | 8900 | 8900 | 3/0/1 | 1 | 2 | 0 | 1,297,875 | 20.7 |
| 470016 | 13550 | 8600 | 8600 | 9200 | 9200 | 3/0/2 | 0 | 2 | 1 | 2,104,034 | 18.9 |
| 470017 | 14000 | 8500 | 9100 | 7250 | 8500 | 3/1/0 | 1 | 2 | 2 | 2,017,748 | 30.0 |
| 470018 | 12800 | 7500 | 7650 | 7500 | 7500 | 2/2/0 | 0 | 2 | 0 | 698,689 | 10.1 |
| 470019 | 13500 | 9150 | 9000 | 9150 | 9400 | 3/0/1 | 1 | 2 | 0 | 1,827,673 | 17.3 |
| 470020 | 13050 | 9700 | 9700 | 9700 | 9700 | 2/2/1 | 0 | 2 | 0 | 822,693 | 8.6 |
| 470021 | 13400 | 8250 | 8250 | 8250 | 8250 | 3/1/0 | 0 | 2 | 0 | 2,577,104 | 13.3 |
| 470022 | 13200 | 8350 | 7750 | 8350 | 7750 | 2/2/0 | 0 | 2 | 0 | 3,623,413 | 68.3 |
| 470023 | 13300 | 8300 | 8300 | 8300 | 8300 | 3/0/1 | 0 | 2 | 1 | 1,786,996 | 27.9 |
| 470024 | 12300 | 7600 | 7450 | 7600 | 7450 | 2/1/1 | 0 | 2 | 0 | 596,389 | 4.3 |
| 470025 | 12650 | 8050 | 8050 | 8050 | 8050 | 3/0/0 | 0 | 2 | 3 | 4,625,284 | 119.2 |
| 470026 | 12900 | 9950 | 9950 | 9950 | 9950 | 3/0/1 | 0 | 2 | 2 | 2,340,921 | 26.9 |
| 470027 | 13750 | 9350 | 9350 | 9350 | 9350 | 3/0/2 | 1 | 1 | 0 | 1,500,702 | 27.1 |
| 470028 | 13250 | 8350 | 9100 | 6550 | 6550 | 3/0/0 | 2 | 2 | 5 | 4,940,263 | 78.9 |
| 470029 | 12600 | 8850 | 8850 | 8850 | 8850 | 2/2/0 | 1 | 2 | 3 | 5,363,097 | 114.0 |
| 470030 | 13300 | 9900 | 9900 | 9900 | 9900 | 3/0/1 | 1 | 2 | 4 | 2,228,990 | 37.9 |
| 470031 | 13050 | 8050 | 10300 | 7700 | 7700 | 2/2/1 | 0 | 2 | 0 | 1,609,361 | 10.0 |
| 470032 | 13000 | 8600 | 8600 | 8600 | 8600 | 2/2/0 | 1 | 2 | 1 | 2,085,353 | 47.3 |
| 470033 | 14050 | 8750 | 8750 | 8750 | 8750 | 3/1/1 | 0 | 2 | 0 | 1,138,489 | 13.1 |
| 470034 | 12900 | 9350 | 8050 | 9350 | 9350 | 3/0/1 | 0 | 2 | 0 | 837,914 | 2.7 |
| 470035 | 12300 | 10050 | 10050 | 10050 | 10050 | 2/1/1 | 0 | 2 | 0 | 981,124 | 6.7 |
| 470036 | 12700 | 10350 | 10350 | 10350 | 10350 | 2/1/1 | 2 | 2 | 1 | 2,517,974 | 53.5 |
| 470037 | 13200 | 9350 | 9350 | 9350 | 9350 | 2/2/0 | 2 | 2 | 1 | 2,820,666 | 67.3 |
| 470038 | 13200 | 9250 | 9250 | 9250 | 9250 | 2/2/0 | 2 | 2 | 1 | 947,255 | 6.0 |
| 470039 | 13800 | 7450 | 8350 | 7450 | 6550 | 3/1/0 | 0 | 2 | 0 | 1,633,274 | 19.1 |
| 470040 | 12600 | 8450 | 8450 | 8450 | 8450 | 2/2/0 | 1 | 2 | 2 | 2,808,008 | 32.2 |
| 470041 | 14000 | 8500 | 8500 | 8500 | 8500 | 3/1/0 | 1 | 2 | 0 | 2,191,250 | 26.0 |
| 470042 | 13700 | 9050 | 9300 | 9050 | 9050 | 3/0/1 | 1 | 2 | 1 | 501,719 | 3.1 |
| 470043 | 13250 | 6950 | 7400 | 6750 | 6750 | 2/2/1 | 1 | 2 | 0 | 484,193 | 8.0 |
| 470044 | 12400 | 7950 | 7150 | 7950 | 6800 | 2/2/0 | 0 | 2 | 2 | 3,454,680 | 58.0 |
| 470045 | 14000 | 9550 | 9550 | 9550 | 9550 | 3/1/0 | 1 | 2 | 0 | 1,515,017 | 34.9 |
| 470046 | 13400 | 10900 | 10900 | 10900 | 10900 | 2/2/0 | 1 | 1 | 0 | 1,325,726 | 18.6 |
| 470047 | 14000 | 9200 | 9200 | 9200 | 9200 | 3/1/0 | 1 | 2 | 1 | 2,977,797 | 33.8 |
| 470048 | 11900 | 6700 | 6700 | 6700 | 6700 | 2/1/1 | 0 | 2 | 1 | 1,545,021 | 17.7 |
| 470049 | 12800 | 7750 | 7700 | 7750 | 7700 | 2/2/0 | 0 | 2 | 1 | 1,170,857 | 16.8 |
| 470050 | 12600 | 8850 | 8850 | 8850 | 8850 | 2/2/0 | 1 | 2 | 1 | 1,430,687 | 7.7 |
| 470051 | 13300 | 10050 | 10050 | 10050 | 10050 | 3/0/1 | 0 | 2 | 0 | 2,828,331 | 31.6 |
| 470052 | 12250 | 6950 | 6950 | 6950 | 6300 | 2/1/0 | 1 | 2 | 0 | 593,130 | 2.9 |
| 470053 | 13650 | 10550 | 10550 | 10550 | 10550 | 2/2/1 | 1 | 1 | 0 | 2,192,176 | 30.1 |
| 470054 | 13200 | 8800 | 8800 | 8800 | 8800 | 2/2/0 | 1 | 2 | 3 | 1,145,022 | 20.4 |
| 470055 | 13400 | 8200 | 8200 | 8200 | 8200 | 3/1/0 | 0 | 2 | 6 | 3,659,938 | 71.5 |
| 470056 | 13550 | 10300 | 10300 | 10300 | 10300 | 3/0/2 | 0 | 2 | 0 | 1,194,794 | 10.7 |
| 470057 | 13700 | 8350 | 8350 | 8350 | 8350 | 3/0/1 | 2 | 2 | 1 | 1,256,384 | 11.3 |
| 470058 | 12950 | 9000 | 9000 | 8500 | 8500 | 2/1/2 | 2 | 2 | 1 | 1,306,917 | 19.9 |
| 470059 | 12900 | 9500 | 9500 | 9500 | 9500 | 3/0/1 | 0 | 2 | 0 | 1,440,944 | 7.1 |
| 470060 | 12900 | 9300 | 9300 | 9300 | 9300 | 3/0/1 | 0 | 2 | 2 | 2,558,325 | 65.2 |
| 470061 | 13700 | 6550 | 6550 | 7150 | 6950 | 3/0/1 | 1 | 2 | 1 | 2,953,688 | 40.3 |
| 470062 | 13800 | 9800 | 9800 | 9800 | 9800 | 3/1/0 | 0 | 2 | 0 | 3,030,594 | 49.4 |
| 470063 | 13500 | 7600 | 7600 | 7600 | 7600 | 3/0/1 | 1 | 2 | 0 | 2,897,483 | 20.6 |
| 470064 | 12750 | 5050 | 5050 | 5050 | 5500 | 2/1/2 | 1 | 2 | 0 | 1,094,396 | 13.7 |
| 470065 | 12850 | 9450 | 9450 | 9450 | 9450 | 3/0/0 | 1 | 2 | 1 | 1,317,620 | 20.1 |
| 470066 | 13450 | 10450 | 10450 | 10450 | 10450 | 2/2/1 | 0 | 2 | 0 | 1,498,712 | 18.4 |
| 470067 | 13100 | 9250 | 9250 | 9250 | 9250 | 3/0/1 | 1 | 2 | 0 | 3,231,693 | 47.2 |
| 470068 | 13050 | 10050 | 10050 | 9050 | 9050 | 2/2/1 | 0 | 2 | 0 | 3,144,146 | 69.1 |
| 470069 | 12650 | 8700 | 8700 | 8700 | 8700 | 3/0/0 | 0 | 2 | 3 | 1,320,740 | 16.7 |
| 470070 | 12500 | 8650 | 8650 | 8650 | 8650 | 2/1/1 | 1 | 2 | 1 | 1,599,845 | 21.8 |
| 470071 | 13300 | 9250 | 8350 | 9250 | 9250 | 3/0/1 | 0 | 2 | 0 | 2,711,670 | 59.5 |
| 470072 | 14000 | 10550 | 10550 | 10550 | 10550 | 3/1/0 | 1 | 2 | 0 | 3,260,373 | 38.8 |
| 470073 | 12500 | 7100 | 7650 | 7100 | 7100 | 2/1/1 | 0 | 2 | 0 | 784,608 | 6.0 |
| 470074 | 12300 | 8700 | 8700 | 8700 | 8700 | 2/1/1 | 2 | 2 | 4 | 2,929,948 | 71.7 |
| 470075 | 14000 | 7200 | 9500 | 7200 | 7200 | 3/1/0 | 1 | 2 | 0 | 2,469,467 | 49.3 |
| 470076 | 13500 | 8300 | 8300 | 7950 | 7950 | 3/0/1 | 1 | 2 | 0 | 2,051,306 | 12.4 |
| 470077 | 12650 | 8400 | 8400 | 8400 | 8400 | 1/3/1 | 2 | 2 | 1 | 3,507,670 | 84.7 |
| 470078 | 12700 | 7950 | 8950 | 7950 | 8950 | 2/1/1 | 2 | 2 | 2 | 4,748,782 | 69.3 |
| 470079 | 13550 | 10800 | 10800 | 9550 | 9550 | 3/0/2 | 0 | 2 | 0 | 3,101,666 | 23.9 |
| 470080 | 13250 | 9400 | 9400 | 9400 | 9400 | 2/2/1 | 0 | 2 | 0 | 1,182,331 | 17.4 |
| 470081 | 13100 | 9900 | 9900 | 9900 | 9900 | 3/0/1 | 1 | 2 | 3 | 2,800,030 | 50.9 |
| 470082 | 12700 | 9350 | 9350 | 9350 | 9350 | 2/1/1 | 2 | 2 | 0 | 2,163,431 | 38.5 |
| 470083 | 14050 | 9950 | 9950 | 9950 | 9950 | 3/1/1 | 0 | 2 | 0 | 1,166,917 | 25.4 |
| 470084 | 12950 | 7450 | 8150 | 7450 | 7450 | 2/1/2 | 2 | 2 | 2 | 1,201,397 | 11.0 |
| 470085 | 13150 | 10300 | 10300 | 10300 | 10300 | 3/0/2 | 0 | 2 | 2 | 2,101,402 | 18.6 |
| 470086 | 12800 | 9550 | 9750 | 9550 | 9550 | 2/2/0 | 0 | 2 | 0 | 1,305,099 | 13.3 |
| 470087 | 12800 | 7650 | 7150 | 7150 | 7150 | 2/1/3 | 0 | 1 | 1 | 1,632,978 | 18.6 |
| 470088 | 13400 | 9800 | 9800 | 9800 | 9800 | 3/1/0 | 0 | 2 | 0 | 2,043,566 | 37.8 |
| 470089 | 12550 | 3000 | 1800 | 3000 | 1800 | 2/1/2 | 0 | 2 | 1 | 828,512 | 4.2 |
| 470090 | 13000 | 9250 | 9250 | 9250 | 9250 | 2/2/0 | 1 | 2 | 0 | 818,867 | 6.6 |
| 470091 | 13300 | 10050 | 10050 | 10050 | 10050 | 3/0/1 | 0 | 2 | 0 | 2,200,859 | 20.4 |
| 470092 | 14000 | 9800 | 9750 | 9350 | 9350 | 3/1/0 | 1 | 2 | 0 | 2,710,893 | 51.3 |
| 470093 | 13300 | 2250 | 2250 | 2250 | 2250 | 3/0/1 | 0 | 2 | 0 | 2,112,770 | 12.0 |
| 470094 | 14000 | 9950 | 9950 | 9950 | 9950 | 3/1/0 | 1 | 2 | 0 | 1,768,533 | 26.7 |
| 470095 | 12650 | 9800 | 9150 | 9800 | 9800 | 3/0/0 | 0 | 2 | 1 | 918,624 | 12.5 |
| 470096 | 13500 | 11200 | 11200 | 11200 | 11200 | 3/0/1 | 1 | 2 | 1 | 1,760,609 | 36.2 |
