# Phase 6 report – safety first, corrected scoring, 1,000 fresh decks

21 September 2026 · Apple M1 (4 performance + 4 efficiency cores), 8 GB, macOS, Node v26.9.0 · working tree on top of
commit e4fc048 (uncommitted; result files say `e4fc048+dirty`) · rules version `r130489e2` · value model
`streak-full-v2` (trained under the OLD 4th-clear reward – see "Limitations").

All scores are simulated under the configured rules. Expected values are averages over unseen card orders: no engine
can promise zero busts or a minimum score on every deck, and nothing here claims to.

> **Update after this report.** Sections 1–9 describe the phase-6 decision as it was made: the safety-first policy
> `sf` was promoted by the predeclared criteria. Afterwards the user asked for *the best engine that doesn't bust*:
> of the two tested policies that never make an avoidable bust, `p4safe` scored better, and **Optimal now runs
> `p4safe`** (`optimal-3`). See [section 10](#10-after-the-final-test--optimal-switched-to-p4safe).

## 1. Result

**The predeclared criteria promoted the safety-first policy** (later replaced by `p4safe`, section 10). On the same 1,000 fresh decks, against the frozen previous production policy:

| | previous policy (`p4frozen`) | **Optimal (`sf`, promoted)** | change (95 % paired bootstrap CI) |
|---|---|---|---|
| Perfect (all 52 cards, zero busts) | 75.7 % | **81.0 %** | **+5.3 pp (+2.5 … +8.0)** |
| games with any bust | 24.3 % | **19.0 %** | −5.3 pp |
| busts per game | 0.386 | **0.245** | **−0.141 (−0.184 … −0.097)**, −37 % |
| games with 2 busts / ended on the 3rd | 11.9 % / 1.2 % | 4.5 % / 0.5 % | −7.4 pp / −0.7 pp |
| avoidable immediate busts (all games) | 198 | **0** | |
| mean final score | 8,766 | 8,645 | **−120.6 (−205.2 … −37.5)** |
| median | 8,850 | 8,750 | |
| average of the worst 10 % · P5 · P10 | 6,485 · 6,800 · 7,200 | 6,068 · 6,350 · 6,900 | lower |
| ≥ 9,000 / ≥ 10,000 / ≥ 11,000 | 47.1 / 14.3 / 3.0 % | 41.8 / 14.3 / 1.7 % | −5.3 / 0.0 / −1.3 pp |

**This is a safety/score TRADEOFF, not an improvement in both.** The promoted policy completes the deck without a bust
more often and busts 37 % less, and pays for it with about 120 points per game on average and a lower bottom decile
(the worst 10 % of games average 417 points less). The previous policy's 198 avoidable busts were deliberate: once
the Perfect bonus was gone it used a life to clear a clogged column – usually a good trade for points, forbidden now.

All 1,000 deck pairs completed for all three policies (3,000 runs, 0 failed games, 0 search fallbacks), in 14 min 55 s.

## 2. What changed

* **Scoring corrected.** The 4th consecutive clear pays +1,000 ("CRAZY RUN"), not +500. Observed in the recorded game;
  `streakBonusTable` [0, 250, 500, 1000]. A 5th consecutive clear is impossible with four columns. The rule is labelled
  OBSERVED (as are "STAY keeps Perfect" and "five-card 21 = 1,000 + streak bonus, no extra 400"); everything else
  keeps its ASSUMED label. The rules hash changed (`rfa8610c3` → `r130489e2`), which invalidates every rule-keyed cache
  and makes the two phase-5 research models (trained under the old reward) refuse to load.
* **Safety-first objective** (`SAFETY_FIRST`, `src/engine/strategyEngineV2.ts`): the search maximises
  *expected final score − 3,000 × expected further busts* – every bust inside the search tree and inside the EXACT
  endgame solver (last 10 cards) costs 3,000 on top of its real consequences; every search leaf is charged 3,000 ×
  the estimated risk of at least one more bust (the calibrated Perfect-probability model, applied to the board).
* **Hard rule, every tier:** never an immediate bust while a safe column or a STAY-then-play exists (search root,
  background pre-search, exact endgame plan, and the V1 emergency fallback via `enforceNoAvoidableBust`). With no
  STAY left and every column busting, the bust is locally unavoidable and counted as such.
* **Tie-breaks:** moves within 1 point keep the STAY first, then leave more remaining cards a safe landing.
* **Equal compute:** the risk-aware leaf costs 1.86 × per search node, so the promoted policy searches 4,300 nodes
  where the previous one searched 8,000 (measured with `scripts/nodeCost.ts`, interleaved on the same positions).
* **App:** Optimal (`optimal-2`) ran this policy in the input path and in the background pre-search worker (a test
  checks the shipped configuration equals the evaluated one) until the switch to `p4safe` (`optimal-3`, section 10);
  with `sf`, explanations said "safety first" instead of presenting a safety-adjusted value as an expected score; the 4th streak shows CRAZY RUN; the results tracker compares with the
  new distribution. HOLD FIRST, undo, corrections, I DIDN'T HOLD, manual STAY, replay, practice and results are
  unchanged.
* **Measurement:** the simulator now records avoidable / unavoidable busts, the first bust, decision time, search
  fallbacks and failed games per game; `scripts/finalReport.ts` reports everything below with paired CIs.

## 3. The recorded 11,000 game

`regressions/human/human-11000.json` · `npx tsx scripts/humanReplay.ts`

* One complete standard deck (52 distinct cards). The human's moves replay legally with every checkpoint
  (400 · 1,450 · 2,500 · 4,150 · 5,200 · 5,600 · 6,650 · 10,000 · 10,000) and finish at **exactly 11,000**:
  15 × 21 = 6,000 · one five-card 21 = 1,000 · streak bonuses 3,000 · Perfect 1,000 · one STAY · zero busts. Cards 47–50
  clear four columns in a row for 400 + 650 + 900 + 1,400 = 3,350. Under the old belief (4th clear +500) the same moves
  score 10,500 – a 500-point accounting difference, not a better decision.
* The same deck played by the engines, each choosing its own moves without seeing the order
  ([human-deck-engines.md](human-deck-engines.md)):

| player | final | busts | STAYs | Perfect | same move as the human |
|---|---|---|---|---|---|
| human | 11,000 | 0 | 1 | yes | – |
| previous policy | 8,350 | 0 | 2 | yes | 17 of 52 |
| **`p4safe` (Optimal now)** | 8,350 | 0 | 2 | yes | 17 of 52 |
| `sf` (Optimal until section 10) | 7,900 | 0 | 2 | yes | 10 of 52 |

  All engines keep the Perfect bonus here but spread the early cards over more columns (from card 3 on) where the
  human stacked 5 + 7 and kept the 10s together, and they spend a second STAY. On this deck the human's line produced
  more chains (card 50's CRAZY RUN). One deck says nothing about which approach is better on average; the fixture is a
  regression test and is excluded from the random test (checked).

## 4. Development and the frozen candidate

100 development decks (VALIDATION 110,000–110,099; 4 more decks for timing only). Details: [NOTES.md](NOTES.md).

* The previous policy's busts were mostly deliberate (21 of 34 avoidable on the development decks).
* The rule alone removes second busts but costs the low end; a bust penalty only inside the tree bought no measurable
  safety; with the leaf risk estimate, λ = 3,000 was best (Perfect 84 % / 83 % at equal time vs 77 %).
* A LARGER penalty made the engine less safe (λ 20,000: Perfect 64 %, 0.51 busts/game): the search exploits the
  errors of the risk model when it is weighted too heavily. Safety-first is not "maximise the model's safety number".

Frozen before any final deck was generated, with predeclared criteria: (1) zero avoidable busts and zero failed games;
(2) promote if the paired Perfect-rate change has a 95 % CI above 0; (3) if safety were indistinguishable, promote only
on a credible score gain; (4) otherwise ship the evaluated fallback `p4safe` (previous policy + corrected rewards +
the mandatory no-avoidable-bust rule). **Outcome: (1) and (2) met → `sf` promoted.**

## 5. Final test – full table

1,000 decks from `scripts/genSafeDecks.ts` (seeded xoshiro128** Fisher–Yates with rejection sampling – no modulo bias –
over 52 card identities; master seed 202,609,211; set hash `c60a1649…68ee9f`; per-deck SHA-256 in
[decks-final-1000.json](decks-final-1000.json)); compared with 950,005 known decks (training, validation, test streams,
the human game): no overlap. Each policy sees only its state, the current card and the unseen counts; the deck array
never reaches a policy (tests: same observable history → same decisions). Every game is scored with the corrected
rules; `p4frozen` still DECIDES with the old +500. Run once: [final-1000.json](final-1000.json) (per-deck records),
table: [final-report.md](final-report.md). The CIs in this table are normal-approximation paired intervals; section 1
quotes the paired bootstrap intervals (4,000 deterministic resamples of deck pairs) from the same file – they differ only in the last digit.

| metric | p4frozen | **sf (promoted)** | p4safe (fallback) | Δ sf (95 % paired normal CI) | Δ p4safe (95 % paired normal CI) |
|---|---|---|---|---|---|
| Mean | 8,766 | **8,645** | 8,724 | −120.6 (−204.4 … −36.8) | −41.5 (−72.1 … −11.0) |
| Median | 8,850 | 8,750 | 8,850 | | |
| Standard deviation | 1,219 | 1,309 | 1,311 | | |
| Minimum / maximum | 800 / 11,800 | 800 / 12,300 | 400 / 11,800 | | |
| Average of the worst 10 % | 6,485 | 6,068 | 6,148 | | |
| P5 / P10 | 6,800 / 7,200 | 6,350 / 6,900 | 6,500 / 7,000 | | |
| P90 / P95 | 10,200 / 10,600 | 10,200 / 10,550 | 10,200 / 10,650 | | |
| ≥ 9,000 | 47.1 % | 41.8 % | 47.1 % | −5.3 pp (−8.9 … −1.7) | 0.0 pp |
| ≥ 10,000 | 14.3 % | 14.3 % | 15.2 % | 0.0 pp | +0.9 pp |
| ≥ 11,000 | 3.0 % | 1.7 % | 2.9 % | −1.3 pp (−2.3 … −0.3) | −0.1 pp |
| **Perfect (zero-bust completion)** | 75.7 % | **81.0 %** | 77.8 % | **+5.3 pp (+2.5 … +8.1)** | +2.1 pp (+0.9 … +3.3) |
| Deck completed (no 3rd bust) | 98.8 % | 99.5 % | 99.4 % | +0.7 pp | +0.6 pp |
| Games with 1 / 2 busts | 11.2 / 11.9 % | 14.0 / 4.5 % | 15.5 / 6.1 % | +2.8 / −7.4 pp | +4.3 / −5.8 pp |
| Early termination (3rd bust) | 1.2 % | 0.5 % | 0.6 % | −0.7 pp | −0.6 pp |
| Busts per game | 0.386 | **0.245** | 0.295 | −0.141 (−0.186 … −0.096) | −0.091 |
| **Avoidable immediate busts (total)** | 198 | **0** | 0 | | |
| Locally unavoidable busts per game | 0.188 | 0.245 | 0.295 | +0.057 | +0.107 |
| STAYs per game · cards processed | 1.80 · 51.91 | 1.76 · 51.92 | 1.81 · 51.91 | | |
| Points: plain 21s | 5,214 | 5,286 | 5,209 | +71 | −5 |
| Points: special hands | 1,340 | 1,175 | 1,293 | −165 | −47 |
| Points: streak bonuses | 1,454 | 1,374 | 1,444 | −80 | −11 |
| Points: Perfect bonus | 757 | 810 | 778 | +53 | +21 |
| Runs of ≥ 2 / ≥ 3 / 4 consecutive clears per game (nested: a 4-run counts in all three) | 3.34 / 0.95 / 0.144 | 3.22 / 0.84 / 0.148 | 3.31 / 0.92 / 0.157 | | |
| Games with a CRAZY RUN (4 in a row) | 14.0 % | 14.5 % | 15.3 % | | |
| Paired wins / ties / losses vs p4frozen | – | 40.2 / 11.4 / 48.4 % | 9.1 / 77.0 / 13.9 % | | |
| Mean simulated decision time (ms, 7 threads, incl. idle endgame pre-solve) | 35.0 | 40.3 | 36.0 | | |

Reading the tradeoff:
* Where the safety comes from: second busts (11.9 % → 4.5 %) and first busts (24.3 % → 19.0 % of games).
* Where the points go: fewer five-card hands (special hands −165) and fewer 3-clear runs (streaks −80); more plain
  21s (+71) and more Perfect bonuses (+53).
* `p4safe` shows the cost of the rule alone: +2.1 pp Perfect, −0.09 busts/game, −42 points.

## 6. Latency, background work, memory (Apple M1, Node, idle, 10 games, 1.5 s between cards)

| | `sf` (shipped at the time; Optimal now = `p4safe`, section 10) | previous live path |
|---|---|---|
| input path per card: mean / p50 / p95 / p99 / max | **0.29 / 0.11 / 0.54 / 1.6 / 38.6 ms** | 11.9 / 7.0 / 41.4 / 49.2 / 49.2 ms |
| answered from the background pre-search | 379 of 520 (the rest: 91 exact endgame, 48 single-move, 2 searched on input) | – |
| background pre-search per position: mean / p95 | 89 / 223 ms | – |
| engine memory (tables) | 3.5 MB worker table + 3.5 MB live table + 32 MB endgame memo | 3.5 MB + 32 MB |
| timeouts / fallbacks | 2 of 520 decisions searched to the 28 / 49 ms deadline; 0 fallbacks | deadline-limited in ≈ 50 % (by design) |

Measured with `scripts/liveLatency.ts` in Node, not in a phone browser; no phone was measured.

## 7. Worst games and paired losses

See [worst-games-and-losses.md](worst-games-and-losses.md) (generated by `scripts/inspectGames.ts`).

**The five worst games of the promoted policy** all ended early on a third bust, and every one of those 15 busts
was *locally* unavoidable (no STAY left, no column could take the card). Whether earlier decisions caused them is a
judgement, shown with evaluated alternatives in the file; two patterns are clear:

| deck | Optimal (`sf`) | previous policy | STAYs used at cards (sf / previous) | busts at cards (sf / previous) |
|---|---|---|---|---|
| 3 | 800 | 6,700 | 16, 18 / 16, 18 | 23, 26, 30 / 21d, 36d |
| 314 | 1,200 | 9,300 | 12, 15 / 22, 31 | 22, 29, 32 / none |
| 154 | 1,600 | 6,850 | 15, 21 / 13, 24 | 24, 31, 34 / 26 |
| 24 | 2,450 | 2,000 | 12, 14 / 10, 13 | 20, 32, 35 / 16d, 29, 35 |
| 356 | 3,950 | 6,050 | 13, 18 / 13, 18 | 22, 39, 45 / 20, 39d |

`d` = a deliberate (avoidable) bust by the previous policy – a non-busting action existed. All 15 busts of the
promoted policy in these games were forced.

1. **Both STAYs spent early** (by card 12–21, with 30+ cards to come) – after that a board of high totals has no
   escape. In deck 314 the previous policy kept its STAYs until cards 22 and 31 and finished Perfect (9,300).
2. **The no-avoidable-bust rule can backfire.** In deck 3 the previous policy busted deliberately at card 21 to
   clear a clogged column (and again at card 36) and finished with 6,700; the promoted policy, forbidden to do that,
   kept the clogged column and then suffered three forced busts (800). In deck 356 the previous policy's deliberate
   bust came late (card 39), after a forced one at card 20. In deck 314 at card 21 the deeper reference (which is not bound by the
   rule) rated busting immediately ≈ 1,000 points better than the safe move the rule required. This is the mechanism
   behind the lower bottom decile (and the +0.057 locally unavoidable busts per game), and the price of the rule the
   brief requires.

**The largest paired losses** (−8,100, −5,900, −5,400, −5,250) are the same decks: the two policies part ways early
(deck 314: card 4 – a 7 on the lone 7 vs an empty column; the reference values the choice 214 points apart), and a
different game follows. A large single-deck loss after an early, close decision is variance, not proof of a mistake;
the aggregate table is the evidence.

## 8. Limitations and open rules

* ASSUMED rules still drive every number: a bust empties the column; highest award only for 7-7-7 and plain
  five-card hands; streak resets; cards left at the end score nothing; no time effects.
* The value model `streak-full-v2` was fitted under the old 4th-clear reward. The search pays the corrected +1,000
  exactly inside its horizon and the exact endgame is exact, but the leaf values do not know it; the model is kept
  (it is untagged, predates rule tagging) and labelled as such. The bust-risk model was calibrated on the phase-4
  engine's play, not on the safety-first engine's.
* The safety objective is a weighted, near-lexicographic order (one expected bust = 3,000 points), not an exact
  lexicographic optimum; a strictly lexicographic version (λ → ∞) was worse because the search exploits the
  risk model's errors.
* 1,000 decks: the Perfect-rate gain is significant (CI +2.5 … +8.0 pp), the score loss too (−205 … −37).
* The Replay screen's "exact endgame check" still ranks moves by expected score (an analysis view), not by the
  safety-first objective.
* Results depend slightly on the thread partition (the endgame memo persists within a worker); the run used 7 threads.

## 9. Reproduce

```bash
npx tsx scripts/humanReplay.ts                                          # 11,000, card by card
npx tsx scripts/humanDeckEngines.ts --engines p4frozen,p4safe,sf         # the human deck played by the engines
npx tsx scripts/genSafeDecks.ts --out sim-results/safe1000/decks-final-1000.json
npx tsx scripts/pairedBenchmark.ts --engines "p4frozen,sf,p4safe" --decks sim-results/safe1000/decks-final-1000.json --games 1000 --threads 7 --out sim-results/safe1000/final-1000.json
npx tsx scripts/finalReport.ts --from sim-results/safe1000/final-1000.json --markdown
npx tsx scripts/inspectGames.ts --from sim-results/safe1000/final-1000.json --engine sf --baseline p4frozen --worst 5 --losses 4
npx tsx scripts/liveLatency.ts --engine optimal --games 10 --ponder --think-ms 1500   # measures whatever Optimal is (sf at the time of sections 1–9)
npx vitest run src/tests/safetyFirst.test.ts
```

## 10. After the final test – Optimal switched to `p4safe`

The user asked for "the best engine that doesn't bust" as the main engine. Two tested policies never make an avoidable
bust: `sf` (safety first) and `p4safe` (the previous policy with the corrected rewards, the hard no-avoidable-bust rule
and the tie-breaks; no bust penalty, no leaf risk, the phase-4 budget of 8,000 nodes). On the same 1,000 final decks:

| | **`p4safe` (Optimal now)** | `sf` | `p4safe` − `sf` (paired bootstrap 95 % CI) |
|---|---|---|---|
| average · median | **8,724** · 8,850 | 8,645 · 8,750 | **+79.0 (−4.6 … +163.8)** – not significant at 95 % |
| average of the worst 10 % · P5 · P10 | **6,148** · 6,500 · 7,000 | 6,068 · 6,350 · 6,900 | |
| ≥ 9,000 | **47.1 %** | 41.8 % | **+5.3 pp (+1.9 … +8.8)** |
| ≥ 10,000 · ≥ 11,000 | 15.2 % · 2.9 % | 14.3 % · 1.7 % | +0.9 pp (−1.6 … +3.5) · +1.2 pp (+0.3 … +2.2) |
| head to head (same deck) | **474 wins** · 119 ties | 407 wins | |
| avoidable busts | **0** | **0** | |
| busts per game (all forced) | 0.295 | **0.245** | +0.050 (+0.012 … +0.087) |
| Perfect (no bust) | 77.8 % | **81.0 %** | −3.2 pp (−5.9 … −0.4) |
| game ended on the 3rd bust | 0.6 % | 0.5 % | |

Against the frozen previous policy, `p4safe`: −41.5 points (−71.9 … −9.9), Perfect +2.1 pp (+1.0 … +3.3), busts
−0.091/game (−0.114 … −0.068), ≥ 9,000 unchanged (47.1 %), 0 avoidable busts instead of 198.

**What this trade means.** `p4safe` gives up a little safety (3.2 pp fewer bust-free games, 0.05 more forced busts per
game) for more high scores (+5.3 pp of games at 9,000+) and a better bottom decile. Both policies never choose a bust
that could be avoided; the difference is how much future bust risk each accepts for points.

**Caveats.** (1) This choice was made AFTER the final results were seen, so these 1,000 decks are no longer an untouched
confirmation for `p4safe`: each policy's numbers are unbiased on their own, but picking the better of two on the same
decks flatters the winner slightly. A fresh deck set would confirm it. (2) The average gain over `sf` is not
significant at 95 %; the 9,000+ rate and the head-to-head point the same way. (3) Still no guaranteed floor: its worst
game on these decks was 400.

**Verification of the switch.** `OPTIMAL_PONDER_SEARCH` / `OPTIMAL_LIVE_SEARCH` = the phase-4 configurations +
`NO_AVOIDABLE_BUST` (`src/engine/strategyEngineV2.ts`); a unit test checks that the benchmark engine `optimal` equals
`p4safe` field by field, and that the production configuration makes no avoidable bust in full games and uses no
future cards. The benchmark engine `optimal` replayed the first 200 final decks with exactly `p4safe`'s scores (200 of
200 identical; [identity-optimal3-200.json](identity-optimal3-200.json)).

Latency of the app's code path (Apple M1, Node, idle, 10 games, 1.5 s between cards,
[latency-optimal3-think1500.json](latency-optimal3-think1500.json); the `sf` measurement of section 6 is now
[latency-sf-think1500.json](latency-sf-think1500.json)):

| | Optimal = `p4safe` | `sf` (section 6) |
|---|---|---|
| decision time mean · p50 · p95 · p99 · max | 0.15 · 0.12 · 0.31 · 1.13 · 1.81 ms | 0.29 · 0.11 · 0.54 · 1.61 · 38.61 ms |
| answered from the background pre-search | 382 of 520 (93 % hit rate) | 379 of 520 |
| decisions that hit the search deadline · fallbacks | 0 · 0 | 2 · 0 |
| background work per position (mean · p95) | 90 · 232 ms | 89 · 223 ms |
| memory | 3.5 MB worker table + 3.5 MB live table + 32 MB endgame memo | same |

```bash
npx tsx scripts/pairedBenchmark.ts --engines optimal --decks sim-results/safe1000/decks-final-1000.json --games 200 --threads 7 --out sim-results/safe1000/identity-optimal3-200.json
npx tsx scripts/liveLatency.ts --engine optimal --games 10 --ponder --think-ms 1500 > sim-results/safe1000/latency-optimal3-think1500.json
```

