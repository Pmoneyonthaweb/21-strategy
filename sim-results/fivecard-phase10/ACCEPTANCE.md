# Phase 10 — "chase five-card 21s instead of short 21s": criteria declared BEFORE the run

Question: does the engine score more if it tries for five-card hands (800) and five-card 21s (1,000) instead of
taking 21s made with 2–4 cards (400)?

Mechanism: the game is always SCORED with the real rules. Each candidate is the production engine (`optimal`,
optimal-6) deciding with different BELIEVED hand values (`scripts/engines.ts`, overrides `p21` / `p5` / `p521`):
the search and the exact 12-card endgame plan with those values; the learned value model at the search leaves is
unchanged (it was trained under the real rules — a limitation of the stricter variants, stated in the report).

## Candidates (all on the same 300 decks)

| id | engine string | idea |
|---|---|---|
| control | `optimal` | production, unchanged |
| chase-mild | `optimal@p5=1100+p521=1500` | five-card hands feel ~40–50 % more valuable |
| chase-strong | `optimal@p5=1600+p521=2500` | five-card hands feel 2–2.5 × more valuable |
| short-half | `optimal@p21=200` | a 2–4-card 21 feels half as valuable |
| five-first | `optimal@p21=-2000` | never make a 2–4-card 21 unless every other move busts |
| five-only | `optimal@p21=-100000+filter=0+inner=0` | literal: never make a 2–4-card 21, bust instead |

## Deck set

VALIDATION 460,000–460,299 (300 decks, never used by any earlier phase).

## Reading the result

300 decks screen, they do not prove: a candidate is only "promising" if its paired mean vs control is > 0 AND the
95 % CI lower bound is above −50; nothing is shipped on 300 decks. A promising candidate would need a fresh
1,000-deck confirmation (as in phases 8–9) before it could replace production.

Reported for every engine: average, median, P10/P90, ≥ 9,000 / ≥ 10,000, busts, Perfect rate, short 21s,
five-card hands, five-card 21s per game, streak points.
