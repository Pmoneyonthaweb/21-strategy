# Great setups — the mathematics of the streak, and what the production engine does with it

Date: 2026-09-26, revised the same day after an adversarial review (§7 lists what changed). Rules: `src/config/gameRules.ts`
(4 lanes; 21 = 400, 7-7-7 = 600, five cards = 800, five-card 21 = 1,000; streak +250 / +500 / +1,000 for the 2nd / 3rd /
4th consecutive clearing card, reset by a non-clearing placement or a bust, not by a STAY; a streak can never exceed 4).
Everything here comes from `scripts/setupStats.ts`; the machine-readable record is `sim-results/dream/setups.json`, the
tests are `src/tests/setupStats.test.ts` (9 tests, `npx vitest run src/tests/setupStats.test.ts`, 22–25 s, all passing).

**Two kinds of statements, kept apart.** Part 1 (§1–§3, tables E1–E4) is **exact**: every probability is computed from
the generated column table (`src/engine/columnTable.ts`, i.e. from the rules) over a fresh deck minus the cards on the
board — nothing is typed in by hand, and the tests re-derive it with an independent brute force through
`evaluateColumn` (actual cards). Part 2 (§4, tables M1–M10) is **measured**: the production engine (`p4open` in this
worktree, called *production (optimal-7)* below — see the naming caveat in §6) playing 215 VALIDATION decks through a
logging wrapper that provably changed no decision. §5 turns both into rules of thumb and labels each one **exact** or
**measured**. Where a measured statement is an *interpretation* of a bucket rather than the bucket itself, it says so.

| step | command | what it does | time |
|---|---|---|---:|
| 1 | `npx tsx scripts/setupStats.ts exact` | part 1: 513 lane contents, 29 canonical boards, exact chain distributions | 0.1 s |
| 2 | `npx tsx scripts/setupStats.ts play --start 470000 --count 200 --budget 600 --out <part1.json>` then `--start 470111 … --out <part2.json>` | part 2: plays production on VALIDATION decks 470,000… with the logging wrapper, asserting every score against `sim-results/tournament/final-1000.json`; each run stops starting new decks after 600 s | 600 s (111 decks) + 610 s (104 decks) |
| 3 | `npx tsx scripts/setupStats.ts report --partials <part1.json,part2.json> --md <tables.md>` | merges the logs, aggregates, writes `sim-results/dream/setups.json` and every table below; asserts that the decision rows as stored in the JSON (6 decimals) re-aggregate to exactly the same tables | 0.3 s |
| 4 | `npx vitest run src/tests/setupStats.test.ts` | wrapper preserves decisions (3 decks vs the saved scores, every point accounted for); probabilities sum to 1 and match a brute force for all 513 lanes and for four boards' chain distributions (two of them against closed forms); bucket edges, last-lane classification and JSON rounding are exact | 22–25 s |

## 1. What "armed" means — exact facts from the column table

A lane is **armed** when at least one rank still in the deck clears it on the next card. Reading the column table for all
513 multisets a lane can hold without having cleared or busted gives three facts that shape everything else:

1. **A lane of one, two or three cards clears on at most ONE rank** (checked for all 513 contents by the test). With hard
   total *h* and no Ace it needs exactly the rank 21 − *h* (an Ace when *h* = 10 or 20, a ten when *h* = 11); with an Ace
   counted as 11 (a *soft* lane, hard *h* ≤ 10) it needs exactly the rank 11 − *h*. Lanes at hard ≤ 9 without an Ace are
   not armed at all ("building").
2. **Only two kinds of short lane wait for a ten** — hard 11 without an Ace (5+6, 4+7, 2+3+6, …) and a lone Ace. Every
   other armed short lane waits for one of the four copies of one small rank or of the Ace.
3. **A four-card lane at hard ≤ 11 clears on every card** (a *flexible finisher*: 800, or 1,000 with the card that makes
   exactly 21). A four-card lane at hard 12–20 is a *partial finisher*: it clears on every pip ≤ 21 − *h* and busts on the
   rest.

With a fresh deck minus the lane's own cards this gives the probabilities of E1 (canonical lanes) and E2 (every one of
the 513 contents, grouped by type). The numbers to remember: **32 %** for a lane that needs a ten (16 tens among ~50
cards); **8 %** for a lane that needs a small rank (4 copies) — **6 %** when one copy of that rank is already on the
board (6+9 needs a 6, A+5 needs a 5), **4 %** when two are (7-7 waits for one of the two remaining 7s; 6+6+3, 6+5+5,
9+4+4 and 8+A+A likewise have two copies of their out left: 2/49); **100 %** for a flexible finisher; and for a partial
finisher **67 %** at hard 12 (everything but a ten), 33–38 % at hard 16, 4–8 % at hard 20.

### E1 · Single lanes: P(the next card clears it), fresh deck minus the lane's own cards (exact)

| lane (dealt in this order) | type | clearing rank(s) | copies left | cards left | P(next card clears) |
| --- | --- | --- | ---: | ---: | ---: |
| A | needs a ten | T | 16 | 51 | 31.4 % |
| T | needs an Ace | A | 4 | 51 | 7.8 % |
| 5+6 | needs a ten | T | 16 | 50 | 32.0 % |
| 4+7 | needs a ten | T | 16 | 50 | 32.0 % |
| 2+3+6 | needs a ten | T | 16 | 49 | 32.7 % |
| T+5 | hard 15 needs the 6 | 6 | 4 | 50 | 8.0 % |
| T+4 | hard 14 needs the 7 | 7 | 4 | 50 | 8.0 % |
| 6+9 | hard 15 needs the 6 | 6 | 3 | 50 | 6.0 % |
| 7+8 | hard 15 needs the 6 | 6 | 4 | 50 | 8.0 % |
| T+8 | hard 18 needs the 3 | 3 | 4 | 50 | 8.0 % |
| T+T | needs an Ace | A | 4 | 50 | 8.0 % |
| 9+9 | hard 18 needs the 3 | 3 | 4 | 50 | 8.0 % |
| 7+7 | 7-7 waiting for the third 7 | 7 | 2 | 50 | 4.0 % |
| A+5 | soft lane (Ace) needs the 5 (hard 6 → 11) | 5 | 3 | 50 | 6.0 % |
| A+A | soft lane (Ace) needs the 9 (hard 2 → 11) | 9 | 4 | 50 | 8.0 % |
| A+2 | soft lane (Ace) needs the 8 (hard 3 → 11) | 8 | 4 | 50 | 8.0 % |
| A+9 | needs an Ace | A | 3 | 50 | 6.0 % |
| 6+A+2 | soft lane (Ace) needs the 2 (hard 9 → 11) | 2 | 3 | 49 | 6.1 % |
| 2+2+3+4 | flexible finisher (4 cards, every card clears) | A,2,3,4,5,6,7,8,9,T | 48 | 48 | 100.0 % |
| A+2+3+4 | flexible finisher (4 cards, every card clears) | A,2,3,4,5,6,7,8,9,T | 48 | 48 | 100.0 % |
| 2+2+4+4 | partial finisher (4 cards, hard 12: pips ≤ 9 clear) | A,2,3,4,5,6,7,8,9 | 32 | 48 | 66.7 % |
| 3+3+5+5 | partial finisher (4 cards, hard 16: pips ≤ 5 clear) | A,2,3,4,5 | 16 | 48 | 33.3 % |
| 4+4+4+4 | partial finisher (4 cards, hard 16: pips ≤ 5 clear) | A,2,3,5 | 16 | 48 | 33.3 % |
| 2+2+8+8 | partial finisher (4 cards, hard 20: pips ≤ 1 clear) | A | 4 | 48 | 8.3 % |
| 5+5+T | needs an Ace | A | 4 | 49 | 8.2 % |

### E2 · All 513 non-clearing lane contents grouped by type (exact; P over the contents of the group)

| type | cards | hard total | clears on | contents | P min | P max | examples (lane → P) |
| --- | ---: | ---: | --- | ---: | ---: | ---: | --- |
| flexible finisher (4 cards, every card clears) | 4 | 4 (soft 14) | 2,3,4,5,6,7,8,9,T | 1 | 100.0 % | 100.0 % | AAAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 5 (soft 15) | A,2,3,4,5,6,7,8,9,T | 1 | 100.0 % | 100.0 % | 2AAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 6 (soft 16) | A,2,3,4,5,6,7,8,9,T | 2 | 100.0 % | 100.0 % | 22AA → 48/48 = 100.0 %; 3AAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 7 (soft 17) | A,2,3,4,5,6,7,8,9,T | 3 | 100.0 % | 100.0 % | 222A → 48/48 = 100.0 %; 32AA → 48/48 = 100.0 %; 4AAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 8 (soft 18) | A,2,3,4,5,6,7,8,9,T | 5 | 100.0 % | 100.0 % | 2222 → 48/48 = 100.0 %; 33AA → 48/48 = 100.0 %; 5AAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 9 (soft 19) | A,2,3,4,5,6,7,8,9,T | 6 | 100.0 % | 100.0 % | 3222 → 48/48 = 100.0 %; 43AA → 48/48 = 100.0 %; 6AAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 10 (soft 20) | A,2,3,4,5,6,7,8,9,T | 9 | 100.0 % | 100.0 % | 3322 → 48/48 = 100.0 %; 44AA → 48/48 = 100.0 %; 7AAA → 48/48 = 100.0 % |
| flexible finisher (4 cards, every card clears) | 4 | 11 | A,2,3,4,5,6,7,8,9,T | 3 | 100.0 % | 100.0 % | 3332 → 48/48 = 100.0 %; 4322 → 48/48 = 100.0 %; 5222 → 48/48 = 100.0 % |
| partial finisher (4 cards, hard 12: pips ≤ 9 clear) | 4 | 12 | A,2,3,4,5,6,7,8,9 | 15 | 66.7 % | 66.7 % | 3333 → 32/48 = 66.7 %; 55AA → 32/48 = 66.7 %; 9AAA → 32/48 = 66.7 % |
| partial finisher (4 cards, hard 13: pips ≤ 8 clear) | 4 | 13 | A,2,3,4,5,6,7,8 | 18 | 58.3 % | 60.4 % | 92AA → 29/48 = 60.4 %; 6322 → 28/48 = 58.3 %; 83AA → 28/48 = 58.3 % |
| partial finisher (4 cards, hard 14: pips ≤ 7 clear) | 4 | 14 | A,2,3,4,5,6,7 | 22 | 50.0 % | 52.1 % | 8222 → 25/48 = 52.1 %; 5522 → 24/48 = 50.0 %; 75AA → 24/48 = 50.0 % |
| partial finisher (4 cards, hard 15: pips ≤ 6 clear) | 4 | 15 | A,2,3,4,5,6 | 25 | 41.7 % | 43.8 % | 7332 → 21/48 = 43.8 %; T22A → 21/48 = 43.8 %; 662A → 20/48 = 41.7 % |
| partial finisher (4 cards, hard 16: pips ≤ 5 clear) | 4 | 16 | A,2,3,4,5 | 30 | 33.3 % | 37.5 % | 6622 → 18/48 = 37.5 %; 8422 → 17/48 = 35.4 %; 555A → 16/48 = 33.3 % |
| needs a ten | 3 | 11 | T | 5 | 32.7 % | 32.7 % | 443 → 16/49 = 32.7 %; 542 → 16/49 = 32.7 %; 722 → 16/49 = 32.7 % |
| needs a ten | 2 | 11 | T | 4 | 32.0 % | 32.0 % | 65 → 16/50 = 32.0 %; 83 → 16/50 = 32.0 %; 92 → 16/50 = 32.0 % |
| needs a ten | 1 | 1 (soft 11) | T | 1 | 31.4 % | 31.4 % | A → 16/51 = 31.4 % |
| partial finisher (4 cards, hard 17: pips ≤ 4 clear) | 4 | 17 | A,2,3,4 | 32 | 27.1 % | 31.3 % | 5552 → 15/48 = 31.3 %; 952A → 14/48 = 29.2 %; T42A → 13/48 = 27.1 % |
| partial finisher (4 cards, hard 18: pips ≤ 3 clear) | 4 | 18 | A,2,3 | 36 | 18.8 % | 25.0 % | 5544 → 12/48 = 25.0 %; 773A → 10/48 = 20.8 %; T332 → 9/48 = 18.8 % |
| partial finisher (4 cards, hard 19: pips ≤ 2 clear) | 4 | 19 | A,2 | 38 | 12.5 % | 16.7 % | 5554 → 8/48 = 16.7 %; 855A → 7/48 = 14.6 %; T7AA → 6/48 = 12.5 % |
| partial finisher (4 cards, hard 20: pips ≤ 1 clear) | 4 | 20 | A | 41 | 4.2 % | 8.3 % | 5555 → 4/48 = 8.3 %; 9542 → 4/48 = 8.3 %; T8AA → 2/48 = 4.2 % |
| soft lane (Ace) needs the 8 (hard 3 → 11) | 3 | 3 (soft 13) | 8 | 1 | 8.2 % | 8.2 % | AAA → 4/49 = 8.2 % |
| soft lane (Ace) needs the 7 (hard 4 → 11) | 3 | 4 (soft 14) | 7 | 1 | 8.2 % | 8.2 % | 2AA → 4/49 = 8.2 % |
| soft lane (Ace) needs the 6 (hard 5 → 11) | 3 | 5 (soft 15) | 6 | 2 | 8.2 % | 8.2 % | 22A → 4/49 = 8.2 %; 3AA → 4/49 = 8.2 % |
| soft lane (Ace) needs the 5 (hard 6 → 11) | 3 | 6 (soft 16) | 5 | 2 | 8.2 % | 8.2 % | 32A → 4/49 = 8.2 %; 4AA → 4/49 = 8.2 % |
| soft lane (Ace) needs the 4 (hard 7 → 11) | 3 | 7 (soft 17) | 4 | 3 | 6.1 % | 8.2 % | 33A → 4/49 = 8.2 %; 5AA → 4/49 = 8.2 %; 42A → 3/49 = 6.1 % |
| soft lane (Ace) needs the 3 (hard 8 → 11) | 3 | 8 (soft 18) | 3 | 3 | 6.1 % | 8.2 % | 52A → 4/49 = 8.2 %; 6AA → 4/49 = 8.2 %; 43A → 3/49 = 6.1 % |
| soft lane (Ace) needs the 2 (hard 9 → 11) | 3 | 9 (soft 19) | 2 | 4 | 6.1 % | 8.2 % | 44A → 4/49 = 8.2 %; 7AA → 4/49 = 8.2 %; 62A → 3/49 = 6.1 % |
| needs an Ace | 3 | 10 (soft 20) | A | 8 | 4.1 % | 8.2 % | 433 → 4/49 = 8.2 %; 54A → 3/49 = 6.1 %; 8AA → 2/49 = 4.1 % |
| hard 12 needs the 9 | 3 | 12 | 9 | 12 | 6.1 % | 8.2 % | 444 → 4/49 = 8.2 %; 732 → 4/49 = 8.2 %; 92A → 3/49 = 6.1 % |
| hard 13 needs the 8 | 3 | 13 | 8 | 13 | 6.1 % | 8.2 % | 544 → 4/49 = 8.2 %; 742 → 4/49 = 8.2 %; 84A → 3/49 = 6.1 % |
| hard 14 needs the 7 | 3 | 14 | 7 | 14 | 6.1 % | 8.2 % | 554 → 4/49 = 8.2 %; 932 → 4/49 = 8.2 %; 76A → 3/49 = 6.1 % |
| hard 15 needs the 6 | 3 | 15 | 6 | 15 | 4.1 % | 8.2 % | 555 → 4/49 = 8.2 %; 942 → 4/49 = 8.2 %; 663 → 2/49 = 4.1 % |
| hard 16 needs the 5 | 3 | 16 | 5 | 15 | 4.1 % | 8.2 % | 664 → 4/49 = 8.2 %; 96A → 4/49 = 8.2 %; 655 → 2/49 = 4.1 % |
| hard 17 needs the 4 | 3 | 17 | 4 | 15 | 4.1 % | 8.2 % | 665 → 4/49 = 8.2 %; 962 → 4/49 = 8.2 %; 944 → 2/49 = 4.1 % |
| hard 18 needs the 3 | 3 | 18 | 3 | 15 | 6.1 % | 8.2 % | 666 → 4/49 = 8.2 %; 972 → 4/49 = 8.2 %; T53 → 3/49 = 6.1 % |
| hard 19 needs the 2 | 3 | 19 | 2 | 14 | 6.1 % | 8.2 % | 766 → 4/49 = 8.2 %; 973 → 4/49 = 8.2 %; T72 → 3/49 = 6.1 % |
| needs an Ace | 3 | 20 | A | 13 | 6.1 % | 8.2 % | 776 → 4/49 = 8.2 %; 983 → 4/49 = 8.2 %; T9A → 3/49 = 6.1 % |
| soft lane (Ace) needs the 9 (hard 2 → 11) | 2 | 2 (soft 12) | 9 | 1 | 8.0 % | 8.0 % | AA → 4/50 = 8.0 % |
| soft lane (Ace) needs the 8 (hard 3 → 11) | 2 | 3 (soft 13) | 8 | 1 | 8.0 % | 8.0 % | 2A → 4/50 = 8.0 % |
| soft lane (Ace) needs the 7 (hard 4 → 11) | 2 | 4 (soft 14) | 7 | 1 | 8.0 % | 8.0 % | 3A → 4/50 = 8.0 % |
| soft lane (Ace) needs the 6 (hard 5 → 11) | 2 | 5 (soft 15) | 6 | 1 | 8.0 % | 8.0 % | 4A → 4/50 = 8.0 % |
| soft lane (Ace) needs the 4 (hard 7 → 11) | 2 | 7 (soft 17) | 4 | 1 | 8.0 % | 8.0 % | 6A → 4/50 = 8.0 % |
| soft lane (Ace) needs the 3 (hard 8 → 11) | 2 | 8 (soft 18) | 3 | 1 | 8.0 % | 8.0 % | 7A → 4/50 = 8.0 % |
| soft lane (Ace) needs the 2 (hard 9 → 11) | 2 | 9 (soft 19) | 2 | 1 | 8.0 % | 8.0 % | 8A → 4/50 = 8.0 % |
| needs an Ace | 2 | 10 (soft 20) | A | 5 | 6.0 % | 8.0 % | 55 → 4/50 = 8.0 %; 73 → 4/50 = 8.0 %; 9A → 3/50 = 6.0 % |
| hard 12 needs the 9 | 2 | 12 | 9 | 5 | 6.0 % | 8.0 % | 66 → 4/50 = 8.0 %; 84 → 4/50 = 8.0 %; 93 → 3/50 = 6.0 % |
| hard 13 needs the 8 | 2 | 13 | 8 | 4 | 6.0 % | 8.0 % | 76 → 4/50 = 8.0 %; T3 → 4/50 = 8.0 %; 85 → 3/50 = 6.0 % |
| hard 14 needs the 7 | 2 | 14 | 7 | 3 | 8.0 % | 8.0 % | 86 → 4/50 = 8.0 %; 95 → 4/50 = 8.0 %; T4 → 4/50 = 8.0 % |
| hard 15 needs the 6 | 2 | 15 | 6 | 3 | 6.0 % | 8.0 % | 87 → 4/50 = 8.0 %; T5 → 4/50 = 8.0 %; 96 → 3/50 = 6.0 % |
| hard 16 needs the 5 | 2 | 16 | 5 | 3 | 8.0 % | 8.0 % | 88 → 4/50 = 8.0 %; 97 → 4/50 = 8.0 %; T6 → 4/50 = 8.0 % |
| hard 17 needs the 4 | 2 | 17 | 4 | 2 | 8.0 % | 8.0 % | 98 → 4/50 = 8.0 %; T7 → 4/50 = 8.0 % |
| hard 18 needs the 3 | 2 | 18 | 3 | 2 | 8.0 % | 8.0 % | 99 → 4/50 = 8.0 %; T8 → 4/50 = 8.0 % |
| hard 19 needs the 2 | 2 | 19 | 2 | 1 | 8.0 % | 8.0 % | T9 → 4/50 = 8.0 % |
| needs an Ace | 2 | 20 | A | 1 | 8.0 % | 8.0 % | TT → 4/50 = 8.0 % |
| needs an Ace | 1 | 10 | A | 1 | 7.8 % | 7.8 % | T → 4/51 = 7.8 % |
| soft lane (Ace) needs the 5 (hard 6 → 11) | 2 | 6 (soft 16) | 5 | 1 | 6.0 % | 6.0 % | 5A → 3/50 = 6.0 % |
| 7-7 waiting for the third 7 | 2 | 14 | 7 | 1 | 4.0 % | 4.0 % | 77 → 2/50 = 4.0 % |
| building (no single card clears) | 1 | 2 | – | 1 | 0.0 % | 0.0 % | 2 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 3 | – | 1 | 0.0 % | 0.0 % | 3 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 4 | – | 1 | 0.0 % | 0.0 % | 4 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 5 | – | 1 | 0.0 % | 0.0 % | 5 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 6 | – | 1 | 0.0 % | 0.0 % | 6 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 7 | – | 1 | 0.0 % | 0.0 % | 7 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 8 | – | 1 | 0.0 % | 0.0 % | 8 → 0/51 = 0.0 % |
| building (no single card clears) | 1 | 9 | – | 1 | 0.0 % | 0.0 % | 9 → 0/51 = 0.0 % |
| building (no single card clears) | 2 | 4 | – | 1 | 0.0 % | 0.0 % | 22 → 0/50 = 0.0 % |
| building (no single card clears) | 2 | 5 | – | 1 | 0.0 % | 0.0 % | 32 → 0/50 = 0.0 % |
| building (no single card clears) | 2 | 6 | – | 2 | 0.0 % | 0.0 % | 33 → 0/50 = 0.0 %; 42 → 0/50 = 0.0 % |
| building (no single card clears) | 2 | 7 | – | 2 | 0.0 % | 0.0 % | 43 → 0/50 = 0.0 %; 52 → 0/50 = 0.0 % |
| building (no single card clears) | 2 | 8 | – | 3 | 0.0 % | 0.0 % | 44 → 0/50 = 0.0 %; 53 → 0/50 = 0.0 %; 62 → 0/50 = 0.0 % |
| building (no single card clears) | 2 | 9 | – | 3 | 0.0 % | 0.0 % | 54 → 0/50 = 0.0 %; 63 → 0/50 = 0.0 %; 72 → 0/50 = 0.0 % |
| building (no single card clears) | 3 | 6 | – | 1 | 0.0 % | 0.0 % | 222 → 0/49 = 0.0 % |
| building (no single card clears) | 3 | 7 | – | 1 | 0.0 % | 0.0 % | 322 → 0/49 = 0.0 % |
| building (no single card clears) | 3 | 8 | – | 2 | 0.0 % | 0.0 % | 332 → 0/49 = 0.0 %; 422 → 0/49 = 0.0 % |
| building (no single card clears) | 3 | 9 | – | 3 | 0.0 % | 0.0 % | 333 → 0/49 = 0.0 %; 432 → 0/49 = 0.0 %; 522 → 0/49 = 0.0 % |

## 2. Boards: coverage decides the next card — exact

For a whole board the next-card fire probability is simply

> **P(next card fires) = (Σ over the distinct clearing ranks of their remaining copies) ÷ cards remaining**

— the *coverage* of the board in cards. Because a short lane has one out, *k* armed short lanes with different outs
cover about 4*k* small cards (or 16 for a ten-lane); two lanes waiting for the same rank are one lane for this purpose
(the "redundant lanes" column). E3 evaluates it for the canonical boards (fresh deck minus the board's cards):

### E3 · Boards: next-card fire probability = coverage / cards remaining (exact)

| board (lanes) | armed | distinct clearing ranks | coverage (cards) | cards left | P(next card fires) | redundant lanes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| one narrow lane (T+5 needs a 6): T+5 · – · – · – | 1 | 1 | 4 | 50 | 8.0 % | 0 |
| one ten-lane (5+6 needs a ten): 5+6 · – · – · – | 1 | 1 | 16 | 50 | 32.0 % | 0 |
| one lone Ace (needs a ten): A · – · – · – | 1 | 1 | 16 | 51 | 31.4 % | 0 |
| one lone ten (needs an Ace): T · – · – · – | 1 | 1 | 4 | 51 | 7.8 % | 0 |
| 7-7 alone (needs the third 7): 7+7 · – · – · – | 1 | 1 | 2 | 50 | 4.0 % | 0 |
| one flexible finisher (2+2+3+4): 2+2+3+4 · – · – · – | 1 | 10 | 48 | 48 | 100.0 % | 0 |
| two narrow lanes, distinct outs (6, 7): T+5 · T+4 · – · – | 2 | 2 | 8 | 48 | 16.7 % | 0 |
| two narrow lanes, SAME out (T+5 and 8+7 both need a 6): T+5 · 8+7 · – · – | 2 | 1 | 4 | 48 | 8.3 % | 1 |
| ten-lane + narrow lane: 5+6 · T+4 · – · – | 2 | 2 | 19 | 48 | 39.6 % | 0 |
| three narrow lanes (6, 7, 8): T+5 · T+4 · T+3 · – | 3 | 3 | 12 | 46 | 26.1 % | 0 |
| ten-lane + two narrow lanes: 5+6 · T+4 · T+3 · – | 3 | 3 | 22 | 46 | 47.8 % | 0 |
| flexible finisher + two narrow lanes: 2+2+3+4 · T+5 · T+4 · – | 3 | 10 | 44 | 44 | 100.0 % | 2 |
| four narrow lanes (6, 7, 8, 9): T+5 · T+4 · T+3 · T+2 | 4 | 4 | 16 | 44 | 36.4 % | 0 |
| ten-lane + three narrow lanes: 5+6 · T+4 · T+3 · T+2 | 4 | 4 | 25 | 44 | 56.8 % | 0 |
| two ten-lanes (redundant) + two narrow lanes: 5+6 · 4+7 · T+3 · T+2 | 4 | 3 | 22 | 44 | 50.0 % | 1 |
| 7-7 + three narrow lanes: 7+7 · T+4 · T+3 · T+2 | 4 | 3 | 10 | 44 | 22.7 % | 1 |
| flexible finisher + three narrow lanes: 2+2+3+4 · T+5 · T+4 · T+3 | 4 | 10 | 42 | 42 | 100.0 % | 3 |
| flexible finisher + ten-lane + two narrow lanes: 2+2+3+4 · 5+6 · T+4 · T+3 | 4 | 10 | 42 | 42 | 100.0 % | 3 |
| two flexible finishers + two narrow lanes: 2+2+3+4 · 3+3+3+2 · T+5 · T+4 | 4 | 9 | 40 | 40 | 100.0 % | 11 |
| two flexible finishers + ten-lane + narrow lane: 2+2+3+4 · 3+3+3+2 · 5+6 · T+4 | 4 | 9 | 40 | 40 | 100.0 % | 11 |
| three flexible finishers + narrow lane: 2+2+3+4 · 3+3+3+2 · A+A+4+4 · T+5 | 4 | 9 | 38 | 38 | 100.0 % | 19 |
| four flexible finishers: 2+3+3+3 · 2+2+2+5 · A+A+4+4 · A+A+3+5 | 4 | 7 | 36 | 36 | 100.0 % | 21 |
| one partial finisher, hard 12 (3+3+3+3: every card but a ten clears): 3+3+3+3 · – · – · – | 1 | 8 | 32 | 48 | 66.7 % | 0 |
| partial finisher (hard 12) + three narrow lanes: 3+3+3+3 · T+5 · T+4 · T+2 | 4 | 8 | 29 | 42 | 69.0 % | 3 |
| partial finisher (hard 16, 4+4+4+4) + three narrow lanes: 4+4+4+4 · T+5 · T+3 · T+2 | 4 | 7 | 25 | 42 | 59.5 % | 0 |
| partial finisher (hard 12) + ten-lane + two narrow lanes: 3+3+3+3 · 5+6 · T+4 · T+5 | 4 | 9 | 42 | 42 | 100.0 % | 2 |
| two partial finishers (hard 12) + two narrow lanes: 3+3+3+3 · 6+2+2+2 · T+5 · T+4 | 4 | 8 | 26 | 40 | 65.0 % | 10 |
| three partial finishers (hard 12) + ten-lane: 3+3+3+3 · 6+2+2+2 · A+A+5+5 · 4+7 | 4 | 9 | 38 | 38 | 100.0 % | 16 |
| four partial finishers (hard 12): 3+3+3+3 · 6+2+2+2 · A+A+5+5 · A+A+4+6 | 4 | 7 | 20 | 36 | 55.6 % | 21 |

Reading E3: two narrow lanes 16.7 %, three 26.1 %, four 36.4 % — roughly +9 points per narrow lane — while one ten-lane
is worth 30 points on its own (ten-lane + three narrow lanes: 56.8 %). 7-7 is the weakest armed short lane (2 copies
left; it takes a four-lane board *down* to 22.7 %), level with the three-card lanes whose out has two copies on the board
(2/49). A hard-12 partial finisher covers 32 of 48 cards by itself (66.7 %: only a ten misses); four of them cover
everything but the tens (55.6 %), and three of them plus a ten-lane cover **every** card — complete coverage without a
flexible finisher. Any flexible finisher makes the next card a certainty; the question then is not whether the board
fires but how the fires are *ordered* (§3).

## 3. Chains of four: how likely, how much — exact

E4 draws the next four cards without replacement from the remaining deck. A card that clears no standing lane ends the
chain (a non-clearing placement resets the streak, so a miss is final); a card that can clear a lane is fired, and the
lane choice per card is either the **best choice** (maximising the expected base + streak points over the four cards — a
small exact DP) or the **greedy lane** (the lane that pays most right now, i.e. the "fire" policy of
`src/engine/chainReadiness.ts`, which the engine's chain features use). The streak starts at 0; the streak points of a
completed chain of 4 are 250 + 500 + 1,000 = 1,750. `chainReadiness.computeChainStats` on the same boards gives exactly
the greedy column's P(≥1), P(≥2), P(≥3) and expected streak bonus — the test checks it for all 29 boards.

### E4 · Chains from canonical boards, streak 0, next 4 cards without replacement, a miss ends the chain (exact)

| board | P(≥1) | P(≥2) | P(≥3) | P(4 = all four) | E[streak pts] best choice | E[streak pts] greedy lane | E[total pts] best choice | P(4) greedy lane |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| one narrow lane (T+5 needs a 6) | 8.0 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 32 | 0.00 % |
| one ten-lane (5+6 needs a ten) | 32.0 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 128 | 0.00 % |
| one lone Ace (needs a ten) | 31.4 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 125 | 0.00 % |
| one lone ten (needs an Ace) | 7.8 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 31 | 0.00 % |
| 7-7 alone (needs the third 7) | 4.0 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 24 | 0.00 % |
| one flexible finisher (2+2+3+4) | 100.0 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 867 | 0.00 % |
| two narrow lanes, distinct outs (6, 7) | 16.7 % | 1.4 % | 0.0 % | 0.00 % | 4 | 4 | 76 | 0.00 % |
| two narrow lanes, SAME out (T+5 and 8+7 both need a 6) | 8.3 % | 0.5 % | 0.0 % | 0.00 % | 1 | 1 | 37 | 0.00 % |
| ten-lane + narrow lane | 39.6 % | 5.3 % | 0.0 % | 0.00 % | 13 | 13 | 193 | 0.00 % |
| three narrow lanes (6, 7, 8) | 26.1 % | 4.6 % | 0.4 % | 0.00 % | 14 | 14 | 138 | 0.00 % |
| ten-lane + two narrow lanes | 47.8 % | 12.4 % | 1.5 % | 0.00 % | 38 | 38 | 285 | 0.00 % |
| flexible finisher + two narrow lanes | 100.0 % | 33.4 % | 4.7 % | 0.00 % | 107 | 54 | 1,136 | 0.00 % |
| four narrow lanes (6, 7, 8, 9) | 36.4 % | 10.1 % | 1.9 % | 0.19 % | 37 | 37 | 231 | 0.19 % |
| ten-lane + three narrow lanes | 56.8 % | 21.6 % | 5.2 % | 0.61 % | 86 | 86 | 423 | 0.61 % |
| two ten-lanes (redundant) + two narrow lanes | 50.0 % | 23.2 % | 7.2 % | 1.07 % | 105 | 105 | 430 | 1.07 % |
| 7-7 + three narrow lanes | 22.7 % | 3.5 % | 0.3 % | 0.01 % | 10 | 10 | 127 | 0.01 % |
| flexible finisher + three narrow lanes | 100.0 % | 49.5 % | 14.4 % | 1.97 % | 215 | 105 | 1,362 | 0.56 % |
| flexible finisher + ten-lane + two narrow lanes | 100.0 % | 77.9 % | 32.5 % | 5.90 % | 416 | 225 | 1,712 | 1.95 % |
| two flexible finishers + two narrow lanes | 100.0 % | 100.0 % | 49.8 % | 10.44 % | 603 | 371 | 2,615 | 2.05 % |
| two flexible finishers + ten-lane + narrow lane | 100.0 % | 100.0 % | 86.5 % | 28.25 % | 965 | 564 | 3,109 | 7.69 % |
| three flexible finishers + narrow lane | 100.0 % | 100.0 % | 100.0 % | 37.17 % | 1,122 | 855 | 3,935 | 10.53 % |
| four flexible finishers | 100.0 % | 100.0 % | 100.0 % | 100.00 % | 1,750 | 1,750 | 5,255 | 100.00 % |
| one partial finisher, hard 12 (3+3+3+3: every card but a ten clears) | 66.7 % | 0.0 % | 0.0 % | 0.00 % | 0 | 0 | 550 | 0.00 % |
| partial finisher (hard 12) + three narrow lanes | 69.0 % | 31.4 % | 8.9 % | 1.23 % | 135 | 71 | 812 | 0.37 % |
| partial finisher (hard 16, 4+4+4+4) + three narrow lanes | 59.5 % | 23.7 % | 6.0 % | 0.74 % | 97 | 97 | 644 | 0.74 % |
| partial finisher (hard 12) + ten-lane + two narrow lanes | 100.0 % | 65.0 % | 22.9 % | 3.53 % | 313 | 216 | 1,451 | 1.30 % |
| two partial finishers (hard 12) + two narrow lanes | 65.0 % | 41.7 % | 16.5 % | 2.91 % | 216 | 146 | 1,124 | 0.60 % |
| three partial finishers (hard 12) + ten-lane | 100.0 % | 82.9 % | 62.1 % | 33.38 % | 851 | 851 | 2,787 | 33.38 % |
| four partial finishers (hard 12) | 55.6 % | 30.2 % | 16.0 % | 8.23 % | 237 | 237 | 1,161 | 8.23 % |

What E4 says:

* **Four narrow lanes almost never chain.** Four armed lanes each waiting for a small rank complete the chain **0.19 %**
  of the time (= 4!·4⁴ / (44·43·42·41), the four outs must arrive in the next four cards) and are worth **37 streak
  points** in expectation. A ten-lane among them: 0.61 % and 86 points; two ten-lanes (waiting for the same ten) + two
  narrow: 1.07 % and 105 points. 7-7 + three narrow lanes: 0.01 % and 10 points. Of the boards in E4 made of short
  lanes only (every lane 1–3 cards), none is worth more than those 105 streak points.
* **A flexible finisher multiplies the chain.** Flexible finisher + three narrow lanes: 1.97 % and **215 points**;
  finisher + ten-lane + two narrow: **5.9 % and 416 points**; two finishers + two narrow: 10.4 % and 603; two finishers
  + ten-lane + narrow: **28 % and 965**; three finishers + narrow: 37 % and 1,122; four finishers: 100 % and 1,750 (plus
  3,505 base points — E[total] 5,255 over four cards).
* **Partial finishers count too — a sure lane is not required.** A hard-12 partial finisher (clears on everything but a
  ten) + three narrow lanes: 1.23 % and **135 points** — already more than any short-lane board; a hard-16 partial
  (4+4+4+4) + three narrow: 0.74 % and 97; a hard-12 partial + ten-lane + two narrow (complete coverage): 3.5 % and
  **313**; two hard-12 partials + two narrow: 2.9 % and 216; **four hard-12 partials: 8.2 % and 237** (a chain of 4 =
  four non-tens in a row, 20·19·18·17 / (36·35·34·33)); **three hard-12 partials + a ten-lane: 33 % and 851** (exactly one
  ten among the next four cards, and every card fires). The engine's five-card 800s are partial finishers 4.4 times as
  often as flexible ones (M7), so these are the boards that matter in practice.
* **Keep the sure one for last.** The greedy lane spends the 800-point finisher on a card that could also have cleared a
  400-point narrow lane, and the narrow lane then has to fire on its own. On "finisher + three narrow" that cuts P(4)
  from 1.97 % to **0.56 %** and the expected streak points from 215 to **105**; on "finisher + ten-lane + two narrow" from
  5.9 % to 1.95 % (416 → 225); on "two finishers + ten-lane + narrow" from 28 % to 7.7 % (965 → 564). The same holds
  for partial finishers: "hard-12 partial + three narrow" 1.23 % → 0.37 % (135 → 71), "+ ten-lane + two narrow" 3.5 % →
  1.3 % (313 → 216), "two partials + two narrow" 2.9 % → 0.6 % (216 → 146). The optimal rule on these boards is: while
  more cards are to come, clear the narrow lane whenever the card allows it and use the finisher only when nothing else
  clears; on the last card of the horizon take the highest-paying lane. (The engine's chain-readiness features assume the
  greedy lane; its search, not the features, decides the order.)
* **The streak is a five-card-hand business** — exactly as the phase-10/11 findings said from the other direction — but
  the hand does not have to be a *sure* one: among the boards in E4, every four-armed board without a four-card lane is
  worth ≤ 105 streak points, every four-armed board with one is worth 97–1,750, and the difference between a partial
  and a flexible finisher in the same company is a factor of about 1.5 (135 vs 215; 313 vs 416).

## 4. What the production engine does — measured

**Set-up.** `p4open` (= production optimal-7's search without the no-avoidable-bust rule; the highest-scoring engine of
the 2026-09-26 tournament, 8,814 on VALIDATION 470,000–470,999) played VALIDATION decks **470,000–470,214**
(**215 decks, 11,149 decisions**; 1,210 s of play single-threaded in two `play` runs of 600 s budget each, 108 ms per
decision on this machine). Before every decision the wrapper recorded `computeChainStats(cols, deck, n, streak, cr)` on
the true chance node (the dealt card put back into the deck, so `p1` is the probability that *this* card scores on
*this* board — armedLanes, p1/p2/p3, eBonus1–3, deadLanes, premiumArmed), the streak, cards left, STAYs left, the lane
codes and the number of flexible finishers on the board (`flex`); after the move (`onStep`) the outcome: `STEP.scored /
bust / basePoints / streakBonus / flags` and the streak after. **Every one of the 215 scores equals the score saved for
p4open in `sim-results/tournament/final-1000.json`** (mean 8,790.9 on these decks, standard error ±88; 52 of 215 games
had a bust, 163 were perfect) — the wrapper changed no decision. Everything below is one engine on 215 decks: the
standard error of the per-game streak points (1,522) is ±46; shares of thousands of decisions are good to a percentage
point, shares of a few dozen chains of 4 are not.

**p1 = 1 is not the same as "a flexible finisher".** `p1` is the probability that the dealt card clears *some* lane. It is
1 when a flexible finisher is on the board — and also, without one, when every rank still in the deck is the out of some
ordinary lane, which happens late in the deck (the extreme case: one card left, and it is the out). The tables below keep
the two apart with the logged `flex` column (the first version of this report did not).

### 4.1 How often the board is armed, and whether the card scores (M1–M3)

### M1 · Armed lanes per decision (production (optimal-7), 215 decks, 11,149 decisions)

| armed lanes | decisions | share | mean p1 (predicted) | realised P(card scored) |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 912 | 8.2 % | 0.0 % | 0.0 % |
| 1 | 2,108 | 18.9 % | 26.1 % | 18.0 % |
| 2 | 3,371 | 30.2 % | 37.2 % | 25.3 % |
| 3 | 3,301 | 29.6 % | 46.5 % | 35.7 % |
| 4 | 1,457 | 13.1 % | 53.1 % | 48.2 % |

The engine spends 8 % of its decisions with nothing armed, 60 % with two or three lanes armed and **13 % with all
four lanes armed** — 6.8 decisions per game, in every game. "Realised" is below "predicted" in every row because the
engine does not always fire when it can:

### M2 · P(the dealt card scores) by streak state: predicted p1 vs realised

| streak before the card | decisions | mean armed lanes | mean p1 (predicted) | realised: card scored | realised: card COULD score | fires declined | declined share of scoring chances |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 8,186 | 2.36 | 37.5 % | 25.9 % | 36.7 % | 882 | 29.4 % |
| 1 | 2,078 | 2.02 | 37.9 % | 35.9 % | 38.6 % | 55 | 6.9 % |
| 2 | 690 | 1.39 | 32.0 % | 31.4 % | 32.0 % | 4 | 1.8 % |
| 3 | 173 | 0.66 | 20.3 % | 18.5 % | 18.5 % | 0 | 0.0 % |
| 4 | 22 | 0.00 | 0.0 % | 0.0 % | 0.0 % | 0 | 0.0 % |

**At streak 0 the engine declines 29 % of its scoring chances** (882 of 3,000): it prefers to keep building — it is
paying for a better chain later with 400 now. Once a streak is alive it takes almost everything (7 % declined at streak
1, 2 % at streak 2, nothing at streak 3). So the predicted p1 overstates the realised firing rate by 12 points at
streak 0 and by 2 points at streak 1; from streak 2 on the two agree. The rows are by the *exact* streak before the
card: the streak-4 row is the card dealt right after a completed chain of 4 (22 decisions) — all four lanes are then
empty, so p1 = 0 by construction. The mean number of armed lanes falls with the streak (2.4 → 2.0 → 1.4 → 0.7) for a
structural reason: every clear empties a lane and no card is added to an empty lane during a chain, so after *j*
consecutive clears at most 4 − *j* lanes still hold cards. The last step of a chain therefore depends entirely on what
the one remaining lane is:

### M2b · At streak 3 exactly (three lanes just cleared, at most one lane still holds cards): what the last lane was, by its contents

| the remaining lane | decisions | share | mean p1 | realised: 4th clear | mean cards left | of which p1 = 1 (only its outs are left in the deck) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| all four lanes empty | 12 | 6.9 % | 0.0 % | 0.0 % | 16.6 | 0 |
| a lane holds cards but nothing left in the deck clears it (p1 = 0) | 46 | 26.6 % | 0.0 % | 0.0 % | 14.0 | 0 |
| a narrow lane (1–3 cards waiting for a small rank or an Ace) | 83 | 48.0 % | 22.6 % | 19.3 % | 17.0 | 7 |
| a ten-lane (1–3 cards waiting for a ten) | 25 | 14.5 % | 52.4 % | 52.0 % | 15.3 | 4 |
| a partial finisher (4 cards; some remaining ranks bust it) | 7 | 4.0 % | 46.2 % | 42.9 % | 14.4 | 0 |
| a flexible finisher (4 cards; every remaining rank clears it) | 0 | 0.0 % | 0.0 % | 0.0 % | – | 0 |
| more than one lane holds cards | 0 | 0.0 % | 0.0 % | 0.0 % | – | 0 |

At streak 3 (173 decisions) the one lane that can still hold cards is: nothing at all 7 % of the time; a lane that no card
left in the deck can clear 27 % (a building lane, or an armed lane whose out is exhausted); **a narrow lane 48 %** (it
fires 19 % — with 17 cards left on average the deck is thin, so a narrow lane's p1 averages 23 % here, not the
fresh-deck 8 %); a ten-lane 14 % (fires 52 %); a partial finisher 4 % (fires 43 %); and **never a flexible finisher**
(0 of 173). Eleven of the 173 decisions had p1 = 1, and none of them was a finisher: in ten of them the last card of the
deck was the only out of a short lane (a lone Ace and the last card a ten — three times —, a two-card hard 12 and the
9, a three-card hard 17 and the 4, …), in one the last two cards were both tens for a two-card hard 11 — all eleven
fired, which is why the narrow and ten-lane rows fire more often than their fresh-deck probabilities suggest. The per-step conversion at streak 3 is 32 of 173 = **18.5 %**; M4's 14.7 % counts the
44 chains of 3 that the end of the deck cut off as failures.

### M3 · Calibration of p1 (all decisions; p1 = 1 split by whether a flexible finisher is on the board)

| p1 bucket | decisions | mean p1 | realised P(scored) | mean cards left |
| --- | ---: | ---: | ---: | ---: |
| 0 | 912 | 0.0 % | 0.0 % | 35.0 |
| (0, 0.1] | 862 | 8.1 % | 6.0 % | 39.0 |
| (0.1, 0.2] | 1,500 | 16.1 % | 14.1 % | 29.5 |
| (0.2, 0.35] | 2,590 | 28.3 % | 23.0 % | 27.3 |
| (0.35, 0.5] | 2,677 | 43.3 % | 32.5 % | 26.9 |
| (0.5, 0.7] | 1,454 | 59.4 % | 44.4 % | 20.7 |
| (0.7, 1) | 539 | 80.1 % | 48.1 % | 15.6 |
| 1 · a flexible finisher on the board | 138 | 100.0 % | 64.5 % | 15.3 |
| 1 · no finisher (every rank left in the deck is an out of some lane) | 477 | 100.0 % | 82.2 % | 6.2 |

The calibration table repeats the same story from the other side: p1 is the probability the card *could* score; the
realised rate is lower by the declined fires. The p1 = 1 bucket holds two very different populations. **With a flexible
finisher on the board** (138 decisions, 15 cards left on average) the engine takes the sure 800 only **64.5 %** of the
time and places the card elsewhere in the other 35.5 % — keeping the finisher. **Without one** (477 decisions, 6.2 cards
left on average; 373 of them with at most five cards left, 134 on the very last card of the deck) p1 = 1 means that the
few ranks still in the deck are all outs of ordinary lanes, and the engine fires 82 % of the time. The finisher-bearing
cases are the smaller part (22 %) of the p1 = 1 bucket.

### 4.2 Chains: how many, how they end, where they break (M4–M5)

### M4 · Chains: how many, how they end

| chain length | chains | per game | ended by a non-scoring placement | ended by STAY + non-scoring placement | ended by a bust | alive at the end of the game |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1,372 | 6.38 | 1,327 | 0 | 4 | 41 |
| 2 | 530 | 2.47 | 473 | 0 | 0 | 57 |
| 3 | 185 | 0.86 | 141 | 0 | 0 | 44 |
| 4 | 32 | 0.15 | 22 | 0 | 0 | 10 |

P(chain reaches 4 | it reached 1) = 1.5 %; | reached 2 = 4.3 %; | reached 3 = 14.7 %.

| step | P(next card also scores) | excluding chains cut by the end of the game |
| --- | ---: | ---: |
| 1 → 2 | 35.3 % | 35.9 % |
| 2 → 3 | 29.0 % | 31.4 % |
| 3 → 4 | 14.7 % | 18.5 % |

Per game: 6.4 isolated clears, 2.5 chains of 2, 0.86 chains of 3, **0.15 chains of 4** (32 in 215 games). Chains do not
end in busts (4 busts ended a chain, all of length 1) and never through a STAY: 1,963 of the 2,119 chains ended with a
plain non-clearing placement and 152 were still alive when the game ended. Among the chains that got to play the next
card, the realised step probabilities are **35.9 % (1 → 2), 31.4 % (2 → 3) and 18.5 % (3 → 4)**; counting the 41 / 57 /
44 chains cut off by the end of the deck as failures gives 35.3 / 29.0 / 14.7 % (the "P(chain reaches 4 | …)" line above
is of the second kind). Compare the exact E4 for a board of four narrow lanes: P(≥2 | ≥1) = 10.1/36.4 = 28 %,
P(≥3 | ≥2) = 19 %, P(4 | ≥3) = 10 % — the engine's boards are better than four narrow lanes (they carry ten-lanes and
four-card lanes) and it chooses its lanes.

### M5 · The board when a chain of 2 or 3 broke (bust or non-scoring placement)

| chain length at the break | breaks | armed lanes 0 / 1 / 2 / 3 / 4 | mean p1 at the break | card could have scored (declined) | break was a bust | break used a STAY | a flexible finisher was on the board |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 2 | 473 | 58 / 203 / 212 / 0 / 0 | 20.5 % | 0.8 % | 0.0 % | 0.0 % | 0.6 % |
| 3 | 141 | 58 / 83 / 0 / 0 / 0 | 11.3 % | 0.0 % | 0.0 % | 0.0 % | 0.0 % |

When a chain of 2 breaks, at most two lanes hold cards (58 / 203 / 212 breaks with 0 / 1 / 2 armed lanes) and the mean
p1 was 20.5 %; when a chain of 3 breaks at most one lane holds cards (58 / 83 with 0 / 1 armed) and the mean p1 was
11.3 %. In 0.8 % of the chain-2 breaks the card could have scored and the engine declined; a flexible finisher was on
the board in 0.6 % of them. In other words **chains die of empty boards, not of mistakes**: the card that breaks a chain
usually had nothing to hit.

### 4.3 Four lanes armed (M6)

### M6 · Decisions with all four lanes armed

| decisions | per game | games with ≥ 1 | mean p1 | realised: this card scored | next 4 cards fired 0 / 1 / 2 / 3 / 4 | all four fired | mean streak pts over the next 4 cards |
| ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| 1,457 | 6.78 | 215 / 215 | 53.1 % | 48.2 % | 755 / 362 / 215 / 93 / 32 | 32 (2.2 %) | 123 |

With all four lanes armed the card scores 48 % of the time (predicted 53 %); the next four cards fire 0 / 1 / 2 / 3 / 4
times in 52 / 25 / 15 / 6 / 2 % of the cases. **A four-armed board fires all four only 2.2 % of the time** (32 of
1,457; the exact figures: four narrow lanes 0.19 %, four hard-12 partial finishers 8.2 %, finisher + ten-lane + two
narrow 5.9 %) and is worth 123 streak points over the next four cards on average (exact: 37 for four narrow lanes, 86
with a ten-lane, 135 with a hard-12 partial finisher, 215 with a flexible finisher, 237 for four hard-12 partials).

### 4.4 What clears, and how long a build takes (M7–M8)

### M7 · Clears by kind (3,115 clears, 14.49 per game)

| kind | clears | share | streak points attached |
| --- | ---: | ---: | ---: |
| 3-card 21 (400) | 2,119 | 68.0 % | 219,250 |
| A + ten (400) | 534 | 17.1 % | 51,750 |
| five-card hand (800) from a partial finisher | 150 | 4.8 % | 20,250 |
| 4-card 21 (400) | 137 | 4.4 % | 17,500 |
| five-card 21 (1,000) | 130 | 4.2 % | 11,500 |
| five-card hand (800) from a flexible finisher | 34 | 1.1 % | 6,250 |
| 7-7-7 (600) | 11 | 0.4 % | 750 |

Flexible finishers: 1.6 % of all clears; five-card hands (800 or 1,000): 10.1 %. Fires declined (the card could have cleared a lane, the engine placed it elsewhere): 941 – by streak 0/1/2/3/4: 882 / 55 / 4 / 0 / 0.

| cards in the clearing hand | clears | share |
| ---: | ---: | ---: |
| 2 | 534 | 17.1 % |
| 3 | 2,130 | 68.4 % |
| 4 | 137 | 4.4 % |
| 5 | 314 | 10.1 % |

Five-card hands are 10.1 % of all clears (4.8 % partial finishers at 800, 4.2 % five-card 21s at 1,000, 1.1 % flexible
finishers at 800): the four-card lanes that §3 shows to be the key to a chain of 4 finish one clear in ten, and
**flexible finishers only 1.6 %** — the engine builds a partial finisher 4.4 times as often as a sure one (150 vs 34
five-card 800s). Two-card A+T clears are 17 % (534 in 215 games: 2.5 per game of a possible 4).

### M8 · Build length: non-scoring cards before a chain starts (mean 3.73, median 3)

| non-scoring cards before the chain | chains | share |
| --- | ---: | ---: |
| 1 | 403 | 19.0 % |
| 2 | 375 | 17.7 % |
| 3 | 356 | 16.8 % |
| 4 | 292 | 13.8 % |
| 5 | 235 | 11.1 % |
| 6 | 188 | 8.9 % |
| 7–10 | 245 | 11.6 % |
| 11+ | 25 | 1.2 % |

A chain starts after a median of 3 (mean 3.7) non-scoring cards; 19 % of chains start on the very next card after the
previous chain ended.

### 4.5 Where the streak points come from, and the setup scorecard (M9–M10)

### M9 · Streak points by final chain length (327,250 streak points = 1522 per game = 17.3 % of the score)

| chain length | chains | streak points | share of streak points |
| ---: | ---: | ---: | ---: |
| 2 | 530 | 132,500 | 40.5 % |
| 3 | 185 | 138,750 | 42.4 % |
| 4 | 32 | 56,000 | 17.1 % |

Streak points are 17 % of the score (1,522 of 8,791 per game): **40 % from chains of 2, 42 % from chains of 3, 17 %
from chains of 4.** The 4-chains are rare (0.15 per game) but each is worth 1,750.

### M10 · Setup scorecard: boards with streak 0, by (armed lanes, p1; p1 = 1 split by finisher); realised streak points of the chain that starts with this card

| armed lanes | p1 bucket | decisions | mean cards left | card fired | mean streak pts | mean chain length | P(chain ≥ 2) | P(chain = 4) | mean base pts of the chain |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0 | 666 | 40.6 | 0.0 % | 0.0 | 0.00 | 0.0 % | 0.0 % | 0 |
| 1 | (0, 0.1] | 518 | 41.4 | 5.0 % | 0.0 | 0.05 | 0.0 % | 0.0 % | 20 |
| 1 | (0.1, 0.2] | 246 | 18.4 | 11.8 % | 0.0 | 0.12 | 0.0 % | 0.0 % | 50 |
| 1 | (0.2, 0.35] | 310 | 33.2 | 9.0 % | 0.0 | 0.09 | 0.0 % | 0.0 % | 43 |
| 1 | (0.35, 0.5] | 108 | 15.9 | 13.0 % | 0.0 | 0.13 | 0.0 % | 0.0 % | 65 |
| 1 | (0.5, 0.7] | 22 | 7.6 | 4.5 % | 0.0 | 0.05 | 0.0 % | 0.0 % | 18 |
| 1 | (0.7, 1) | 5 | 5.0 | 0.0 % | 0.0 | 0.00 | 0.0 % | 0.0 % | 0 |
| 1 | 1 · a flexible finisher on the board | 4 | 1.0 | 100.0 % | 0.0 | 1.00 | 0.0 % | 0.0 % | 800 |
| 1 | 1 · no finisher (every rank left in the deck is an out of some lane) | 39 | 1.5 | 87.2 % | 0.0 | 0.87 | 0.0 % | 0.0 % | 349 |
| 2 | (0, 0.1] | 65 | 41.8 | 7.7 % | 0.0 | 0.08 | 0.0 % | 0.0 % | 31 |
| 2 | (0.1, 0.2] | 562 | 34.8 | 15.1 % | 3.6 | 0.17 | 1.4 % | 0.0 % | 68 |
| 2 | (0.2, 0.35] | 494 | 23.0 | 18.6 % | 7.6 | 0.22 | 3.0 % | 0.0 % | 91 |
| 2 | (0.35, 0.5] | 723 | 28.7 | 20.6 % | 7.3 | 0.24 | 2.9 % | 0.0 % | 100 |
| 2 | (0.5, 0.7] | 185 | 12.5 | 16.8 % | 4.1 | 0.18 | 1.6 % | 0.0 % | 91 |
| 2 | (0.7, 1) | 83 | 11.8 | 16.9 % | 18.1 | 0.24 | 7.2 % | 0.0 % | 142 |
| 2 | 1 · a flexible finisher on the board | 20 | 13.0 | 50.0 % | 87.5 | 0.85 | 35.0 % | 0.0 % | 580 |
| 2 | 1 · no finisher (every rank left in the deck is an out of some lane) | 78 | 3.8 | 69.2 % | 157.1 | 1.32 | 62.8 % | 0.0 % | 592 |
| 3 | (0, 0.1] | 4 | 28.5 | 0.0 % | 0.0 | 0.00 | 0.0 % | 0.0 % | 0 |
| 3 | (0.1, 0.2] | 136 | 33.6 | 11.0 % | 5.5 | 0.13 | 2.2 % | 0.0 % | 53 |
| 3 | (0.2, 0.35] | 827 | 29.2 | 25.5 % | 17.5 | 0.32 | 5.8 % | 0.0 % | 132 |
| 3 | (0.35, 0.5] | 785 | 28.1 | 35.3 % | 38.2 | 0.48 | 10.7 % | 0.0 % | 210 |
| 3 | (0.5, 0.7] | 523 | 21.7 | 38.4 % | 47.3 | 0.55 | 14.0 % | 0.0 % | 244 |
| 3 | (0.7, 1) | 182 | 13.9 | 33.0 % | 60.4 | 0.52 | 14.3 % | 0.0 % | 249 |
| 3 | 1 · a flexible finisher on the board | 36 | 17.1 | 44.4 % | 118.1 | 0.81 | 25.0 % | 0.0 % | 478 |
| 3 | 1 · no finisher (every rank left in the deck is an out of some lane) | 108 | 9.8 | 56.5 % | 326.4 | 1.47 | 50.9 % | 0.0 % | 713 |
| 4 | (0.1, 0.2] | 18 | 33.3 | 16.7 % | 13.9 | 0.22 | 5.6 % | 0.0 % | 89 |
| 4 | (0.2, 0.35] | 266 | 30.3 | 26.3 % | 19.7 | 0.33 | 5.6 % | 0.0 % | 133 |
| 4 | (0.35, 0.5] | 462 | 28.8 | 39.6 % | 49.8 | 0.57 | 14.7 % | 0.0 % | 242 |
| 4 | (0.5, 0.7] | 449 | 25.8 | 55.2 % | 112.5 | 0.90 | 26.3 % | 0.9 % | 396 |
| 4 | (0.7, 1) | 177 | 19.8 | 70.6 % | 278.2 | 1.44 | 45.8 % | 5.6 % | 721 |
| 4 | 1 · a flexible finisher on the board | 27 | 23.2 | 81.5 % | 416.7 | 1.74 | 48.1 % | 14.8 % | 933 |
| 4 | 1 · no finisher (every rank left in the deck is an out of some lane) | 58 | 16.4 | 87.9 % | 689.7 | 2.40 | 75.9 % | 24.1 % | 1183 |

STAYs: 387 (1.80 per game), 0 of them while a streak was alive, mean cards left at a STAY 24.8.

The scorecard reads as a price list for a board when the streak is 0 (the chain that *starts* with this card, 0 if the
card does not score). The p1 = 1 rows are split, and the two halves are different animals:

* **four lanes armed and a flexible finisher on the board** (27 decisions, 23 cards left on average) → **417 streak
  points + 933 base points, a 4-chain 14.8 % of the time**;
* **four lanes armed, p1 = 1 without a finisher** (58 decisions, 16 cards left: every rank still in the deck is somebody's
  out) → **690 + 1,183, a 4-chain 24.1 %** — the richest row of the table, and a late-deck phenomenon, not a finisher;
* four armed at 0.7 < p1 < 1 → 278; at 0.5 < p1 ≤ 0.7 → 113; at 0.35 < p1 ≤ 0.5 → 50 (*interpretation:* this bucket is
  any four-armed board in that range — 462 decisions, 29 cards left on average, no finisher in any of them, 262 with
  four distinct out ranks; four fresh narrow lanes would sit at 36.4 %, and the bucket's realised fire rate is 39.6 %);
* three armed with a flexible finisher → 118 (36 decisions), three armed with complete coverage and no finisher → 326
  (108 decisions, 10 cards left); two armed with a finisher → 88 (20), with complete coverage → 157 (78, 4 cards left).

Nothing with at most two armed lanes and p1 < 1 is worth more than 18 streak points, and a single armed lane is worth 0
(its clear can only start a chain, never continue one: a chain needs a second armed lane). STAYs: 387 (1.80 per game),
at 24.8 cards left on average, **none while a streak was alive**.

## 5. Rules of thumb (each labelled exact or measured)

1. **(exact)** A short lane waits for exactly one rank. A lane on **hard 11 without an Ace, or a lone Ace, fires 32 %**
   of the time (16 tens); **every other armed lane of 1–3 cards fires 8 %** (4 copies of its rank), 6 % if one copy of that
   rank is already on the board, 4 % if two are (7-7, and three-card lanes such as 6+6+3, 6+5+5, 9+4+4, 8+A+A).
2. **(exact)** **A four-card lane at hard ≤ 11 always fires** (800, or 1,000 with the card that makes 21). At hard 12 it
   fires on two cards in three (everything but a ten), at hard 16 on one in three, at hard 20 only on an Ace (4–8 %).
3. **(exact)** Add coverage: P(next card fires) = clearing cards ÷ cards left. Two narrow lanes with different outs
   16.7 %, three 26.1 %, four 36.4 %; a ten-lane adds ~30 points (ten-lane + three narrow lanes = 56.8 %); two lanes
   waiting for the same rank count once (8.3 % together). A hard-12 partial finisher alone is 66.7 %; three of them plus a
   ten-lane cover every card.
4. **(exact)** Boards of short lanes only almost never chain: four narrow lanes complete a chain of 4 **0.19 %** of the
   time (E[streak] 37 points), with a ten-lane 0.61 % (86), two ten-lanes + two narrow 1.07 % (105) — no short-lane board
   in E4 is worth more than about a hundred streak points. **A chain of 4 needs four-card lanes, sure or partial:** a
   hard-12 partial finisher + three narrow lanes 1.2 % (135); two partials + two narrow 2.9 % (216); four hard-12
   partials 8.2 % (237); three partials + a ten-lane 33 % (851); a flexible finisher + three narrow 2.0 % (215); finisher
   + ten-lane 5.9 % (416); two finishers + ten-lane 28 % (965).
5. **(exact)** **Keep the sure one for last.** Spending the flexible finisher on a card that could clear a narrow lane
   cuts P(4) by 3–4× (2.0 % → 0.56 % on finisher + three narrow; 5.9 % → 1.95 % with a ten-lane) and halves the streak
   points (215 → 105; 416 → 225); the same for a partial finisher (1.2 % → 0.37 %, 135 → 71). While more cards are to
   come, clear the narrow lane; use the finisher when nothing else clears or on the last card.
6. **(measured)** The engine has all four lanes armed on 13 % of its decisions (6.8 per game) and **fires all four 2.2 %
   of those times** — 0.15 chains of 4 per game, 32 in 215 games — collecting 123 streak points per four-armed board.
7. **(measured)** At streak 0 the engine **declines 29 % of its scoring chances** to keep building; with a streak alive it
   declines 7 % (streak 1), 2 % (streak 2), 0 % (streak 3). Predicted p1 overstates the realised firing rate by 12 points
   at streak 0 and by 2 at streak 1. With a flexible finisher on the board the sure 800 is taken **64.5 %** of the time
   (138 decisions); p1 = 1 *without* a finisher (477 decisions, 6 cards left on average) fires 82 %.
8. **(measured)** Chains die of empty boards: at streak 3 (173 decisions) the one lane that can still hold cards is empty
   7 % of the time, holds cards nothing can clear 27 %, is a narrow lane 48 % (fires 19 %), a ten-lane 14 % (fires 52 %),
   a partial finisher 4 % (fires 43 %) and **never a flexible finisher**; the 11 "p1 = 1" cases were the last card(s) of
   the deck being the out. **P(4 | 3) = 18.5 %** per step (14.7 % when the 44 chains cut off by the end of the deck count
   as failures), P(3 | 2) = 31 % (29 %), P(2 | 1) = 36 % (35 %); chains never end in a STAY and almost never in a bust.
9. **(measured)** Streak points are 17 % of the score (1,522 per game): 40 % from chains of 2, 42 % from chains of 3,
   17 % from chains of 4. Five-card hands are 10 % of all clears — partial finishers 4.8 %, five-card 21s 4.2 %,
   flexible finishers 1.1 % (1.6 % of clears counting their 1,000s).
10. **(measured)** Price list at streak 0: four armed lanes with a flexible finisher ≈ 420 streak points (+930 base,
    4-chain 15 %; 27 decisions); four armed with p1 = 1 and no finisher (late deck, every remaining rank an out) ≈ 690
    (+1,180, 24 %; 58 decisions); four armed at 0.7 < p1 < 1 ≈ 280; at p1 ≈ 0.6 ≈ 110; any four-armed board at
    0.35 < p1 ≤ 0.5 ≈ 50 (*interpretation:* mostly four lanes with distinct small-rank outs, no finisher); three armed
    with a finisher ≈ 120, three armed with complete coverage ≈ 330; anything with ≤ 2 armed lanes and p1 < 1 ≤ 18; a
    single armed lane 0. Build length before a chain: median 3 cards.

## 6. Caveats

* Part 1 uses a fresh deck minus the board's cards. Late in a game the remaining deck differs (fewer tens or an
  exhausted rank change every figure); the formula of §2 and the DP of §3 take any deck, and the measured p1 of part 2
  is always computed from the exact remaining deck. The "exact" claims about boards cover the 29 boards listed in E3/E4,
  not every board.
* Part 2 is one engine on 215 decks; chains of 4 are counted in dozens. The engine is `p4open` — production's search
  without the no-avoidable-bust safety rule, the tournament's best average; the shipped `optimal` scores differently on
  348 of the 1,000 tournament decks (35 %): p4open +48.9 per game, paired standard error 20.9, 95 % confidence interval
  ±41. **Naming:** `p4open` became production (optimal-7) on 2026-09-26 — `scripts/engines.ts` now labels it
  "= optimal-7"; `optimal` in the main tree is the same engine, while in the worktree this was measured in, `optimal`
  still meant the previous rule-on build. What was measured is exactly the engine `engineSpec('p4open')` builds. The wrapper reads `computeChainStats` under the
  greedy "fire" policy, the same one the engine's features use.
* "Flexible finisher" is judged against the remaining deck at the time (a four-card lane at hard 12 with all 16 tens
  gone would count); "declined" means a clearing placement existed and the engine chose another move, which is often the
  right move — the tournament score says so — not an error.
* `setups.json` stores every decision row with non-integer columns at 6 decimals; the bucket edges carry a 10⁻⁹
  tolerance, and both the `report` command and the test assert that the stored rows re-aggregate to exactly the tables
  above (an independent re-aggregation of the written file was byte-identical).

## 7. Revision notes (after review)

* **p1 = 1 was conflated with "a flexible finisher".** Only 138 of the 615 p1 = 1 decisions had one; the other 477 were
  late-deck complete coverage. M3 and M10 now split the bucket by the logged `flex` column, and M2b classifies the last
  lane by its actual contents (lane code) instead of by p1 — all 11 "p1 = 1 at streak 3" cases were short lanes with the
  last card(s) of the deck as their out, not finishers. The headline "four armed lanes with a flexible finisher ≈ 600
  streak points, 4-chain 21 %" was wrong: the finisher-bearing rows return 417 / 14.8 %; the 690 / 24.1 % belong to the
  no-finisher, late-deck rows.
* **M2's streak-3 row mixed in the 22 streak-4 decisions** (`Math.min(3, streak)`); the rows are now by exact streak 0–4
  and M2 and M2b agree (173 decisions, mean armed 0.66, p1 20.3 %, realised 18.5 %, not 195 / 0.59 / 18.0 / 16.4).
* **"Without a sure lane four armed lanes are worth about a hundred streak points" was over-generalised** from boards of
  short lanes; seven partial-finisher boards were added to E3/E4 (four hard-12 partials: 237; three + a ten-lane: 851),
  and §3, §4.3 and rules 4–5 now say so.
* **The JSON did not exactly reproduce the bucketed tables** (rows at 4 decimals, buckets on full-precision floats whose
  k/n sums landed a hair above 0.35 / 0.7); rows are now stored at 6 decimals and the bucket edges are tolerant, which
  moves 14 + 14 decisions into the buckets their exact fractions belong to (M3: 2,590 / 2,677 / 1,454 / 539).
* Rule 1 now includes the 4.1 % three-card lanes with two copies of their out on the board; P(4 | 3) is quoted per step
  (18.5 %) with the deck-end-censored 14.7 % alongside; the "four narrow lanes" reading of the (0.35, 0.5] bucket is
  labelled an interpretation; the ±41 of the p4open–optimal comparison is labelled a 95 % confidence interval.
