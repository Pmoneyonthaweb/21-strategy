@echo off
rem Phase-4 job queue: runs back-to-back so the CPU never idles between experiments.
:wait4
if not exist sim-results\logs\p4-ablation-4.done (
  timeout /t 10 /nobreak >nul
  goto wait4
)
echo === ablation 5: DYNAMIC mode (expert per regime, SCORE p4s elsewhere) ===
call npx tsx scripts/pairedBenchmark.ts --engines p4s,dyn:PERFECT_IN_DANGER:safe,dyn:PERFECT_IN_DANGER:classic,dyn:LOW_RESOURCES:safe,dyn:LOW_RESOURCES:classic,dyn:HIGH_RESOURCES:highroll,dyn:CHAIN_READY:highroll,dyn:BUILDING:classic,dyn:ACTIVE_STREAK:highroll --set validation --start 10000 --games 1500 --out sim-results/paired/p4-ablation-5-dynamic.json
echo === Perfect-probability calibration ===
call npx tsx scripts/perfectCalibration.ts --engine p4s --train-games 3000 --val-games 3000 --write
echo === queue done ===
