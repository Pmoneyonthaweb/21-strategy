@echo off
rem Phase-4 FINAL runs (parameters frozen): 10,000 fresh VALIDATION decks, then 10,000 TEST decks.
:waitq
if not exist sim-results\logs\queue-p4.done (
  timeout /t 10 /nobreak >nul
  goto waitq
)
echo === FINAL VALIDATION: p3 vs p4 on 10,000 fresh VALIDATION decks (20000-29999) ===
call npx tsx scripts/pairedBenchmark.ts --engines p3,p4 --set validation --start 20000 --games 10000 --out sim-results/paired/p4-final-validation-10k.json
echo === FINAL TEST: p4 on the same 10,000 TEST decks as the phase-3 benchmark (0-9999) ===
call npx tsx scripts/pairedBenchmark.ts --engines p4 --set test --start 0 --games 10000 --out sim-results/paired/p4-final-test-10k.json
call npx tsx scripts/pairSaved.ts --a sim-results/paired/final-test-10k.json:new --b sim-results/paired/p4-final-test-10k.json:p4
echo === final queue done ===
