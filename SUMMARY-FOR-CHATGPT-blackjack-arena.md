# Summary for ChatGPT – Blackjack Arena mode (updated 2026-10-19)

Repository `Pmoneyonthaweb/21-strategy`, branch **`blackjack-arena`**, PR #7 against `main` (the branch was cut from
`claude/affectionate-lovelace-nph8by`, so the PR also carries the unmerged 21 Blitz commits; only the Blackjack Arena
commits are new work). Nothing of the four-column game (Triumph 21, 21 Blitz) was changed.

## What exists

A manually operated blackjack analysis / practice mode inside the app (≡ menu → **Blackjack Arena**):

* **Flow (current, after the 19 Oct input-flow commits):** your first card → dealer's card → BET 200/350/500
  (recommended, preselected; any legal stake) → your second card (the dealer's blackjack check is assumed "no
  blackjack"; a dealer blackjack is declared with a side button while nothing has been played) → HIT / STAND / DOUBLE
  / SPLIT (legal only, recommended one highlighted; the next card follows the shown play) → cards as they come
  (split hands left to right, own stakes) → dealer hole card → dealer draws → settlement → the next card deals the
  next hand on the same shoe → Last hand / Finish match (penalty 100 × max(undealt − 20, 0)). Keys: 1/A, 2–9, 0 = any
  ten-value card; busts, naturals, split aces, "not revealed" after a full bust, insufficient chips, exhausted shoe and
  early endings handled explicitly; Undo rebuilds everything from the event log.
* **Count state** (`src/blackjack/count.ts`): unseen pool by rank vs physical undealt vs dealt-unknown; deal and
  reveal are different events; invariant checked after every event.
* **Engine** (`src/blackjack/engine.ts`): exact enumeration over the pool by value group, memoised in flat
  open-addressing tables; hole card as a conditioned pool member (exact peek adjustment); one recursion over the whole
  round so split hands share the shoe and the dealer result; bet integration over the hidden second card with
  bankroll-limited extra stakes; natural-payout / peek sensitivity; split enumeration capped by a node budget
  (400,000 per decision, 150,000 inside a bet) with a labelled independent-hands approximation (error ≤ 0.02 per
  unit on the worst fresh-deck pair, 0.002 on a bet value), the evaluator state snapshot/restored around an abort.
* **Reducer** (`src/blackjack/match.ts`): event-sourced match, ledger, settlement, repairs, serialisation, replay.
* **UI** (`src/blackjack/ui/`): guided screen, Advanced / Rules / Counters / Matches / Replay sheets; engine in a Web
  Worker, stale answers dropped.
* **Tooling:** `npm run bj:test` (68 tests), `npm run bj:latency`, `npm run bj:bench` (paired, sharded, resumable).
* **Docs:** `docs/blackjack-arena/README.md` (write-up, rules table, validation, benchmark, handoff), `HANDOFF.md`.

## Validation (all green on 2026-10-19)

* Reference values of the brief: rounds 5/6/7 hit / double / stand / split (exact fractions), the pre-reveal bet
  +0.56527778, and the 72-ordering brute force.
* **Independent Monte Carlo** (no shared code, 200,000 samples per check): stand / double values and the dealer
  distribution on full-deck positions, with and without the dealer's check, with a never-revealed earlier card –
  all within 4 standard errors; the closed-form peek draw adjustment matches empirical frequencies.
* **Brute force over every physical ordering** (720 and 7,920 orderings) equals the engine's bet value to 1e-10,
  including a position with a possible natural against a ten.
* Twelve unambiguous single-deck basic-strategy decisions correct (incl. the T-2 vs 4 "hit" exception).
* **Property tests:** 240 random legal matches over four rule sets, checked after every event against an independent
  tally of dealt/seen cards, the ledger, and an independent settlement function; undo = replay; document round-trip;
  impossible ranks refused everywhere. Found and fixed two real bugs: a split legal with one card left in the shoe,
  and a two-card dealer 21 revealed after a "no blackjack" check settled as a natural.
* Typecheck and production build clean; the Triumph game renders and plays.

## Benchmark (1,000 held-out shoes, seeds 710000–710999, fixed engine)

| policy | mean final score ± 95 % | median | p10 | p90 | bankrupt |
|---|---:|---:|---:|---:|---:|
| basic (200 flat) | 2,984 ± 41 | 3,000 | 2,200 | 3,800 | 0.0 % |
| counter (ace/ten tiers) | 3,131 ± 61 | 3,150 | 1,850 | 4,325 | 0.2 % |
| engine | **3,304 ± 76** | 3,350 | 1,700 | 4,900 | 0.5 % |

Paired: engine − basic **+321 (+267 … +374)**, engine − counter **+173 (+124 … +223)**, counter − basic +147
(+120 … +174). Assumed: cut at 12 undealt, 2 s per card + 1.5 s per decision, no clock, penalty per tutorial. Not a
win probability against an opponent; nothing about cash results.

## Performance findings

Stand / hit / double: ≈ 7,000 states, 4–8 ms on a fresh deck. Exact joint split on a fresh deck: 2.4 M states,
4.7 s (8-8 vs 7); A-A vs 6 exact in 0.2 s; late-shoe splits exact. Flat hash tables changed nothing measurable (the
Map overhead was not the cost). Instrumentation: ≈ 590k player states but ≈ 1.8 M computed dealer states – one
dealer tree per reachable pool composition is the cost. A "per-hand" split variant (hand 2 plays for its own total,
shared shoe / dealer kept exact) was implemented, measured (same value, 13 s – more dealer trees) and removed.

## Still open

1. Rule confirmation from more recorded matches (one edit each in `src/blackjack/rules.ts`): natural payout, dealer
   check, doubling rule, resplit, unlike-ten splits, cut-card rule, clock length, incomplete-hand settlement.
2. Match-aware betting (bankroll / remaining shoe / clock / penalty lookahead) and an opponent-target objective –
   both wait for (1); the hook is `evaluateBet` (per-stake expected chips + per-second-card table).
3. Full `npx vitest run` on 2026-10-19: 54 files, 734 passed, 1 expected fail, 1 skipped (both pre-existing).
