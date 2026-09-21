@echo off
rem Phase-4 value models, identical data settings (V1 streak-aware heuristic rollouts, TRAIN decks):
rem   streak-long-v1   all feature groups (adds LONGCHAIN + CAPACITY to the phase-3 set)
rem   streak-lc-v1     + LONGCHAIN only      streak-cap-v1   + CAPACITY only
call npx tsx scripts/train.ts --name streak-long-v1 --profile SCORE --games 5000 --rollouts 40 --validate 4000 --notes "phase 4: + LONGCHAIN + CAPACITY feature groups" || exit /b 1
call npx tsx scripts/train.ts --name streak-lc-v1 --profile SCORE --games 5000 --rollouts 40 --validate 4000 --disable CAPACITY --notes "phase 4 ablation: + LONGCHAIN only" || exit /b 1
call npx tsx scripts/train.ts --name streak-cap-v1 --profile SCORE --games 5000 --rollouts 40 --validate 4000 --disable LONGCHAIN --notes "phase 4 ablation: + CAPACITY only" || exit /b 1
