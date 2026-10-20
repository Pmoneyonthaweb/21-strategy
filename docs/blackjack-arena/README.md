# Blackjack Arena – card-counting and decision engine (2026-10-18)

A manually operated analysis / practice mode for a single-deck blackjack match, built into the 21 Strategy app as a
separate game (menu → **Blackjack Arena**). You enter the cards as you see them; the app recommends the stake and the
play with the highest expected net chips computed from the exact remaining deck, settles every hand, and keeps the
count across hands.

This is a **provisional profile** of the Blackjack Arena table, not a verified clone: nine of the seventeen rule
fields are assumptions (listed below with their impact). Nothing reads from or writes to the game; live competitive
use would need the operator's authorisation.

```
npm run app                     # http://localhost:5173 → ≡ menu → Blackjack Arena
npm run bj:test                 # engine, reducer, budget, independent cross-checks, property tests (68)
npm run bj:latency              # engine latency on this machine
npm run bj:bench -- --games 100 --start 700000 --out sim-results/blackjack/smoke-100.json
npm run bj:bench -- --games 1000 --start 710000 --shards 6 --chunk 25 --out sim-results/blackjack/final-1000.json
```

## The flow

| Step | You enter | The app |
|---|---|---|
| New match | — | fresh 52-card shoe, 3,000 chips, rule profile, clock |
| Your first card, then the dealer's | two ranks (buttons or keys **1** = A, **2–9**, **0** = any ten-value card) | your first card deals four cards (two face down); the dealer's card completes the deal |
| Bet + your second card | one rank | shows **BET 200 / 350 / 500** with the expected chips per stake, the recommendation preselected; your next card places that stake and records the card in one step (tap another stake first to change it). A card entered while the recommendation is still computing is placed as soon as it arrives. There is no confirmation key |
| Action | your next card | shows the recommended play (**HIT / STAND / DOUBLE / SPLIT**); your next card follows it – the card you receive after a hit, double or split, or the dealer's hole card after a stand. Tap an action (H S D P) only to play differently. A card entered while the recommendation is computing follows it once it arrives |
| Dealer blackjack | side button **DEALER HAS BLACKJACK** (B) | offered while the dealer shows A or a ten and nothing has been played yet (the assumed check); otherwise no blackjack is assumed and play continues. Declaring it asks for the card that completed it and settles the hand |

| Cards | each card as it appears | hit → recommends again; double → one card and done; split → hand 1 left to right, each hand its own stake |
| Dealer | hole card, then draws | computes the dealer total, stops at 17 (soft 17 stands); after a full bust **NOT REVEALED** (N) is allowed |
| Settle | your next first card | wins / losses / pushes / naturals per hand, bankroll reconciled; your next card is the first card of the next hand on the same shoe (no key in between) |

| End | **Last hand** toggle, **Finish match** | end penalty `100 × max(undealt − 20, 0)`, final score, match saved |

Undo (Backspace / U) drops the last entry and rebuilds everything from the event list – count, hands, ledger and the
recommendation. The **Advanced** button shows every alternative with its expected value, the per-second-card table of
a bet, the enumeration size and time, and the assumptions in play. **Counters** compares the app's deck / ace / ten
counters with the game's and offers two repairs (mark cards burned; identify an earlier unknown card). **Rules** edits
the profile for the next match. **Matches** lists saved matches (resume, replay, export, delete, import).

## What was reused, what is new

Reused from the four-column project: the app shell and menu (a new `View`), the dark visual style, the card-pad and
button CSS (`.pad`, `.card-btn`, `.btn`, `.sheet`, `.lab__table`), the `press` pointer handler, the
`useSyncExternalStore` store pattern, the stale-answer-proof worker client pattern (`hooks/ponderClient.ts`), the
`downloadFile` helper, the seeded RNG (`engine/cards.ts` `createRng` / `deriveSeed`), Vite's worker bundling and the
Vitest setup. The four-column engine, its learned weights, streak and hold logic were **not** reused: they do not
describe blackjack. The four-column game, its store, session and history are untouched.

New, all under `src/blackjack/`:

| File | What |
|---|---|
| `cards.ts` | 13-rank alphabet internally (10/J/Q/K apart for pair legality under the same-rank rule), 10-group numerical view, keyboard map. The pad and keyboard enter every ten-value card as one **10** (key 0): it is recorded as whichever of 10/J/Q/K still has unseen copies – every calculation groups them, so nothing changes; a saved match therefore does not record which court card was seen |

| `rules.ts` | `BlackjackRules`, the `ARENA_RULES` profile, `RULE_FIELDS` with observed / tutorial / assumed status, evidence and impact, validation |
| `hand.ts` | totals (soft / hard), naturals, pairs |
| `count.ts` | the count state: unseen pool by rank, physical undealt, dealt-unknown; deal vs reveal; invariant |
| `engine.ts` | exact expected-value enumeration (dealer distribution, stand / hit / double / split, bet integration over the hidden second card, peek conditioning, bankroll-limited extra stakes, sensitivity to the natural payout and the peek rule, node budget with a labelled approximation) |
| `match.ts` | the match as an event log + pure reducer: phases, ledger, settlement, repairs, serialisation, replay |
| `recommend.ts` | public state → engine request (+ position signature); result → words and warnings |
| `recommendClient.ts`, `../workers/blackjack.worker.ts` | the engine in a Web Worker; answers are accepted only for the latest request id AND position signature |
| `store.ts` | the view's store: events, undo, persistence (`twentyone.blackjack.*` keys), saved matches, import / export |
| `ui/BlackjackView.tsx`, `ui/blackjack.css` | the guided screen, advanced panel, rules / counters / matches / replay sheets |
| `fixtures/recordedMatch.ts` | the recorded practice match as events |
| `scripts/blackjackLatency.ts`, `scripts/blackjackBenchmark.ts` | latency probe; paired benchmark (basic / counter / engine) |
| `src/tests/blackjack*.test.ts` (engine, match, budget, independent, property) | 68 tests |

## Counting model

Three quantities are kept apart because the game's counters define them differently:

* **unseen[rank]** – copies whose identity has not been observed (the game's ace / ten counters);
* **undealt** – physical cards in the shoe (the game's deck counter: it drops on a face-down deal too);
* **unknownDealt** – dealt cards whose rank is unknown: the hidden second card, the hole card, a never-revealed card.

Invariant (checked after every event): Σ unseen = undealt + unknownDealt. The **pool** (Σ unseen) is what every
probability is computed from. The first upcard of a hand deals four cards (undealt −4, unknownDealt +4) and the
UPCARD / FIRST_CARD / SECOND_CARD / HOLE_CARD events *reveal* already-dealt cards (pool −1, undealt unchanged); CARD
and DEALER_CARD are new cards (both −1). HOLE_NOT_REVEALED leaves a dealt-unknown card in the pool for good.

Round 7 of the recorded match, as the brief describes it: at the bet, 8 undealt, 7 unseen tens, pool of 10 (hidden
second card + hole card) → P(second card is a ten) = 7/10, not 7/8. Asserted in `blackjackMatch.test.ts`.

## Engine

Everything is exact enumeration over the pool by value group with memoisation on the pool composition. Under a
uniform shuffle the dealt-but-unknown cards are exchangeable with the undealt ones, so the next card off the shoe is
uniform over the pool; with the dealer's check applied (upcard A or ten, no natural) the hole card is uniform over the
pool minus the banned rank and the player's draw distribution is adjusted exactly:
`P(next = r) = (g_r − P(hole = r)) / (n − 1)`, `P(hole = r) = allowed_r · g_r / Σ allowed · g`. The player's round is
one recursion (current hand → next split hand → dealer), so split hands share the shoe and the dealer result exactly.

Values are net chips per unit of the original stake for the **whole round**. The bet integrates over the hidden
second card (and the dealer's natural when the upcard is A / ten), per stake with the extra stakes the bankroll can
still cover (0–3 units: no double or split when they cannot be paid), and picks the stake with the highest expected
chips – with a positive expectation that is the maximum stake, with a negative one the minimum; 350 only appears when
affordability makes it best. The objective is explicit: **expected net chips of the current hand**. A match-aware
lookahead (bankroll, remaining shoe, clock, cut, penalty) is *not* enabled: the cut rule and the clock are unconfirmed,
so there is nothing adequately specified to optimise over yet (see the handoff below).

Reference values (brief §8), reproduced in `blackjackEngine.test.ts` without any constant in the engine:

| position | stand | hit | double | split | bet (unit EV) |
|---|---:|---:|---:|---:|---:|
| round 5: 2+8 vs 7, 23 unseen | | +0.18844955 | +0.27460053 | | |
| round 6: 4+6 vs 3, 18 unseen | | +0.32221070 | +0.64442140 | | |
| round 7: 8+8 vs 7, 9 unseen | −17/18 | −43/72 | −43/36 | +17/18 | |
| round 7 before the second card, 10 unseen | | | | | +0.56527778 |

The split value is also reproduced by an independent brute force over all 72 physical orderings of the nine unknown
cards, each played with the engine's own information-state policy (the policy never sees the ordering).

**Budget and approximation.** Stand / hit / double enumerations are small (≈ 7,000 states, 4 ms on a fresh deck). The
exact joint split enumeration is the expensive case (2.4 M states, 4.8 s for 8-8 vs 7 on a fresh deck). Interactively
a split enumeration is capped (400,000 states for a decision, 150,000 inside a bet); beyond the cap the split is valued
as two independent hands and **labelled "approximate"** in the panel and the warning line. The approximation is
close: 8-8 vs 7 on a fresh deck +0.2507 exact vs +0.2507 approximate; `blackjackBudget.test.ts` bounds the error at
0.02 per unit for that position and at 0.002 on the bet value with a first-card 5 vs 6. An aborted enumeration
restores the evaluator's pool and round registers exactly (the same test checks that the other actions and the other
second cards are bit-identical with and without the abort). Late in the shoe – where the recorded match's splits
happened – splits are exact. Latency on this machine (`npm run bj:latency -- --budget 400000`, fresh deck, nothing
else running): decision without split 4 ms; 8-8 vs 7 with the capped split 530 ms; A-A vs 6 with exact split 190 ms;
bet with first card A vs K including both sensitivity recomputations 219 ms; bet with first card 5 vs 6 (the pair
second card hits the cap) 886 ms; bet at 26 cards 417 ms. The worker keeps the screen responsive; "CALCULATING…" is
shown until the answer for the current position arrives, and an answer for an older position is discarded.

**What was tried for speed (2026-10-19).** The nested memo Maps were replaced by flat open-addressing tables on typed
arrays (kept: simpler memory, same results); this changed nothing measurable, so the Map overhead was never the cost.
Instrumenting the 8-8 vs 7 enumeration shows where the time goes: ≈ 590,000 player states but ≈ 1.8 M computed dealer
states – one dealer tree per pool composition the player's draws can reach. A "per-hand" split (hand 2 plays for its
own total while the shared shoe and common dealer result stay exact, carrying the expected dealer-outcome distribution
through the memo) was implemented and measured: same +0.2507, same number of player states, MORE dealer trees (busts
and doubles need the dealer distribution the joint recursion can skip) – 13 s instead of 4.7 s. It was removed. The
remaining lever is the dealer-tree count itself (a coarser player composition for the dealer's distribution would be
an approximation, so it is not done); interactive use keeps the budget + labelled approximation.

## Rules: observed vs assumed

| Rule | Status | Evidence / impact |
|---|---|---|
| One 52-card deck, no reshuffle | observed | |
| Bankroll 3,000; stakes 200 / 350 / 500 | observed | |
| Dealer stands on soft 17 | observed (table text) | |
| A+10 after a split is a normal win | observed (round 4) | |
| Double after split allowed | observed (round 7) | |
| Split aces: one card each, locked | observed (round 4) | |
| Last-hand indicator at ≈ 12 undealt | observed | warning only; Last hand / Finish are manual |
| End penalty 100 × max(undealt − 20, 0) | tutorial | applied at Finish |
| **Natural pays 3:2** | assumed | bet sizing with a first-card A / ten; the panel shows the stake under even money when it differs |
| **Dealer checks for blackjack (peek)** | assumed | decisions conditioned on the check; a dealer natural costs the original stake only. Switchable to "no check" (a natural then takes doubles and splits) |
| **Double on any two cards** | assumed | which hands may double |
| **No resplit (2 hands)** | assumed | a second pair after a split is played, not resplit; resplit value is not evaluated |
| **Any two ten-value cards may be split** | assumed | only matters for the bet with a first-card ten |
| **No insurance, no surrender** | assumed | not evaluated or offered |
| **Clock length unknown** | assumed | only elapsed time shown unless a duration is entered |
| **Cut-card rule, incomplete-hand settlement** | unconfirmed | manual Last hand / Finish; finishing mid-hand returns the stakes (flagged) |
| **Shoe runs out mid-hand** | unconfirmed | the engine and reducer let the dealer stand where it is |

Where an assumption changes the recommendation the panel says so (natural payout, peek rule, doubling after split or
on an unusual total).

## Validation

`npm run bj:test` – 68 tests in five files. Whole project (`npx vitest run`, 2026-10-19, nothing else running):
54 files, 734 passed, 1 expected fail, 1 skipped – both pre-existing in the four-column suites; 12 min.

*Independent cross-checks* (`blackjackIndependent.test.ts`, added 2026-10-19): a Monte Carlo simulator that shares no
code with the engine (physical shuffle of the unseen pool, hole card as a physical card, rejection sampling for the
dealer's check, 200,000 samples per check) reproduces the engine's stand and double values and the dealer outcome
distribution on FULL-deck positions within 4 standard errors (16 vs 10 without a check; 18 and 11 vs an Ace after the
check; a never-revealed card from an earlier hand as a second unknown); the closed-form peek adjustment of the draw
distribution matches the empirical first-draw frequencies; a brute force over every physical ordering of a small pool
(720 orderings for the round-7 bet state, 7,920 for an 11-card state with a possible natural against a ten) equals the
engine's bet value to 1e-10, including +0.56527778; and twelve unambiguous single-deck basic-strategy decisions come
out right on a fresh deck (including the T-2 vs 4 "hit" exception).

*Property tests* (`blackjackProperty.test.ts`): 240 random legal matches across four rule sets (default, no-peek,
H17 + even money + no DAS + 3 hands, 700-chip bankroll + double 9–11) checked after every event against an independent
tally of cards dealt and ranks seen, the ledger (chips + chips in play = start + settled nets), and an independent
settlement function from the cards alone; replaying any prefix reproduces the observed state exactly (undo = replay);
documents round-trip; impossible ranks are refused in every card phase without touching the state. These found two
real bugs, both fixed: a split was legal with one card left in the shoe (the second hand had nothing to draw), and a
two-card dealer 21 revealed AFTER a "no blackjack" check was settled as a natural while the reveal step had already
decided it was a plain 21.

*Engine and reducer tests* (`blackjackEngine`, `blackjackBudget`, `blackjackMatch`): the four reference positions (to 1e-7 / exact fractions), the 72-ordering brute force,
peek conditioning (distribution sums, banned rank, exact two-card pool), information-state determinism; the recorded
match replayed through the reducer (5,900 chips, 6 undealt: one 3, one 4, two J, two K, nets per round, no penalty);
deal / reveal semantics; never-revealed hole card + later identification; refused impossible counts; repeated ranks;
naturals (3:2 and even money); dealer natural with and without peek; pushes, doubles, split settlement, split aces;
auto-finish at 21; soft-17 rule; insufficient funds for bets, doubles, splits; out of chips / last hand / exhausted
shoe; finishing mid-hand; penalty boundaries 20 / 21 / 27; dealer standing on an exhausted shoe; store undo and
reload; illegal events leaving state untouched; archive / resume / import round-trip; a late worker answer dropped;
hidden continuations not leaking into the request for a prefix.

Manual flow checked in the app (browser pane): new match → 7 / 8 → BET 500 → 8 → SPLIT → 10, stand, Q, stand → K →
WON 1,000, 4,000 chips, 46 cards left; next hand with an override, a bust and NOT REVEALED; Advanced, Counters, Rules,
Matches and Replay panels; phone width.

### Benchmark

`scripts/blackjackBenchmark.ts`: three policies on the SAME seeded shoes, every match driven through the app's reducer
(a policy only sees the public `MatchState`; the shoe order is read in one place and never handed to a policy):

* **basic** – rule-correct single-deck basic strategy (derived by the engine from the fresh-deck composition, cached
  per hand class × upcard), fixed 200 stake;
* **counter** – the documented ace/ten-counter baseline (`counterBet`: a tier from the visible ace+ten density and the
  two visible first cards → 200 / 350 / 500), basic-strategy play;
* **engine** – the full rank-aware engine with the app's interactive budgets.

Match ending (assumed): after a settled hand with ≤ 12 undealt cards, or out of chips, or < 4 cards. Time model
(assumed): 2.0 s per card entered + 1.5 s per decision; no clock in this run (the modelled match takes ≈ 111 s, in
line with the recorded match that ended with 1:39 of more than 3:00 left). Penalty 100 × max(undealt − 20, 0).

**Held-out run (2026-10-19, fixed engine)** – 1,000 shoes never used before (seeds 710000–710999, seed base
2,000,003), `sim-results/blackjack/final-1000.json`, 26 min wall in 6 processes:

```
npm run bj:bench -- --games 1000 --start 710000 --shards 6 --chunk 25 --out sim-results/blackjack/final-1000.json
```

| policy | mean final score ± 95 % | median | p10 | p90 | bankrupt | mean penalty | hands / match |
|---|---:|---:|---:|---:|---:|---:|---:|
| basic (200 flat, basic strategy) | 2,984 ± 41 | 3,000 | 2,200 | 3,800 | 0.0 % | 0 | 7.8 |
| counter (ace/ten tiers, basic strategy) | 3,131 ± 61 | 3,150 | 1,850 | 4,325 | 0.2 % | 0 | 7.8 |
| engine (exact EV bet + play) | **3,304 ± 76** | 3,350 | 1,700 | 4,900 | 0.5 % | 1 | 7.8 |

Paired differences on the same shoes (mean, 95 % interval, wins / losses / ties):

| | difference | wins / losses / ties |
|---|---:|---:|
| engine − basic | **+321 (+267 … +374)** | 633 / 317 / 50 |
| engine − counter | **+173 (+124 … +223)** | 586 / 362 / 52 |
| counter − basic | +147 (+120 … +174) | 580 / 297 / 123 |

Reading: under the linear single-hand objective the engine bets the maximum whenever the expectation is positive, so
it gains the most on average and has the widest spread (p10 1,700 vs 2,200 for flat betting; 0.5 % of matches end
under the minimum stake). No clock-out occurred (modelled match ≈ 112 s). Nothing in this table is a win probability
against an opponent, and nothing says anything about cash results (fees and opponent data are absent).

Engine latency inside the benchmark (6 processes competing for the CPU, interactive budgets): bets n = 7,759, mean
488 ms, p50 416, p90 1,014, max 3.2 s; decisions n = 10,122, mean 103 ms, p50 5.7, p90 148, max 24 s (one outlier – a
split enumeration up to the cap plus its fallback while six processes contended; the single-process figures are in
"Budget and approximation").

History: a first 1,000-shoe run on 2026-10-18 (engine − basic +285 ± 58) was made BEFORE the split-budget bug fix (an
aborted split enumeration corrupted the pool for the fallback and for the rest of that bet) and was discarded; the
re-run above is the evidence. Eight processes crash with a Windows access violation (exit 3221225477) on this PC; six
are stable apart from an occasional chunk, which the harness retries (a run resumes from finished chunk files).

### Stake-policy study (same 1,000 shoes, engine play for every row; 2026-10-19)

`sim-results/blackjack/policies-1000.json` – `--policies basic,counter,engine,floor,prop,target --target 5100`:

| stake policy | mean ± 95 % | median | p10 | bankrupt | P(score > 5,100) |
|---|---:|---:|---:|---:|---:|
| basic (200 flat, basic-strategy play) | 2,984 ± 41 | 3,000 | 2,200 | 0.0 % | 0.0 % |
| counter (ace/ten tiers, basic-strategy play) | 3,131 ± 61 | 3,150 | 1,850 | 0.2 % | 2.0 % ± 0.9 |
| engine – max expected chips | 3,304 ± 76 | 3,350 | 1,700 | 0.5 % | 7.5 % ± 1.6 |
| **floor** – same, never a stake whose doubled loss leaves < 200 | 3,298 ± 76 | 3,350 | 1,700 | **0.0 %** | 7.5 % ± 1.6 |
| prop – unit EV < 0 → 200, < 0.10 → 350, else 500 | 3,291 ± 71 | 3,350 | 1,800 | 0.4 % | 6.4 % ± 1.5 |
| target – heuristic chaser of 5,100 | 3,213 ± 76 | 3,300 | 1,550 | 1.0 % | 5.6 % ± 1.4 |

Paired: floor − basic +315 (+261 … +369), floor − counter +167 (+118 … +217); floor − engine −6 on average with no
bankruptcies instead of 5 in 1,000. The floor is therefore the app's recommended stake from 2026-10-19
(`recommendedStake` in `recommend.ts`; the engine's own `best` stays the unconstrained maximum-EV stake and the panel
says when the floor changed it). The proportional rule only trades average for a slightly better p10; the heuristic
target chaser is worse on both average and the probability of beating 5,100 – the maximum-EV stake is also the
better way to beat a fixed target with this little variance per hand, so no separate target mode is shipped.
Match-aware betting under the linear objective reduces to exactly this floor: the stake never changes the penalty or
the number of hands (the cut fixes them), so the only match-level effect of a stake is whether future hands stay
affordable.

### The recorded match through the engine

`npm run bj:coach` (or `npm run bj:coach -- match.json` for an exported match) replays a match and shows, at every bet
and action, the choice made, the engine's choice and what the difference was worth at the time (exact enumeration at
the information state the player had). The recorded practice match: the engine agreed with 5 of 7 bets and 9 of 11
plays; the four disagreements were two bets of 200 where 500 had the higher expectation (your 10 vs 6 on the fresh
deck, +0.33 per unit; your 4 vs 3 at 17 undealt, +0.07 per unit) and two hits where a double was worth more (2+8 vs 7:
+0.19 vs +0.27 per unit; 4+6 vs 3: +0.32 vs +0.64 per unit) – about 201 expected chips in total. The cards that then
came are luck, not evidence either way.

## Handoff – adding a confirmed rule

1. **A rule field already exists** (natural payout, peek, double rule, resplit count, ten splits, timer): change the
   default in `src/blackjack/rules.ts` `ARENA_RULES`, flip its `status` in `RULE_FIELDS` to `observed` and put the
   evidence in `evidence`. The app's rule sheet and warning lines follow automatically.
2. **A new rule** (surrender, insurance, a cut-card rule, incomplete-hand settlement): add the field to
   `BlackjackRules` + `normaliseRules` + `RULE_FIELDS`; implement it where it bites – legality in `match.ts`
   `legalActions` / `applyEvent`, value in `engine.ts` (`actionValues` for a new action; `dealerDist` / `payoff` for
   settlement changes), settlement in `match.ts` `outcomeOf`; add a test next to the existing ones.
3. **Match-aware betting** (once cut, clock and penalty are confirmed): the hook is `evaluateBet` – it already returns
   per-stake expected chips and the per-second-card table; a bounded lookahead over future hands would wrap it with
   the bankroll / remaining-shoe / clock state from `MatchState`. Keep it labelled separately from the single-hand
   objective, and never let a rollout policy see the shoe order (the benchmark's `playMatch` shows the pattern).
4. **Performance** if exact splits are wanted on a full deck: the per-node cost is Map overhead (≈ 2 µs); a flat
   typed-array transposition table keyed on the mixed-radix pool key would give a few-× speed-up before any algorithmic
   change.
