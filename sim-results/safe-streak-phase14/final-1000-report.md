# Metric table — VALIDATION 490,000–490,999 (1,000 paired decks)

File `sim-results/safe-streak-phase14/final-1000.json` · commit ba0d9c9 · rules r130489e2 · generated 2026-09-28T05:42:22.920Z · 4 threads · {"cpu":"Intel(R) Xeon(R) Processor @ 2.10GHz","cores":4,"memoryGB":16,"node":"v22.22.2","platform":"linux"}
Intervals: Wilson 95 % for single proportions; paired bootstrap 95 % (decks resampled, 10,000 resamples, fixed seeds) for differences. Every scheduled game is included.

| measure | `safectl` | `optimal7` | `safectl@tbonus=1500` |
|---|---:|---:|---:|
| mean score | 8,836 | 8,847 | 8,835 |
| median | 8,950 | 8,900 | 9,000 |
| P5 / P10 / P90 | 6,600 / 7,000 / 10,500 | 6,750 / 7,200 / 10,350 | 6,600 / 7,000 / 10,500 |
| worst / best | 2,000 / 13,050 | 2,000 / 13,050 | 2,000 / 13,050 |
| ≥ 9,000 [Wilson 95 %] | 49.8 % [46.7 %, 52.9 %] | 48.9 % [45.8 %, 52.0 %] | 52.0 % [48.9 %, 55.1 %] |
| ≥ 9,500 | 32.7 % [29.9 %, 35.7 %] | 32.1 % [29.3 %, 35.1 %] | 32.6 % [29.8 %, 35.6 %] |
| ≥ 10,000 | 19.1 % [16.8 %, 21.7 %] | 18.3 % [16.0 %, 20.8 %] | 18.7 % [16.4 %, 21.2 %] |
| Perfect (completed, zero busts) | 78.2 % [75.5 %, 80.6 %] | 73.6 % [70.8 %, 76.2 %] | 78.1 % [75.4 %, 80.6 %] |
| any bust | 21.8 % | 26.4 % | 21.9 % |
| busts / game | 0.29 | 0.42 | 0.29 |
| avoidable immediate busts (total) | 0 | 221 | 0 |
| locally forced busts (total) | 292 | 203 | 293 |
| deck completed / all 52 cards played | 99.3 % / 99.3 % | 98.9 % / 99.4 % | 99.3 % / 99.3 % |
| cards played / game | 51.95 | 51.96 | 51.95 |
| terminal: out of lives (games) | 7 | 11 | 7 |
| failures / fallbacks | 0 / 0 | 0 / 0 | 0 / 0 |
| base-hand points / game | 6,542 | 6,557 | 6,544 |
| streak points / game | 1,512 | 1,554 | 1,510 |
| Perfect points / game | 782 | 736 | 781 |
| 2- / 3- / 4-clear runs per game | 2.44 / 0.77 / 0.18 | 2.42 / 0.82 / 0.19 | 2.43 / 0.78 / 0.18 |
| STAYs used / game | 1.78 | 1.80 | 1.77 |
| cards scored / held / busted / stranded | 44.94 / 3.54 / 0.92 / 2.55 | 44.91 / 3.55 / 1.32 / 2.18 | 44.92 / 3.52 / 0.93 / 2.58 |
| sim compute: ms per game / slowest decision ms | 2,837 / 4,526 | 5,422 / 5,313 | 3,236 / 4,667 |

## Paired differences vs `safectl` (same decks; engine − safectl)

| engine | mean [95 %] | ≥ 9,000 pp [95 %] | ≥ 9,500 pp | ≥ 10,000 pp | Perfect pp [95 %] | P10 [95 %] | W / T / L |
|---|---:|---:|---:|---:|---:|---:|---:|
| `optimal7` | +11.0 [−32.7, +53.2] | −0.9 [−2.9, +1.1] | −0.6 [−2.4, +1.2] | −0.8 [−2.4, +0.8] | −4.6 [−6.3, −3.0] | +200 [+0, +300] | 236 / 551 / 213 |
| `safectl@tbonus=1500` | −1.3 [−13.3, +11.0] | +2.2 [+1.1, +3.4] | −0.1 [−1.0, +0.8] | −0.4 [−1.1, +0.3] | −0.1 [−0.5, +0.2] | +0 [−100, +50] | 46 / 900 / 54 |

## Paired differences vs `optimal7` (same decks; engine − optimal7)

| engine | mean [95 %] | ≥ 9,000 pp [95 %] | ≥ 9,500 pp | ≥ 10,000 pp | Perfect pp [95 %] | P10 [95 %] | W / T / L |
|---|---:|---:|---:|---:|---:|---:|---:|
| `safectl` | −11.0 [−54.5, +31.7] | +0.9 [−1.1, +2.8] | +0.6 [−1.2, +2.3] | +0.8 [−0.8, +2.4] | +4.6 [+2.9, +6.3] | −200 [−300, +0] | 213 / 551 / 236 |
| `safectl@tbonus=1500` | −12.3 [−55.9, +31.2] | +3.1 [+1.1, +5.1] | +0.5 [−1.4, +2.4] | +0.4 [−1.3, +2.0] | +4.5 [+2.9, +6.2] | −200 [−300, +0] | 223 / 534 / 243 |

## Promotion gates vs `safectl` (ACCEPTANCE.md)

| engine | 0 avoidable busts | 9,000+ lower > 0 | mean lower > −50 | Perfect lower > −2 pp | P10 ≥ control − 100 | all statistical gates |
|---|---|---|---|---|---|---|
| `safectl@tbonus=1500` | pass | pass | pass | pass | pass | PASS |

Latency (gate 6) is measured separately on the live path (scripts/liveLatency.ts); see the report.
