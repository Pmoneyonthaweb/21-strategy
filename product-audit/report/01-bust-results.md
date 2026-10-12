## 52 Card Bust – results

**Mode.** `bust` = "52 Card Bust" = the repository's **Triumph 21** rules, version `r130489e2`. The product names do not
appear in the repository, so this mapping is **INFERRED and must be confirmed by the owner** (ENGINE_MANIFEST.json
`modes.bust.mappingStatus`).

**Engines.** Last Gen = `optimal-6@6c036de`, Latest = `optimal-8@a15df05` (script name `optimal`), Experimental =
`optimal-8-maze-v1c@a15df05` (`optimal@m=maze-lin-v1c`).

**Decks.** One set of 1,000 fresh decks, `bust-final-1000`, set hash `826b7688…2fe9b3`. Every engine played the same
deck order, deck *i* against deck *i*. None of the 2,050 audit decks matches any known repository deck: 0 matches in
7,893,806 comparisons. The check covers about 3.94 million deck indices from the repository's deck generators, each
checked in both deck makeups, plus 13,806 decks from the repository's deck files (decks/INDEPENDENCE.txt; the 3.94
million is auditor arithmetic from its per-source lines). It covers the deck sources listed in that file. No audit
deck was used for training or tuning, so these are validation results, not exploratory ones ([BM] §2).

**Source key** (used in the notes below):
[S] = `product-audit/BENCHMARK_SUMMARY.json`, key `modes.bust…`;
[CSV] = `product-audit/BENCHMARK_RESULTS.csv`, rows with `mode = bust`;
[M] = `ENGINE_MANIFEST.json`; [BM] = `BENCHMARK_METHOD.md`; [F] = `FIXES.md`;
[RG] = `regressions/REGRESSIONS-final-<pair>.md`; [SV] = `survey-versions.md`; [SR] = `survey-rules.md`.
All of these are under `product-audit/`.
[H] = `maze/HANDOFF.md` and [MR] = `maze/docs/REPORT.md`, at the repository root.
"Auditor arithmetic" marks a number I computed from the cited files. It was not a predeclared result.

### In brief

- **All three engines are valid in this mode.** Each one played all 1,000 decks with 0 crashes, 0 invalid moves,
  0 timeouts and 0 avoidable busts. For Latest, "0 timeouts" uses the timings of a decision-identical re-run: in the
  original run, 48 games exceeded 10 s while the laptop slept, a measurement artefact (section 6).
- An independent rules scorer accepted every game it replayed: all 1,000 Latest and 1,000 Experimental games, and
  1,000 replays of Last Gen's HEAD copy. Last Gen's deck 0153, where that copy plays differently, was checked by
  re-playing the historical engine's own moves on it (section 6). The app's own rules engine re-played the same games
  with 0 mismatches and 0 illegal moves (section 6).
- **Latest vs Last Gen.** The average score is not measurably different: +15.1 points, 95 % interval −3.75 to +33.7.
  Latest does reach **9,000 or more** more often: 50.4 % vs 47.1 % of decks, +3.3 percentage points, p ≈ 6 × 10⁻⁶
  (a secondary test; section 2). This is consistent with Latest's design objective, an internal bonus for reaching
  9,000, but this audit did not isolate the cause (section 3).
- **Experimental vs Latest.** There is no measurable difference on these 1,000 decks: −7.65 points, interval
  −78.4 to +60.15. Results on individual decks swing far more, in both directions. The repository's earlier and larger
  tests found about +53 to +59 points. This test was too small to confirm or rule out a gain of that size.
- **Timer.** A time-limited version of this mode is not implemented in the repository. Under its rules the clock does
  not change the score (ASSUMED). These numbers therefore measure strategy quality, not timed play.

### 1. Results per engine (1,000 decks each)

| | Last Gen | Latest | Experimental |
|---|---:|---:|---:|
| Engine ID | `optimal-6@6c036de` | `optimal-8@a15df05` | `optimal-8-maze-v1c@a15df05` |
| Games attempted / finished without failure | 1,000 / 1,000 | 1,000 / 1,000 | 1,000 / 1,000 |
| Failures: crash (exception) / timeout / invalid action | 0 / 0 / 0 | 0 / 0 ⁴ / 0 | 0 / 0 / 0 |
| Accepted by the independent reference scorer | 1,000 ¹ | 1,000 | 1,000 |
| **Mean score (headline)** | **8,755.55** | **8,770.65** | **8,763.00** |
| Median | 8,900 | 9,000 | 9,000 |
| Standard deviation | 1,368.69 | 1,351.36 | 1,377.63 |
| Minimum ² | 0 | 0 | 0 |
| 10th percentile | 6,950 | 7,000 | 7,050 |
| 25th percentile | 8,100 | 8,100 | 8,150 |
| 75th percentile | 9,550 | 9,550 | 9,550 |
| 90th percentile | 10,300 | 10,250 | 10,200 |
| Maximum | 12,650 | 12,650 | 13,300 |
| Busts per game | 0.320 | 0.315 | 0.297 |
| Games with at least one bust | 23.6 % | 23.6 % | 21.8 % |
| Avoidable busts (a non-busting move or Hold existed) | 0 | 0 | 0 |
| Deck completed (all 52 cards) | 99.2 % | 99.2 % | 98.9 % |
| Bust-out (3rd bust ends the game) | 0.8 % (8 games) | 0.8 % (8) | 1.1 % (11) |
| Holds used per game (2 allowed) | 1.774 | 1.792 | 1.752 |
| Perfect rate (deck completed with 0 busts, +1,000) | 76.4 % | 76.4 % | 78.2 % |
| Longest streak, mean (consecutive clears) | 2.835 | 2.836 | 2.825 |
| Streak bonus points per game | 1,470.75 | 1,473.25 | 1,437.00 |
| Hands per game: 21 (400 pts) | 13.093 | 13.112 | 13.168 |
| Hands per game: 7-7-7 (600) | 0.035 | 0.034 | 0.035 |
| Hands per game: five-card hand (800) ³ | 0.757 | 0.754 | 0.731 |
| Hands per game: five-card 21 (1,000) | 0.657 | 0.665 | 0.671 |
| Search fallbacks (decision answered with a one-ply value because the search did not finish depth 1) | 0 | 0 | 0 |

*Sources:* [S] `engines.{lastgen,latest,experimental}`: `gamesAttempted`, `failures`, `headlineScore`, `bustsPerGame`,
`gamesWithAnyBust`, `avoidableBustsPerGame`, `deckCompletionRate`, `bustOutRate (3 busts)`, `holdsUsedPerGame`,
`perfectRate`, `longestStreakMean`, `streakPointsMean`, `handsPerGame`, `searchFallbacksTotal`.
Bust-out game counts and the avoidable-bust totals come from [CSV] (`deck_completed`, `avoidable_busts`).
The reference-scorer results come from `reference/verify-final.csv` (status `OK`, 1,000 rows per bust engine).
Point values and the Perfect and Hold rules come from [SR] §2. The meaning of a search fallback is from the counter's
comment in `src/engine/strategyEngineV2.ts:578-582`.

¹ Last Gen's replays for the scorer come from HEAD's frozen copy of the same engine (revision 6c036de cannot write
replays; [SV] §5). That copy matches the historical run on 999 of 1,000 decks, on all 28 recorded result fields; the
match is not move by move ([S] `parityLastGenHistoricalVsHeadCopy.fieldsCompared`). The exception, deck
`bust-final-0153`, is checked directly: the historical engine's moves on that deck, recorded in the 6c036de worktree,
were re-played by the Python scorer (`reference/verify-parity153.log`: score 11,400, 27 fields, 0 mismatches) and by
the app's rules engine (`reference/appReplay-parity153.json`) ([F] F7, F14; section 6).
² Deck `bust-final-0130` scored 0 for all three engines. Each engine busted three times within 25 cards without
completing a single hand ([CSV]). The reference scorer verified it. It is a genuine game result, not a failure.
³ The four hand types do not overlap. Auditor check: Latest's base hand points, 6,533 per game
(`results/final-retime/run.log`), equal 13.112 × 400 + 0.034 × 600 + 0.754 × 800 + 0.665 × 1,000.
⁴ After the decision-identical re-timing. Under the original, sleep-affected timings 48 Latest games had a decision
over 10 s and would have counted as timeout failures ([S] `latestRetime.originalTimingTimeouts`; [F] F6; section 6).

**Experimental was benchmarked alone.** The app's fallback from the maze model to Latest's model (used if the maze model
is missing or mis-tagged) was not in the benchmark path ([M] Experimental engine, `fallback`). So no "Experimental with
Latest fallback" result exists or is needed. The "search fallbacks" row above is a different, internal search event.

**How failures count.** The rules were fixed before the run ([BM] §4; [S] `failureRules`). A game that crashes,
contains an invalid move, or has any single decision over 10,000 ms counts as a failure. A failure **scores 0 in the
headline**, and the game stays in the results. **There were no failures in this mode** ([S] `failures` = [];
`failures` per engine all 0; for Latest after the re-timing, note ⁴). So the statistics for completed games only are
identical to the headline:

| | Last Gen | Latest | Experimental |
|---|---:|---:|---:|
| Headline (failures = 0): n / mean / median / SD | 1,000 / 8,755.55 / 8,900 / 1,368.69 | 1,000 / 8,770.65 / 9,000 / 1,351.36 | 1,000 / 8,763.00 / 9,000 / 1,377.63 |
| Completed games only: n / mean / median / SD | 1,000 / 8,755.55 / 8,900 / 1,368.69 | 1,000 / 8,770.65 / 9,000 / 1,351.36 | 1,000 / 8,763.00 / 9,000 / 1,377.63 |

*Source:* [S] `engines.*.headlineScore` and `engines.*.completedOnlyScore`. The percentiles, minimum and maximum also
agree. Every one of the 3,000 games is saved in [CSV], one row per game. Each row records `engine_id` and `revision`;
no game was dropped or re-picked.

### 2. Head-to-head on identical decks

Each difference below is "newer engine minus older engine" on the same deck, averaged over 1,000 decks. The 95 %
interval is a paired bootstrap: 10,000 resamples of whole decks, seed 20,261,007, percentile interval ([S]
`pairs[].bootstrap`). "Substantially worse" means the newer engine scored at least 1,000 points below the older one on
the same deck. Counts at 500 points are also shown. "Substantially better" is the mirror image.

| | Latest − Last Gen | Experimental − Latest | Experimental − Last Gen |
|---|---:|---:|---:|
| **Mean paired difference** | **+15.1** | **−7.65** | **+7.45** |
| 95 % paired bootstrap interval | **[−3.75, +33.7]** | **[−78.4, +60.15]** | **[−63.3, +76.15]** |
| Interval half-width (auditor arithmetic) | ±18.7 | ±69.3 | ±69.7 |
| Median paired difference | 0 | 0 | 0 |
| SD of the per-deck difference | 298.92 | 1,111.78 | 1,126.01 |
| Wins / ties / losses (newer engine) | 115 / 803 / 82 | 370 / 276 / 354 | 409 / 222 / 369 |
| Substantially worse, ≥ 1,000 points | 17 (1.7 %) | 121 (12.1 %) | 131 (13.1 %) |
| Substantially worse, ≥ 500 points | 40 (4.0 %) | 233 (23.3 %) | 249 (24.9 %) |
| Substantially better, ≥ 1,000 points | 10 (1.0 %) | 137 (13.7 %) | 142 (14.2 %) |
| Substantially better, ≥ 500 points | 58 (5.8 %) | 241 (24.1 %) | 262 (26.2 %) |

*Source:* [S] `pairs[]` (`meanPairedDiff`, `bootstrap95`, `medianPairedDiff`, `sdPairedDiff`, `wins`/`ties`/`losses`,
`substantiallyWorse`, `substantiallyBetter`).

**Wins/ties/losses count the decks on which one engine scored more than another engine on the identical deck. They
are engine-versus-engine comparisons, not win rates against customers or against opponents on any third-party
platform.**

**Paired yes/no outcomes.** For each outcome the table gives the newer engine's rate, then the older engine's rate.
Next come the decks where only the newer engine, or only the older one, achieved it. Last is the exact McNemar p-value.

| Outcome | Latest vs Last Gen | Experimental vs Latest | Experimental vs Last Gen |
|---|---|---|---|
| Perfect | 76.4 % vs 76.4 %; 4 / 4; p = 1.0 | 78.2 % vs 76.4 %; 75 / 57; p = 0.1387 | 78.2 % vs 76.4 %; 76 / 58; p = 0.1417 |
| Score ≥ 9,000 | **50.4 % vs 47.1 %; 43 / 10; p < 0.0001** ⁵ | 50.5 % vs 50.4 %; 114 / 113; p = 1.0 | 50.5 % vs 47.1 %; 138 / 104; p = 0.0337 |
| Score ≥ 10,000 | 15.1 % vs 15.6 %; 10 / 15; p = 0.4244 | 15.1 % vs 15.1 %; 76 / 76; p = 1.0 | 15.1 % vs 15.6 %; 75 / 80; p = 0.7481 |
| Bust-out (3 busts) | 0.8 % vs 0.8 %; 0 / 0; p = 1.0 | 1.1 % vs 0.8 %; 6 / 3; p = 0.5078 | 1.1 % vs 0.8 %; 6 / 3; p = 0.5078 |
| Any bust | 23.6 % vs 23.6 %; 4 / 4; p = 1.0 | 21.8 % vs 23.6 %; 57 / 75; p = 0.1387 | 21.8 % vs 23.6 %; 58 / 76; p = 0.1417 |

*Source:* [S] `pairs[].binaryOutcomes` (`newShare`, `oldShare`, `onlyNew`, `onlyOld`, `mcnemarExactP`).
⁵ The summary rounds this p-value to `0.0`, at four decimals. Recomputed with the exact two-sided binomial test on
the 43 / 10 split, p ≈ 5.6 × 10⁻⁶ (auditor arithmetic).

"Any bust" is the complement of "Perfect" in this mode, because a game without a bust always completes the deck. The
two rows are therefore the same test. That leaves 4 distinct outcomes × 3 pairs = 12 tests. At that many tests a
single p ≈ 0.03 is weak evidence. A Bonferroni threshold would be 0.05 / 12 ≈ 0.004 (auditor arithmetic). **Only
Latest's ≥ 9,000 gain over Last Gen clears any reasonable correction.**

These yes/no tests were not part of the predeclared method. [BM] §5 lists only the mean paired difference,
wins/ties/losses, the bootstrap interval and the substantially-worse counts. So they are **secondary analyses**. The
≥ 9,000 outcome is the one that Latest's documented design target points to, and its p-value stays below the
Bonferroni threshold for all 12 tests.

### 3. What the numbers mean

**Latest vs Last Gen: same average, more games reaching 9,000.**
- The average difference is +15.1 points, with an interval from −3.75 to +33.7. It includes zero, so **Latest is not
  measurably better on average**. This comparison is precise: its half-width is about ±19 points.
- Latest finishes at 9,000 or more on 50.4 % of decks vs 47.1 % for Last Gen. On 43 decks only Latest reached 9,000;
  on 10 decks only Last Gen did. A difference of +3.3 percentage points this lopsided is very unlikely by chance
  (p ≈ 6 × 10⁻⁶).
- Reaching 10,000 or more is not significantly different: 15.1 % vs 15.6 %, p = 0.42. The Perfect, any-bust and
  bust-out rates are identical (76.4 %, 23.6 % and 0.8 % for both); busts per game are 0.315 vs 0.320.
- **Likely reason (consistent with the evidence, not proven): Latest's design objective.** Latest's endgame maximises
  expected final score **plus a 1,500-point internal bonus for finishing at 9,000 or more** (`endgameTarget {score
  9000, bonus 1500}`). It also avoids busting moves whenever a non-busting move exists. Last Gen's endgame maximises
  plain expected score over every move ([M] `engines[].search`; [SV] §1 caveat and §2; objectives as listed in [RG]
  Latest−Last Gen). The bonus is an internal search term, not a game rule; it never changes the score.
  - This audit did not separate the bonus from the safe-only endgame, from whether the endgame solve finishes, or from
    code changes between the revisions (see below and section 4).
  - The repository's own earlier test (phase 14, not re-run by this audit) compared Latest with `safectl`, which
    differs from Latest by the `tbonus=1500` setting. It found the 9,000+ rate +2.2 percentage points higher
    [+1.1, +3.4], with the mean −1.3 [−13.3, +11.0] ([SV] §2 and draft manifest table).
  - Whether 9,000 matters commercially (a prize line, a leaderboard tier) is for the owner to confirm.
- **From code reading (of HEAD's copy of the code; [SV] §1, marked [I]), the two engines should make different moves
  only when 12 or fewer cards remain.** That is the only point at which the exact endgame solver is consulted. The
  benchmarked Last Gen ran revision 6c036de, whose `strategyEngineV2.ts` differs from HEAD's (`source-hashes.json`), so
  this code reading does not directly cover it. Everything observed is consistent with it. They tie on 803 of 1,000
  decks. In all 20 investigated cases (the 10 largest losses and 10 largest gains), the first real difference came at
  card 41 to 47 of 52 ([RG] Latest−Last_Gen).
- On those 20 cases the exact solver judged the first differing move under plain expected score. It found 10 cases
  better for Latest and 10 worse. Under that measure the expected gaps add up to +331.7 points, against a realised
  total of −900 points ([RG] "Summary per pair"). The realised gaps are mostly the luck of the later cards.
  - In 9 of the 10 cases where Latest's move was worse in plain expectation, Latest's own objective preferred the move
    it played. Those moves are consistent with being the price of the 9,000 objective ([RG] own-objective diagnostics).
  - One case is not explained by that objective: on deck `bust-final-0352` Latest's move was 834.5 points worse in
    exact expectation, and Latest's own objective also preferred the other move. [RG] states the most likely cause as a
    hypothesis: Latest's in-game exact solve did not finish within its search budget (40,000 states per decision plus
    2,000,000 pondered states). The audit did not confirm this.
  - **In all 10 cases where Latest's move was better in plain expectation, Last Gen's own objective (plain expected
    score) also preferred Latest's move.** [RG] gives the same likely cause, as a hypothesis: Last Gen's in-game exact
    solve did not finish within the same budget, and its ordinary search decided instead ([RG] decks 0456, 0272, 0585,
    0258, 0027, 0639, 0903, 0904, 0572, 0813). So part of the Latest − Last Gen difference may come from whether the
    endgame solve finishes, not only from the 9,000 objective. Not confirmed by this audit.
- The repository has an earlier, uncommitted local study of a similar pair: optimal-8 against a frozen optimal6 copy,
  run at `33c3913+dirty` (not the 6c036de code benchmarked here). It reports +9 (−3 … +22) on 2,000 decks ([SV] §1).
  It points the same way, but it is unverified and is not used here.

**Experimental vs Latest: no measurable difference here, with much larger swings on individual decks.**
- The mean difference is −7.65 points, interval −78.4 to +60.15. The median is 0. Experimental wins 370 decks, ties
  276 and loses 354. **On these 1,000 decks there is no measurable difference in average score.**
- Experimental's score spread is about the same as Latest's (SD 1,377.63 vs 1,351.36) and so are its percentiles. What
  differs is how a given deck turns out. The SD of the per-deck difference is **about 1,112 points**, against about 299
  for Latest − Last Gen. On 12.1 % of decks Experimental scores at least 1,000 below Latest, and on 13.7 % at least
  1,000 above.
- **Likely reason: Experimental departs from Latest early in the game.** The two engines run the same search ([M]:
  identical `searchSha256`). They differ only in the model that scores positions at the end of the search. So they
  can pick different moves where the two choices are nearly equal. The repository's own study found the first
  differing moves typically within 1–15 points of each other in both engines' own search values ([MR] Part 2). In the
  20 investigated Experimental − Latest cases, the first real difference came at card 2 to 29 ([RG]
  Experimental−Latest). From then on the cards fall onto a different board, and the final scores differ by luck as
  much as by skill. The repository's study found the same pattern: median first difference at card 7 on its
  1,000-deck set ([MR] Part 2). The audit's 20 cases were chosen for their extreme outcomes, so they illustrate this
  pattern but do not measure how common it is.
- Rollouts of the first differing move in the 20 largest swings found:
  - 17 of 20 within noise (consistent with near-equal choices);
  - 1 confirmed worse for Experimental: deck `bust-final-0678`, −727.3 points, interval [−1,001.5, −453.1];
  - 2 confirmed better: decks `bust-final-0326` (+532.8) and `bust-final-0223` (+305.7).

  About one "confirmed" result in 20 is expected by chance ([RG] Experimental−Latest). The rollouts continue both
  moves with a fixed, reduced Latest engine (Latest's model, 300 nodes), so they judge Experimental's moves by
  Latest's style of later play. "Confirmed" means the 95 % interval excludes zero under that fixed policy; it is not
  an exact evaluation ([RG] Experimental−Latest, Method).
- Style: Experimental busts slightly less and earns slightly fewer streak points (table 1). The bust difference is
  not significant: Perfect is +1.8 percentage points (p = 0.14), and bust-outs are 11 vs 8 (p = 0.51). The
  streak-point difference was not tested.

**Experimental vs Last Gen** also shows no measurable average difference: +7.45, interval −63.3 to +76.15. The
≥ 9,000 rate is +3.4 percentage points (p = 0.034, which does not survive the multiple-test correction above). That
is expected, because Experimental inherits Latest's 9,000-target endgame.

**The repository's earlier, larger evidence for Experimental (context, not re-run by this audit).**
The repository's research pipeline compared the same two engines: identity B = `optimal@m=maze-lin-v1c` vs identity
A = `optimal`. It used the repository's own deck generator, on a cloud machine with 3–4 threads.

| Deck set (repository) | Decks | Experimental − Latest | 95 % interval | Source |
|---|---:|---:|---|---|
| final-1000 | 1,000 | +49.8 | [−23.9, +118.7] | [MR] Part 2 (judged inconclusive) |
| final2-5000 | 5,000 | **+58.8** | **[+28.1, +91.0]** | [H]; [MR] Part 4; independently re-checked [+26.5, +90.0] (`maze/docs/VERIFICATION.md`) |
| final3-1000 | 1,000 | +13.2 | [−58.3, +85.0] | [MR] Part 6 (preliminary) |
| final4-5000 | 5,000 | **+53.2** | **[+22.0, +85.0]** | [H]; [MR] Part 7 |
| **this audit:** bust-final-1000 | 1,000 | **−7.65** | **[−78.4, +60.15]** | [S] `pairs[1]` |

The repository also reports +74 on 800 development decks. It labels that result selection-biased ([MR] Part 4; the
figure itself is in Part 2), so it is left out here. The audit did not check whether the search code at the
repository's test revisions (c7e2195 and 1f38ea7) is byte-identical to a15df05. The Experimental model file is recorded as frozen at c7e2195 ([M]).

**What this 1,000-deck test can and cannot detect.**
- The interval half-width is about **±69 points**. For 80 % power, a true difference needs to be about **±99 points**
  (2.80 × SE 35.3) before a test of this size reliably detects it (auditor arithmetic).
- The repository's claimed gain, about +53 to +59 points, or about 0.6–0.7 % of the average score, is **smaller than this
  test's resolution**. Even if that gain is real, a 1,000-deck test would often produce an interval that includes
  zero. This audit therefore **neither confirms nor refutes** it.
- Detecting +50 points with 80 % power at this per-deck spread would need about 3,900 paired decks (auditor
  arithmetic). The repository estimated about 4,300 at its spread ([MR] Part 2).
- The audit's estimate (−7.65) is lower than the repository's two 5,000-deck results combined (+56.0). The gap is
  1.7 standard errors (z = −1.71, p ≈ 0.09; auditor arithmetic). That is not a statistically significant
  contradiction, but **the audit did not independently replicate the gain**.

**Pooled estimate (auditor arithmetic across different deck sets; not a predeclared result).** This is an
inverse-variance average of three independent results: this audit and the repository's two 5,000-deck confirmation
runs, final2-5000 and final4-5000. Each standard error is taken from its reported interval as SE = half-width / 1.96.
Each weight is 1 / SE².

| Input | Mean | Half-width | SE | Weight share |
|---|---:|---:|---:|---:|
| this audit (bust-final-1000) | −7.65 | 69.28 | 35.34 | 9.4 % |
| final2-5000 | +58.8 | 31.45 | 16.05 | 45.4 % |
| final4-5000 | +53.2 | 31.50 | 16.07 | 45.3 % |
| **Pooled** | **+50.0** | 21.2 | 10.81 | 95 % interval **[+28.9, +71.2]** |

- The three results are statistically compatible: Cochran's Q = 3.00 on 2 degrees of freedom, p ≈ 0.22.
- Adding the repository's two 1,000-deck results (final-1000 and final3-1000) gives +47.3 [+27.7, +66.8], with
  Q = 3.94 on 4 degrees of freedom, p ≈ 0.41.
- Caveats:
  - The pooled figure assumes one common true effect and the same engines in every run.
  - The 5,000-deck inputs come from the repository's own pipeline, not from this audit. It has 91 % of its weight
    from those inputs.
  - It mixes different deck generators and machines.
  - Those repository runs used other code revisions (c7e2195 for final2, 1f38ea7 for final4), on cloud containers with
    4 threads ([MR] Parts 4 and 7).
- **Read it as:** on the repository's own evidence, a small Experimental gain of roughly +50 points per game is
  plausible. This audit's own decks do not show it, and this audit did not replicate it. The pooled figure should
  **not** be cited as an audited, demonstrated benefit.

### 4. Computing budget (equal-budget check)

All three bust engines search with the **same budgets**. This shipping comparison is therefore already an
equal-budget comparison ([BM] §5).

| Setting | Last Gen | Latest | Experimental |
|---|---|---|---|
| Search configuration hash (`searchSha256`) | `d1bbf358…` | `35c6ae6d…` | `35c6ae6d…` (byte-identical to Latest) |
| Position-scoring (leaf) model | streak-full-v2 `59ddfa02…` | streak-full-v2 (same file) | maze-lin-v1c `9c3cfc93…` |
| Node budget per decision; depth schedule | 8,000; [[10,99],[16,5],[24,4],[52,3]] | same | same |
| Exact endgame | ≤ 12 cards; 40,000 states per decision; 2,000,000 pre-solved | same | same |
| Safety rules outside the endgame | `safetyFilter`, `innerSafeMoves`, `tieEpsilon 25` | same, plus `safetyTieBreak` (effectively on for both, per code) | same as Latest |
| Endgame objective | expected score, every move allowed | expected score + 1,500 × P(score ≥ 9,000), avoids busting moves whenever a non-busting move exists | same as Latest |

*Sources:* [M] `engines[].search`, `searchSha256`, `model`; [SV] §1 caveat and §2 (`endgameSafeOnly` true for Latest,
false for Last Gen; `safetyTieBreak` defaults to `safetyFilter`).

So **Experimental − Latest isolates the leaf model** alone: both ran the same a15df05 code with a byte-identical
search configuration. **Latest − Last Gen mainly reflects the endgame objective and safety settings, plus any code
changes between revisions 6c036de and a15df05.** Every `src/engine/` and `src/config/` file listed in
`source-hashes.json` except `handEvaluator.ts` differs between the two revisions; the shared value-model file
`streak-full-v2.ts` is identical. On their own, those code changes altered at least 1 of 1,000 results: HEAD's copy
of Last Gen, whose search object differs only by an explicit `endgameSafeOnly: false` ([M] `optimal6@HEAD`
`differsFromHistorical`), scored differently on deck 0153 ([F] F7).

Neither difference comes from a larger node or state budget. Measured CPU time per game (next table) shows that neither
comes from spending more computation either: Latest used about one-third less CPU per game than Last Gen's HEAD copy,
and Experimental about the same as Latest.

**Measured CPU per game – the equal-budget CPU evidence** (separate server profiles: one engine per process, one
thread, an approximately idle Apple M1, the same 25 smoke decks `bust-smoke-25` played in the same order by every
engine; not the 1,000 final decks):

| | Last Gen (HEAD copy `optimal6`) | Latest | Experimental |
|---|---:|---:|---:|
| CPU per game: mean | 6,710.7 ms | 4,456.2 ms | 4,341.8 ms |
| median | 7,391.0 ms | 4,223.7 ms | 4,436.1 ms |
| minimum – maximum | 749.5 – 14,667.6 ms | 509.9 – 9,226.8 ms | 494.5 – 11,264.8 ms |
| standard deviation | 4,871.0 ms | 3,192.3 ms | 3,260.3 ms |
| total CPU over the 25 games, relative to Latest (auditor arithmetic) | 1.506 | 1 | 0.974 |
| paired difference from Latest, mean per game, 95 % t-interval (auditor arithmetic, 25 decks) | +2,254.5 ms [+1,380.2, +3,128.8] | – | −114.4 ms [−724.4, +495.7] |
| decks on which the engine used more CPU than Latest (auditor arithmetic) | 24 of 25 | – | 12 of 25 |
| share of engine wall time spent in the between-card endgame pre-solve | 90.8 % | 86.7 % | 86.3 % |

*Sources:* `server/results/profile-bust-{lastgen,latest,experimental}.json` → `perGame[].cpuMs` (`process.cpuUsage`,
all threads of a single-thread process), `perGame[].deck` (identical deck order in all three files), and
`perGame[].ponderMs` / `perGame[].wallMs` for the pre-solve share (as in report section 05, §2.6). The paired
intervals use t(0.975, 24) = 2.064 on the per-deck differences; they are auditor arithmetic, not predeclared
statistics.

- **Experimental vs Latest: equal budget confirmed in both senses.** Identical search configuration, and no
  measurable difference in CPU per game (ratio 0.974; the paired interval includes 0).
- **Latest vs Last Gen: Latest is not buying its 9,000-rate gain with more computation.** Under the same node and
  state budgets, Last Gen's HEAD copy used about 1.5 times Latest's CPU per game. Almost all of the difference is in
  the between-card pre-solve (mean pre-solve time per game 6,102.8 vs 3,873.3 ms; auditor arithmetic from
  `perGame[].ponderMs`). Why Last Gen's pre-solve costs more was not analysed.
- **Caveats.**
  - Last Gen was profiled as HEAD's frozen copy `optimal6`, not the historical 6c036de build that produced the
    reported Last Gen scores. The copy matches the historical build's results on 999 of 1,000 decks ([F] F7), but the
    historical build's CPU per game was **not measured**. Its wall time under benchmark load (table below: mean
    6,784.89 ms, against 10,199.26 ms for the HEAD copy, [S] `engines.lastgen-headcopy`) came from different runs at
    different times on a loaded machine, so it does not establish its CPU cost.
  - 25 games per engine is a small sample. Approximate 95 % ranges for the mean CPU per game are 3.2–5.7 s (Latest),
    3.1–5.6 s (Experimental) and 4.8–8.6 s (Last Gen copy) (`HOSTING_ESTIMATE.md` §1.2).
  - The three profiles ran one after another between 14:57 and 15:04, in the period that report section 05 (§1.4)
    found up to about 1.8 times slower than later runs. Latest ran first, at the highest 1-minute load average (5.17,
    against 2.66 for Experimental and 2.31 for Last Gen at their starts; `machine.atStart.loadavg1_5_15`). If load
    slowed any profile, it slowed Latest's most, so the 1.5 ratio is unlikely to be a load artefact (hypothesis; not
    measured).

**Decision time per game (wall clock, measured under benchmark load; these are not latency figures):**

| | Last Gen | Latest (re-timed run) | Experimental |
|---|---:|---:|---:|
| Engine thinking time per game: mean | 6,784.89 ms | 5,941.55 ms | 6,888.59 ms |
| median | 5,970.85 ms | 4,242.95 ms | 5,217.70 ms |
| 90th percentile | 13,933.19 ms | 12,937.97 ms | 15,138.24 ms |
| maximum | 21,433.9 ms | 28,535.6 ms | 31,548.5 ms |
| Slowest single decision in 1,000 games | 8,827.3 ms | 7,182.5 ms | 8,464.4 ms |
| Elapsed time for all 1,000 games (7 threads) | 998.2 s | 879.1 s | 1,047.3 s |

*Sources:* [S] `engines.*."decisionMsPerGame (wall, under benchmark load)"` and `maxSingleDecisionMs`; elapsed time from
`engines[].seconds` in `results/final/bust-lastgen-6c036de.json`, `results/final-retime/bust-latest-retime.json` and
`results/final/bust-head.json`.

**These figures are not latency figures and not CPU measurements.**
- Seven games ran at once on an 8-core Apple M1 with 4 performance and 4 efficiency cores (`ENVIRONMENT.txt`). A
  game's time depends on which core it landed on and on what the other six workers were doing.
- Within a worker, a memory cache carries over from game to game ([BM] §3).
- The three runs happened at different times. Latest's timings come from a re-run on AC power. The machine was on
  battery at the environment capture before the runs (`ENVIRONMENT.txt`) and when it went to sleep, 23 s after Last
  Gen's run ended ([F] F6). Last Gen's own power state during its run was not logged, and neither was Experimental's
  (13:22–14:05).
- Per-game CPU time was **not measured in the 1,000-deck bust runs**: the raw records contain no CPU field
  (`recordFields` in `results/final/*.json` and `results/final-retime/*.json`).
- **This is a deviation from the predeclared method:** [BM] §5 promised measured CPU time per game from the benchmark
  to confirm equal budgets. That evidence comes instead from the separate single-thread server profiles in the CPU
  table above (25 smoke games per engine, Last Gen as its HEAD copy; [F] F4). The equal-budget statement therefore
  rests on the identical node and state configurations plus those profiles, not on CPU measured in the benchmark
  itself.
- Single-request latency and CPU per move come from the separate, single-threaded server profiles (server section;
  `product-audit/server/`).
- The benchmark and the server profiles both use the engines' simulation path: fixed node and state budgets, no clock
  (`chooseForSimulation`; `server/README.md`; [F] F6). The in-browser app instead uses a time budget per move:
  28 ms, 49 ms in tactical positions, plus a worker endgame with 2,500,000 states ([SV] §2, "Live settings").
- **So these strength results describe the node-budget configuration that the audit's backend API also uses
  (`server/README.md`, Bust: `chooseForSimulation`). They do not describe the current in-browser app's live,
  time-limited search, whose playing strength was not measured.**

### 5. Timer

- The repository's Triumph 21 rules give the clock **no scoring effect**: no time bonus, no penalty and no early end
  (rule assumption `no-time-scoring`, ASSUMED, `gameRules.ts:429-433`; [SR] §5). The app's optional 3-minute
  practice timer only notes when time runs out, and the game continues.
- The repository notes that the real game is timed at 3 minutes ([SR] §5, citing RULES.md:69-71).
- **A time-limited 52 Card Bust mode is not implemented in the repository.** `GameRules` has no time field, and no
  rule ends the game or changes the score on time ([SR] §5, §6).
- **Results in this section are therefore strategy quality only.** There is no time effect to model, so no "timed
  play" score is reported. No input, animation or network delays are included.
- **If the real 52 Card Bust ends play or changes the score when 3 minutes run out, these results do not describe timed
  play. The owner must confirm.**

### 6. Reproducibility and disclosures

- **Identical decks.** All engines played `bust-final-1000` (set hash `826b7688…2fe9b3`; [S] `deckSetHash`), deck *i*
  against deck *i*. The deck files and the master seed sit outside anything the engines read ([BM] §2).
- **No engine randomness.** The engines are deterministic and there is no engine seed. Results reproduce only with the
  same 7-thread block layout, because the endgame memo carries over within a block ([BM] §1, §3).
- **Engine files unchanged during the run (main checkout only).** 14 files in the main checkout (12 engine, rules and
  model files plus the runner scripts `scripts/engines.ts` and `scripts/pairedBenchmark.ts`) were hashed before and
  after the final run, and both lists are identical (`results/final/engine-files-{before,after}.sha256`;
  `results/final/run.out`: "engine files unchanged during the run"). These are the files used by Latest,
  Experimental and the parity copy (`scripts/runFinal.sh`).
  - All 14 run-time hashes equal the committed a15df05 hashes in `source-hashes.json` (auditor check). So the 14
    hashed files that ran are byte-identical to a15df05.
  - Other engine files listed in `source-hashes.json` were not hashed at run time, for example `compactGame.ts`,
    `columnTable.ts`, `gameEngine.ts`, `scoringEngine.ts`, `src/config/mazeEngine.ts` and `scripts/simulate.ts`.
  - The Latest and Experimental rows in [CSV] carry revision `5376bd5+dirty`. That was the working-tree commit at run
    time; the repository's HEAD moved on during the audit. Commit 5376bd5 differs from a15df05 only outside `src/` and
    `scripts/` (auditor check: `git diff --stat a15df05 5376bd5 -- src scripts` is empty). "+dirty" marks uncommitted
    changes to tracked files; the ones recorded at the start of the audit are four UI files (`ENVIRONMENT.txt`), none
    on the engine path.
  - The before/after hashes do not cover Latest's re-timed run, which ran after "FINAL DONE 14:13:16" (its output is
    stamped 18:36:42 UTC, i.e. 14:36 local; [S] `latestRetime.generatedAt`). That run is tied to the same code by its
    identical moves and records ([S] `latestRetime`), not by hashes.
  - Last Gen ran from a separate 6c036de worktree whose files were not hashed. Its identity rests on that detached
    worktree, which the audit never modified (`COMMANDS.md` §0), and on its run stamp `6c036de` without "+dirty"
    (`results/final/bust-lastgen-6c036de.json`, `commit`).
- **The laptop slept during Latest's run ([F] F6).**
  - The machine went into clamshell sleep on battery 23 s into Latest's run, in bursts totalling about 28 minutes
    (1,705 s, the sum of the bursts listed in F6; auditor arithmetic). All 7 workers stalled, so **48 Latest games recorded a "decision" of 10.0 to 909.8 s**
    ([S] `latestRetime.originalTimingTimeouts` = 48; [CSV] `original_max_decision_ms`, 10,010.8 to 909,759.8 ms).
  - Under the predeclared 10-second rule those 48 games would have been timeout failures scoring 0. Latest's headline
    mean would then have been **8,323.55 instead of 8,770.65** (auditor arithmetic from [CSV]).
  - The simulation path has no wall-clock dependence, so moves and scores were unaffected. To show this, **Latest was
    re-run once on the identical decks**, awake and on AC power. **Every move and every non-timing field was
    identical**: 0 decks with record differences and 0 with move differences ([S] `latestRetime.decisionIdentical` =
    true).
  - The headline uses the re-run's valid timings. The slowest single decision was **7,182.5 ms, below the 10,000 ms
    limit**.
  - This is a disclosed deviation from "no re-runs" ([BM] §4). The re-run only replaced timings: it is not a
    best-of-two, because the games were identical. The original output is kept (`results/final/bust-head.json`).
- **Last Gen parity ([F] F7).** HEAD's frozen copy of Last Gen differs from the historical 6c036de run on 1 of 1,000
  decks: `bust-final-0153`, 11,400 (historical) vs 10,400 (HEAD copy).
  - The parity copy's mean is 8,754.55 vs 8,755.55 ([S] `parityLastGenHistoricalVsHeadCopy`;
    `engines.lastgen-headcopy`).
  - Re-running that thread block twice in each revision reproduces both numbers exactly. It is a **code difference
    between the revisions, not randomness**. The first different move is at card 43.
  - The exact solver rates the historical engine's move there 423.6 points worse in expectation. It still scored more
    on this deck through the luck of the later cards (`results/parity153/REGRESS-0153.md`).
  - As predeclared, **the historical run is the reported Last Gen result**.
- **Independent checks.**
  - A Python rules scorer, written from the rules documents only, re-played and accepted all 3,000 bust replays:
    1,000 Latest, 1,000 Experimental and 1,000 of Last Gen's HEAD copy (`reference/verify-final.csv`). The HEAD copy
    matches the reported Last Gen results on 999 decks (on the 28 recorded result fields). The reported Last Gen game
    on deck 0153 was replayed separately from the historical engine's own moves: score 11,400, 27 fields compared,
    0 mismatches (`reference/verify-parity153.log`; note ¹; [F] F7, F14). Its row in [CSV] is labelled
    "OK (historical moves re-played independently)".
  - The app's own rules engine (`applyCard`) re-played the same 3,000 bust replays, plus the deck-0153 game, as
    predeclared ([BM] §4, §6): 0 score mismatches, 0 deck mismatches, 0 illegal moves, 0 end mismatches and 0 avoidable
    busts. All busts were locally forced: 315 (Latest), 320 (HEAD copy) and 297 (Experimental), equal to the bust
    totals above, busts per game × 1,000 (`reference/appReplay-final.json`, `reference/appReplay-parity153.json`;
    `BENCHMARK_SUMMARY.json` → `appRulesEngineReplay`; [F] F15). This step was run after the report draft.
  - The hidden-information prefix test found 0 violations in 60 deck pairs per bust engine
    (`hidden-info/results.json`, `byEngine`). Last Gen was tested as its HEAD copy, whose code differs from 6c036de;
    in the benchmark that difference changed 1 of 1,000 results ([F] F7).
