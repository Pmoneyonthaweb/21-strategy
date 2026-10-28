## Maze worker 5 — is B limited by search budget, allocation, or endgame handoff?

Branch `research/freebuff-maze-worker-5` from `research/maze-loop-automation` @ `d57c3bb`. B = `maze-lin-v1c`,
unmodified. Plan frozen at **`d05dd71`** before any decision existed; harness addendum at **`ebb6c52`** before any value
was computed. PR #13's failed candidate was not reused or retuned. **Nothing deployed; Premium untouched.**

**Verdict: no candidate. The predeclared binding tests are negative, so Stages 2–4 were not entered and no games were
played.** Details: [`maze/results/worker5/REPORT.md`](maze/results/worker5/REPORT.md).

### Stage 1 — 900 held-out B-policy decisions (fresh seed `9200001`)

| arm | mean nodes | disagreement with B | close (≤100) | ordinary (>100) |
|---|---|---|---|---|
| D2 (16k) | 12,413 | **6/675 = 0.89 %** | 6/299 (2.01 %) | **0/376** |
| D4 (32k) | 29,566 | **10/675 = 1.48 %** | 10/299 (3.34 %) | **0/376** |
| R (4k + late ×4) | 6,389 | **20/675 = 2.96 %** | 20/299 (6.69 %) | **0/376** |

Every changed decision is a near-tie. Budget buys depth (D4 late band reaches depth 4 on 23 decisions vs B's 0) but not
different moves. CRN valuation of all 26 differing decisions (shared futures, complete continuations under B's 800-node
policy): D2 **−4.4** [−203.4, +219.3], D4 **−20.6** [−141.7, +113.9], R **−34.8** [−115.5, +37.9]; Holm p 1.00 / 1.00 /
0.81. One R decision flagged and replicated on the independent stream (+137.5 on 8 futures) but the 20-decision arm
mean stays negative. No arm binds.

### Endgame (9 cards, cold, one process per arm)

| budget | exact solve | move changed | mean ms | exact margin |
|---|---|---|---|---|
| 40,000 (simulation) | **30.7 %** | — | 37.2 | — |
| 160,000 | 54.2 % | 1.3 % | 102.4 | — |
| 2,500,000 (live worker) | **91.1 %** | **11.6 %** | 516.1 (p95 2,445) | **+18.5 pts** [9.8, 29.1] = **+16.9/game** |

This is a **benchmark-fidelity finding, not a product change**: the hosted server runs `OPTIMAL_LIVE_SEARCH`
(80 ms / 400 ms, no state cap) and the browser pre-solves with 2.5M states; only the simulation benchmark uses 40k.
Plan §3 makes it a measurement note (`handoffTooLate` is false). One operational follow-up is worth a server-side
measurement, not a change: cold 9-card solves at 2.5M took 516 ms mean / 2,445 ms p95, above the server's 400 ms
endgame deadline.

### Latency (the PR #13 discrepancy)

| | PR #13 benchmark records (`5fb1435`) | this study, raw samples |
|---|---|---|
| configuration | sim: 8,000 nodes + 40,000 endgame states, 4 threads | live: 28 ms budget, 1 process |
| result | mean 64.14 ms/decision; per-game max p50/p95/max 1,819.6 / 3,292.7 / 4,091.9 ms | p50 6.28, p95 37.08, p99 49.14, max **49.22** ms (940 decisions, warmup excluded) |

PR #13's ~40/49 ms claim was correct for the live path but unsupported by committed samples; its committed benchmark
maxima are the simulation configuration under 4 threads. Audit: `maze/results/worker5/pr13-latency-audit.json`.
4 concurrent harnesses: p95 39.4–42.9 ms, max 49.4 ms. Fallbacks 0, engine errors 0.

### Why there is no Stage 2

Plan §2.4/§3: budget-binding requires ≥ 5 % disagreement + confirmed ≥ +20; allocation-binding the same; only
`handoff-material` fires, which maps to a measurement note. Choosing a candidate after seeing that R moves 6.7 % of
*close* decisions would be post-hoc selection. The assignment authorizes reporting when a stop rule fires.
**The 5,000-deck confirmation set (seed `9500001`) and the 500/1,000-deck sets were generated and never played.**

### Answer and next hypothesis

None of budget, allocation or endgame handoff binds B's **live** move quality in the tested sense. With the leaf bias
nearly uniform (PR #13), the remaining lever is the **decision procedure**: the root-confidence stop and the 2–3-ply
depth schedule settle the move before compute matters. Next (not run, not claimed): a predeclared change to the
easy-stop/depth schedule (e.g. `easyGap` 300 → 600, or one extra ply in the 100–300 gap band) valued with the same CRN
harness, plus a server-side measurement of the 400 ms endgame deadline.

### Verification and compute

* 3,375 search records (values, moves, nodes, stop reason, endgame expansions, ms) and 26 raw per-move return files.
* Determinism: 180 main decisions re-run in a fresh process — **0 value/node/move mismatches**; state hashes checked.
* No games, so no paired scores, no replays and no independent game re-simulation. Nothing is claimed beyond the
  diagnostic.
* 13.4 min measured, 530-min cap, ≤ 4 simulation processes; selection 564 s, main search 60 s, endgame 114 s wall,
  valuation 39 s wall, latency 11 s + 6 s.
* `npx tsc -p maze/tsconfig.json --noEmit`: clean.

Hashes, seed ledger, commands and resume rules: `maze/results/worker5/MANIFEST.json`.
Reproduce: `maze/scripts/worker5Stage1.ts` phases in the order documented in the report, plus `worker5Latency.ts`.

Generated with Codebuff 🤖
