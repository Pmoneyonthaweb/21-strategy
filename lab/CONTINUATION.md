# Precise continuation — October 30, 2026

## Safe current state

Branch `research/52-autonomous-lab`; starting head `7ca39f7822d535eeb47d40f58654ae9a6e658b76`. Resolve current milestone commits with `git log -- lab`. No production source/model/package changes, merge or deploy. Original parent-workspace `52-Research-Lab-Results.md` preserved.

Implementation milestone: `63c20fa98e4d44cb623e22fa1b055d633cbc8ac4`. Current build source fingerprint: `05e750ea250506325dd66a933df26e7dc8cfc6cd2384b8beb9c8c2386eb3db64`. Main numerical demos used `93615b6dd01828f21d8dbd65275cb83c56b79770964cc855ffad8e6821c05f9f`; only build input exclusions changed afterward (runtime/ledger excluded), and affected focused/recovery/stability checks passed again. Different source builds intentionally refuse old frozen experiment/training resumption; never patch stored hashes to force them. Evidence at `lab/evidence/sol-upgrade-20261030.json` pins the actual dirty-worktree build rather than pretending it was already committed at test time.

Prepared standalone database: **`lab/runtime-sol-20261030`**, not the older `lab/runtime`. At handoff controller is STOPPED, Balanced M1 1 worker / 2048MiB / 60% preference / lowPower=true / 30min cap / autoResume=false. Local HTTP port52152, PID2726 after final provenance-only restart (PID not a durable identity; read current status). Preview registered. Research is not running.

Prepared campaign `548fb531-33fb-4381-aa5d-f9c6aaec99e4`: B comparator, portfolio, 32/256/2048 counts, practical20, **confirmationLimit0**, trainingIterations2. No experiment/final dataset dispatched for this campaign yet. Do not create a second campaign merely to resume it.

```sh
# From research-workspace; set the same LAB_DATA_DIR for every command.
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs launch
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs status
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs start
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs pause
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs stop
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs resume
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs backup
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs export lab/runtime-sol-20261030/review.json
```

Detached controller survives its launcher exit; actually observed PPID1 and HTTP ready. Actual app shutdown was not performed merely to test closing Freebuff. The preview UI may own/stop its registered server; independently run the launch command if needed. Sleep/offline power prevents computation; offline internet does not.

## Preserved frozen development artifacts (not running)

- Model `trained-0aa462103566`; training data hash `0aa462103566eb1cc991fca1c5c80dedc449ec09d1015904b69e84053a280390`; exported reviewed model/report: `lab/evidence/sol-trained-candidate.json`.
- Demo completed experiment `39558cfc-e2fe-4b10-a023-33aa12a31f7d`, dataset `c5305619-ab7b-4e20-84a2-aa9f84898897`, seed282678894, N2, mean+625, **selection only**.
- Demo database `lab/.verify/sol-final-demonstration/demo/research.sqlite` has one queued larger-development follow-on for that same candidate. It is intentionally not resumed; inspect frozen IDs in its export before any work. No final dataset allocated.
- Other completed demo IDs: coordinate `eb6eeca6-186e-4e8e-a0b5-34ac860869da`, dataset193030b0-53c4-4611-bcf8-7752b37b5263; search `190f882a-4792-4cbb-b776-05f6aca87e24`, dataset1db6d67d-6868-4b3c-ac42-463ca3739c31; each tied N2.
- Scheduler fixture database `lab/.verify/sol-final-scheduler/scheduler` is STOPPED. Model `trained-22d112ded573`, experiment `ffe6ebf2-8234-4fa4-ab53-2b6f74e748f1`, datasetccebdcf9-a6ed-465f-a7f7-4e045f402f79, seed4282368077, N2, +125 selection. Three prior history summaries synthetic and explicitly labeled. Do not mix this with real evidence histories.
- Recovery fixture `lab/.verify/sol-final-operations/data` contains queued intentionally large interrupted-training task `interrupted-training-fixture`; **do not launch as normal research**. Its purpose was to prove recovery, not finish that cost-heavy fixture.
- Old `lab/runtime` retained with legacy queued work, not overwritten/migrated by the prepared launch. Historical windows-v3 final5 untouched; never inspect/rerun to reconstruct context.

## Next priorities

1. Run **isolated one-hour soak** before stronger unattended claims; later overnight. Use a unique output dir, not prepared DB or historical finals. Keep latency/confirmation separate from soak CPU. Command below creates bounded development fixtures; inspect integrity/events/resource history, not just process uptime.
2. Broaden action-filter audits and worker scaling on realistic varied decks; fixed easy sample favors parallel wall time but worsens CPU efficiency. Add measured IPC/DB/polling overhead only if useful. Current exact solver dominates; prototype any optimization beside verified path.
3. Expand stronger label-policy/source trajectory support and sample counts from holdout/action diagnostics. Existing safe-greedy residual labels are honest but may not improve search policy. Do not call them optimal or full-search-policy data.
4. Address practical statistical power, independent calibration and unavailable historical content manifests before considering local automatic promotion. Keep lock; finite bound may not be useful at affordable N. No unlimited new 95% opportunities.
5. Execute Windows fallback/self-tests on actual Ryzen, then installer/native lifecycle. No macOS test substitutes for Windows.

```sh
LAB_VERIFY_DIR=lab/.verify/soak-one-hour-UNIQUE node lab/dist/verify.mjs soak 3600
```

Do not automatically start this expensive command during handoff. Review [UPGRADE_REPORT.md](UPGRADE_REPORT.md), [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md), [RECOVERY_GUIDE.md](RECOVERY_GUIDE.md). No one-hour/overnight pass, validated new champion, broad speedup, Windows release or production readiness exists yet.
