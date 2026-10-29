# Game rules and conformance

Source authority: `src/config/gameRules.ts`, `src/engine/gameEngine.ts`, `scoringEngine.ts`, `compactGame.ts`, existing tests. Rules version **r130489e2**. Triumph/Hold only; Blitz and blackjack-arena are separate games, not mixed into this lab.

- 52 cards: A through 9 four copies each, ten-value sixteen. Four columns. Aces 1 or 11; best non-busting soft total.
- 21 pays 400; exactly three sevens 600; five cards without bust 800; five-card 21 1000. Highest applicable award only; lane clears immediately.
- Consecutive clear bonuses: 0,250,500,1000. Non-scoring card or bust resets; Hold does not. Four columns make fifth consecutive clear unreachable.
- Three bust lives, two Holds. Bust clears column, scores nothing, consumes life. Third bust terminates immediately.
- Hold clears a nonempty lane with no award/life loss, then current card can be placed anywhere. Empty-lane holds illegal. Holds do not disqualify Perfect.
- Deck exhaustion ends game. 1000 Perfect bonus only if no bust. Stranded cards score nothing. Third-bust end never pays Perfect.
- Decision information: board, banked score, lives, Holds, streak, current revealed rank and unseen COUNTS. Never shuffled suffix.
- Production safety is fixed across candidates: no bust if any non-busting placement OR Hold-plus-placement exists, at root, every search ply and exact solver. No candidate knob can disable it.
- Planning target bonus (1500 × probability of reaching 9000) is not scored. Scoring rules never modified by candidates.

Evidence limitations inherited from source: five-card immediate clear, bust clearing, Hold streak behavior and 777 non-stacking retain ASSUMED labels in RULE_ASSUMPTIONS; five-card-21 highest-only and four-clear streak supported by recorded 11000 game. This is a source-backed implemented specification, not independent proof of all real-world game rules. All scores are untimed simulations.

Executed baseline conformance: 66 tests across compactGame, scoring, gameEngine, phase14Safety and simulator passed. Includes compact-vs-immutable transitions, hidden-suffix prefix invariance, production safe moves, seeded reproducibility and split-worker simulation equivalence. Every lab game additionally independently replays moves through immutable applyCard and checks terminal score/busts/Holds/invariants. Lab memo resets guarantee new per-deck worker-layout independence; historical memo-layout behavior is preserved only in old harnesses.
