# Phase 11 — "use all 52 cards, leave nothing on the table": criteria declared BEFORE the runs

Question: what is the best a player can do — mathematically — to use every card, given that the order is random?
Three parts, answered separately.

## 1. The ceiling (no engine involved)

- Arithmetic facts about the deck (scripts/deckMath.ts): whether 52 cards can be cleared with 21s alone, how many
  five-card hands a deck can hold, what the tens force, whether the whole game can be solved exactly.
- PERFECT FORESIGHT (scripts/fullClear.ts): for each deck, with the whole order known in advance, (a) can all 52
  cards be scored (no STAY, no bust, nothing stranded)? (b) the most cards that can be scored with the real
  resources (2 STAYs, busts allowed), with no busts, and with neither. No real player can beat these numbers; the
  gap between them and the engine is the price of not knowing the order.
- Decks: VALIDATION 460,000 onward — the same decks as the phase-10 screening, so each deck's ceiling pairs with
  what the engine did on it.

## 2. Does steering the engine toward using every card raise the score?

Engines on VALIDATION 460,000–460,299 (300 decks, paired), scored with the real rules:

| id | engine string | idea |
|---|---|---|
| control | `optimal` | production (re-run with per-game card-flow records; must reproduce the phase-10 control scores exactly) |
| pcard60 | `optimal@pcard=60` | every card that ends in a scoring clear feels worth +60 |
| pcard150 | `optimal@pcard=150` | +150 per card (≈ the base value of a card in a 3-card 21) |
| pcard400 | `optimal@pcard=400` | +400 per card: "use the cards" dominates everything |

A card thrown away by a STAY, lost in a bust or left in a lane at the end forgoes the bonus, so the tilt pushes
against all three kinds of waste at once.

Reading: a candidate is "promising" only if its paired mean vs control is > 0 AND its 95 % CI lower bound is above
−50. Nothing is shipped on 300 decks; a promising candidate would need a fresh 1,000-deck confirmation.
Reported for each: cards scored / stranded / held / busted per game and their distribution (share of games with
all 52 used), average, median, P10, ≥ 9,000, busts, Perfect rate.

## 3. What the numbers mean for play

The report must separate what is structural (arithmetic, the ceiling with perfect foresight) from what is
information (the foresight gap) from what is strategy (the engine vs the ceiling).
