# Blackjack Arena research branch

Base: `main` at `991da58654a025204afe3305139e4d71e0b30ef9`.

This first slice implements a pure event reducer in `src/blackjack/core.ts`. It tracks exact ranks, physical undealt cards, known reveals, hidden slots, hands, extra split/double wagers, and settlement. The `replay` function reconstructs state after correcting event history. A separate `src/blackjack/ev.ts` research solver evaluates stand, hit, and double for a single hand by exact finite-shoe enumeration with a latent dealer hole card and a bounded state count. It does **not** evaluate splits, dealer peek conditioning, prior unknown discards, bankroll, or the match objective and must not be presented as a general recommendation engine.

The `Blackjack Arena` menu entry opens a manual practice view. It records cards and actual actions, exposes legal bet/action controls, displays bankroll and count, allows undo, and saves/replays the event history from local storage. It shows a single-hand chip-EV readout only with one unknown dealer hole and nine or fewer unseen cards, within a 10,000-state budget. A state outside that scope shows no recommendation. The view is a manual research aid, not yet the full high-score engine. The EV solver supports an explicit `dealerNoBlackjack` conditioning option, independently checked on a tiny shoe, but the manual UI uses the unconditioned profile until the game's peek behavior is verified. Its rule profile and saved history are versioned only at a basic level; game-specific source evidence still needs to be recorded.

The initial practice rule profile reflects observations from the recorded match: one deck, 3,000 opening chips, 200/350/500 initial bets, both upcards visible before betting, dealer stands on soft 17, doubles and splits, one card after split aces, and ordinary wins/pushes/losses. The natural blackjack 3:2 payout is **provisional**. Exact peek behavior, last-hand cut rule, timer, early ending, and natural payout require confirmation before credible performance claims.

The replay test checks all seven recorded hands: intermediate bankrolls 3,200; 4,200; 3,700; 4,700; 4,900; 4,900; 5,900. It checks the six undealt ranks are 3,4,J,J,K,K. Other tests cover hidden-card accounting, unrevealed dealer hole cards after a bust, insufficient chips for a split, ace totals, and a small-shoe EV case derived independently.

Next implementation steps: (1) verify real-game peek behavior and encode the signal in event state; (2) independently validate dealer and player action EV on small shoes, including correlated split hands; (3) integrate a safe asynchronous full-shoe decision worker; (4) implement target-aware betting and benchmark terminal scores on untouched seeded matches. No 4,000/5,000 hit rate has been measured yet.

Run the focused tests with `npx vitest run src/blackjack`, then `npm run typecheck` and `npm run build` in the full repository checkout.
