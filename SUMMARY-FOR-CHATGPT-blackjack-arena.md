# Summary for ChatGPT – Blackjack Arena mode (2026-10-18/19)

Repository `Pmoneyonthaweb/21-strategy`, branch **`blackjack-arena`** (cut from `claude/affectionate-lovelace-nph8by`,
which holds the 21 Blitz work). Pushed to GitHub. Nothing of the four-column game (Triumph 21, 21 Blitz), its
engines, store, session or history was changed.

## What was built

A separate, manually operated blackjack analysis / practice mode inside the app (≡ menu → **Blackjack Arena**):

* **Flow:** dealer card → your first card → BET 200/350/500 (recommended + preselected, any legal stake accepted) →
  your second card → [dealer blackjack check Y/N when the upcard is A / ten] → HIT / STAND / DOUBLE / SPLIT (legal only,
  recommended one highlighted) → cards as they come (split hands left to right, each with its own stake) → dealer hole
  card → dealer draws → settlement → NEXT HAND keeps the shoe → Last hand / Finish match (penalty 100 × max(undealt − 20, 0)).
  Busts, naturals, split aces (one card, locked), "dealer did not reveal" after a full bust, insufficient chips,
  exhausted shoe and early endings are handled explicitly. Undo rebuilds everything from the event log.
* **Count state** (`src/blackjack/count.ts`): unseen pool by rank (13 ranks, tens kept apart for pairs), physical
  undealt, dealt-but-unknown; deal vs reveal are different events; invariant Σ unseen = undealt + unknownDealt checked
  after every event. The brief's example (8 undealt, 7 tens, pool 10 → P(ten) = 7/10) is a test.
* **Engine** (`src/blackjack/engine.ts`): exact enumeration over the pool by value group, memoised on composition;
  hole card modelled as a conditioned pool member (exact peek conditioning); one recursion over the whole round so split
  hands share the shoe and the dealer result; bet integrates over the hidden second card with bankroll-limited extra
  stakes; sensitivity to the natural payout and the peek rule; split enumeration bounded by a node budget with a
  labelled independent-hands approximation. Reproduces every reference value of the brief (round 5/6/7 hit, double,
  stand, split as exact fractions; +0.56527778 bet value) and the 72-ordering brute force.
* **Reducer** (`src/blackjack/match.ts`): event-sourced match, ledger (chips / in play), settlement, repairs (burned
  cards, identify an earlier unknown card), serialisation; the recorded practice match replays to 5,900 chips, 6 undealt
  (3, 4, J, J, K, K), nets +200 +1000 −500 +1000 +200 0 +1000.
* **UI** (`src/blackjack/ui/`): guided screen, Advanced panel (alternatives, EV per unit and chips, per-second-card
  table, enumeration size/time, assumptions), Rules sheet (17 fields with observed / tutorial / assumed badges,
  editable), Counters sheet (reconcile with the game's deck / ace / ten counters + repairs), Matches (save / resume /
  import / export / delete), Replay (step through any match). Worker-based engine; late answers for older positions are
  discarded. Keyboard: ranks A 2–9 0 J Q K, H S D P, Y/N, ⏎ confirm, Backspace undo.
* **Tooling:** `npm run bj:test` (37 tests), `npm run bj:latency`, `npm run bj:bench` (paired benchmark basic /
  ace-ten counter / engine through the same reducer, sharded, resumable).
* **Docs:** `docs/blackjack-arena/README.md` (full write-up, rules table, validation, handoff for adding rules),
  `HANDOFF.md` top section (finishing checklist), README pointer.

## Reused vs new

Reused: app shell/menu, visual style and card-pad CSS, `press` handler, store pattern, worker-with-request-id pattern,
download helper, seeded RNG, Vite/Vitest setup. Not reused (by design): the four-column engine, weights, streak/hold logic.

## Rule assumptions (unconfirmed)

Natural pays 3:2; dealer checks for blackjack; double on any two cards; no resplit; any two tens split; no insurance /
surrender; clock length unknown; cut-card rule and incomplete-hand settlement unknown; dealer stands if the shoe runs
out. Observed: single deck, 3,000 chips, 200/350/500, S17, A+10 after split = normal win, DAS, split aces one card,
last-hand indicator at ≈ 12 cards, penalty rule from the tutorial.

## NOT finished (see HANDOFF.md "Finishing checklist")

1. The 1,000-shoe held-out benchmark must be re-run: the only completed run was made before a split-budget bug fix
   (aborted enumeration corrupted the pool for the fallback and the rest of that bet) and its numbers were discarded.
   Command: `npm run bj:bench -- --games 1000 --start 710000 --shards 6 --chunk 25 --out sim-results/blackjack/final-1000.json`
   (≈ 30 min; 8 processes crash on this PC, 6 are stable; resumable). Paste the table into the docs.
2. The full `npx vitest run` never completed in the session (heavy four-column suites + CPU contention). Verified:
   bj tests, typecheck, production build, Triumph game still renders.
3. Confirm the assumed rules from more recorded matches (one edit each in `src/blackjack/rules.ts`).

Engine latency without contention (fresh deck): decision without split 4 ms, capped split 530 ms, A-A split exact
190 ms, bet with first-card A vs K 219 ms, bet with first-card 5 vs 6 886 ms, bet at 26 cards 417 ms.
