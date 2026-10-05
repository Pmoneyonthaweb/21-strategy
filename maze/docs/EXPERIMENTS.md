# EXPERIMENTS – chronological log (numbers as measured; machine named in each entry)

Machine "cloud": Claude Code web container – Intel Xeon @ 2.10 GHz × 4 cores, 15.7 GiB RAM, Linux 6.18, Node 22.22.2,
rustc 1.94.1. **Not the user's desktop.** No result here was produced on the desktop.

## E0 – cost probe (cloud, 2026-10-05) · `maze/scripts/probeCosts.ts`
| item | measured |
|---|---|
| Optimal-8 (`OPTIMAL_SIM_SEARCH`), single thread | 4.96 s/game (6 games) |
| continuation policy, search 2,000 nodes, exact ≤ 10 (40k states) | 0.35 s/game (12 games) |
| continuation policy, search 800 nodes, exact ≤ 9 (20k states) | 0.17 s/game (12 games) |
| exact chance-node value (TS EndgameSolver, cold), 10 cards left | median 1.5 s, max 15.8 s (6 positions) |
| … 11 cards | median 2.2 s; 1 of 6 not solved in 20 s |
| … 12 cards | median 9.5 s; some not solved in 20 s |
| … 13 – 15 cards | none of 18 solved in 20 s |

Consequence: exact "maze" values are practical offline at ≤ 10–11 cards only – the region where Optimal-8 is already
exact live. Exact labels therefore cannot carry new knowledge into the middle game; counterfactual rollout labels must.

## E1 – Rust core vs the app's exact solver (cloud) · `maze/scripts/parityRust.ts --positions 150 --maxCards 8`
150 reachable positions (≤ 8 cards, from engine games), 993 action values + 150 chance values: **worst |Δ| = 0**.
Rust brute-force reference (`cargo test --release`): 240 random tiny positions (safe-only and unrestricted), all equal.
Speed: Rust (plain canonical memo) 3.1 s vs TypeScript (future-equivalence column classes) 1.4 s for the same set →
exact labels use the TypeScript solver; Rust is the independent verifier and the contract reference.

## E2 – profiling dataset (cloud) · `maze/config/gen-profile.json`
3 units × 3 games, 3 workers: 68 samples in 110 s wall (≈ 2,200 samples/hour). Per sample ≈ 3.2 s of one core, almost
all in rollouts (12 CRN futures × each allowed action); deep-search labels ≈ 0.05 s; exact labels (≤ 9 cards) cheap.

## E3 – BUG found by the test suite: rollout labels were not reproducible (fixed)
`maze/tests/maze.test.ts` ("HIDDEN CARDS …") re-ran the same rollout with the same seed and got different returns.
Cause: the continuation policy used the process-wide shared exact-endgame solver whose memo persists between calls
with a work budget, so a solve that failed on one trajectory could succeed on a later one, and the result depended on
the order in which actions were evaluated (a small bias in CRN action comparisons; no card information leaked – the memo
holds values of visible states only). Fix: π_c gets a PRIVATE solver and its memo is cleared before every trajectory
(`makeContPolicy`, `clearMemo`). The first full dataset `gen-v1` (9 units, started before the fix) was stopped and is not
used; `gen-v2` is the same configuration with the fix.
