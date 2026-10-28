# Worker 4 prerequisites: score accounting and PR #12 hash audit

Recorded before any game of this study was run. Neither section changes a decision rule; both were
required preconditions of the assignment.

## 1. Score-accounting semantics (what "tail estimate" means)

Read from `src/engine/compactGame.ts`, `src/engine/valueModel.ts` and `src/config/gameRules.ts`.
Rules version of the runs below: `r130489e2` (streak `ON_A_ROLL` `[0,250,500,1000]`, beyond `REPEAT_LAST`).

- **Points are credited at placement**, not at the end of a column: `compactApply` adds
  combination points + the streak bonus of the *current* streak position to `s.score` for every card
  that completes a scoring hand. There is no separate settlement step.
- **A bust pays zero** for that card, increments `busts`, and resets the streak to 0. Three busts end
  the game immediately, with no terminal award.
- **Terminal awards are paid once, at the end**: the perfect-deck bonus when `busts === 0` (and no
  hold when `perfectRequiresNoHolds`). Time awards are *not* in the search tree and are not in any
  label or model target.
- **Value-model profile for B (`maze-lin-v1c`, 103 features) is linear**: the search scores a node as
  `banked + F(state)`, and `F` is extracted with `usesBankedScore = false`, i.e. the six `banked*`
  features are written as zero for linear profiles. `F` therefore estimates **remaining** score from
  the position; the absolute total is `banked + F`.
- **Consequence for the correction:** for a linear model an additive constant on the bias adds the
  same amount to every leaf value. A max over leaves is invariant under that shift, so a constant
  cannot change a move ranking by itself. This is confirmed empirically in §3 of `REPORT.md`
  (constant arm: 0 of 360 held-out decisions changed). A state-dependent term changes rankings only
  because it is *not* constant across the leaves a move can reach.

## 2. PR #12 hash discrepancies (frozen manifest vs. branch head)

`maze/results/worker3/manifest.json` (PR #12, branch `research/freebuff-maze-worker-3`, head
`40fa9f3`) records SHA-256 for 15 files. Recomputing them against that branch's blobs:

- **13 / 15 match exactly**, including every file that determines the saved numbers:
  `maze/scripts/worker3AbsoluteTailDiagnostic.ts` (the runner), `maze/src/labels.ts` (label
  construction), `src/engine/compactGame.ts`, `src/engine/valueModel.ts`, `src/engine/features.ts`,
  `src/engine/strategyEngineV2.ts`, `src/engine/endgameSolver.ts`, `src/engine/cards.ts`,
  `src/config/gameRules.ts`, `maze/config/seeds.json`, `maze/config/gen-v4.json`, and the benchmark
  model `src/strategies/generated/maze-lin-v1c.ts`
  (`9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`).
- **2 / 15 do not match** — both are documentation/summarisation, neither is in the decision path:
  | file | hash recorded in the frozen manifest | hash at PR #12 head |
  |---|---|---|
  | `maze/scripts/WORKER-3-PLAN.md` | `500e295b4db58a53…` | `2cfea2a44df1cdd6…` |
  | `maze/scripts/summarizeWorker3.cjs` | `b696806d60fbcc67…` | `ec8bd1abc483fcf1…` |
- The recorded hashes are of **LF content** (0 of 15 match the CRLF worktree files on this Windows
  machine, 13 match the git blobs), so the comparison above is like-for-like.
- Interpretation: the plan text was edited after the manifest was frozen, and the summariser was
  revised after the run. The raw returns, per-state estimates and the summary arithmetic were
  produced by the 13 matching files, and PR #12's own body already discloses the caveat. A strict
  resume of PR #12 from its manifest hash would abort on those two files; that is recorded here as a
  limitation, not repaired.
