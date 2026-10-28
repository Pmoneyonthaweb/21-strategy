# Blackjack Arena research branch

Base: `main` at `991da58654a025204afe3305139e4d71e0b30ef9`.

This first slice implements a pure event reducer in `src/blackjack/core.ts`. It tracks exact ranks, physical undealt cards, known reveals, hidden slots, hands, extra split/double wagers, and settlement. The `replay` function reconstructs state after correcting event history. It does not yet make strategic recommendations or connect to the user interface.

The initial practice rule profile reflects observations from the recorded match: one deck, 3,000 opening chips, 200/350/500 initial bets, both upcards visible before betting, dealer stands on soft 17, doubles and splits, one card after split aces, and ordinary wins/pushes/losses. The natural blackjack 3:2 payout is **provisional**. Exact peek behavior, last-hand cut rule, timer, early ending, and natural payout require confirmation before credible performance claims.

The replay test checks all seven recorded hands: intermediate bankrolls 3,200; 4,200; 3,700; 4,700; 4,900; 4,900; 5,900. It checks the six undealt ranks are 3,4,J,J,K,K. Other tests cover hidden-card accounting, unrevealed dealer hole cards after a bust, insufficient chips for a split, and ace totals.

Next implementation steps: (1) model rule evidence and dealer peek conditioning; (2) independently validate dealer and player action EV on small shoes, including correlated split hands; (3) build the guided UI; (4) benchmark terminal-score policies on untouched seeded matches. No 4,000/5,000 hit rate has been measured yet.

Run the focused tests with `npx vitest run src/blackjack/core.test.ts`, then `npm run typecheck` and `npm run build` in the full repository checkout.
