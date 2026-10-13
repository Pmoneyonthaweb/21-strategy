# windows-v3 – HANDOFF to the Mac (written 2026-10-13 on the Windows desktop, round paused by the owner)

State of branch `research/windows-v3` (pushed): PLAN.md (predeclared, commit 9bf7650), RUNBOOK.md, gen-v5 dataset
(committed), the three candidate fits D-a/D-b/D-c (`maze-lin-v3a/b/c`, exported, hashes in `maze/artifacts/MANIFEST.json`),
the acceptance tool `scripts/guardrails.ts`, REPORT.md (sections 1–3 filled; 4–7 placeholders).

**Where the round stopped:** the dev3-2000 development comparison (five engines B, C, D-a, D-b, D-c, paired, 4 threads,
250-deck shards) had finished **7 of 8 shards** (decks 0–1,749) when it was stopped; shard 1750 was killed mid-way and
must be re-run whole (`confirmShards.ts` skips the 7 finished shards automatically). **No dev3 result has been looked
at.** final5-20000 is untouched (no game played on it).

Windows timings (NOT Mac timings): simulator ≈ 3.4 s/game/thread at 4 threads; generator ≈ 55 s/unit/worker. The M1
(8 GB) measured ≈ 5 s/game single-threaded in the cloud-like earlier runs – re-probe before planning the final.

## Exactly what to do next (in this order; every step is in RUNBOOK.md)
1. On the Mac: do NOT touch the uncommitted results-editing files. Work in a separate worktree:
   `git fetch origin && git worktree add -b research/windows-v3 ../21-strategy-v3 origin/research/windows-v3 && cd ../21-strategy-v3 && npm ci`
   (if the branch already exists locally: `git worktree add ../21-strategy-v3 research/windows-v3`).
2. Finish dev3: the RUNBOOK §3 `confirmShards.ts` command (same engines, `--threads 4`, same `--out`). It reruns
   shard 1750 only. Then the guardrails/compare commands of §3.
3. Apply PLAN §6's selection rule mechanically (highest paired mean vs C among v3a/v3b/v3c; frozen as D only if mean
   vs C > 0, mean vs B > 0, P10 ≥ B − 100, < 6,000 ≤ B × 1.2 + 2, 0 avoidable busts / failed). Otherwise the finalist is C.
   Record the finalist identity (name, model.json and app-file sha256, source commit) in REPORT.md §4 and commit BEFORE
   step 4.
4. Final: RUNBOOK §4 on final5-20000 (B, C, D or B, C), 250-deck shards, **4 threads**, resumable; commit finished
   shards as they appear; read nothing until all 80 shards exist. Mac runtime: probe first (24 decks) – the Windows
   estimate was ≈ 14 h for three engines at 4 threads.
5. Then, in order: finalist vs B (guardrails.ts, compare.ts, verifyReplays.ts, stats_independent.py); only if all
   five criteria pass, finalist vs C. Latency per PLAN §9 (appPath.ts, 3 alternating rounds × 20 games, idle Mac;
   the predeclared p95 ≤ 78 ms / max ≤ 150 ms limits were written for Windows – report the Mac numbers as Mac numbers).
6. REPORT.md §4–§7, RESULTS.md entry, manager summary; push without force. Do not start another round.
