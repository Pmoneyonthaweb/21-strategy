@echo off
rem SAFE / HIGH-ROLL value models retrained under the real streak rule (same data settings as the SCORE model).
call npx tsx scripts/train.ts --name safe-c-v1 --profile SAFE_C --games 5000 --rollouts 40 --validate 10000 --notes "streak-era SAFE: utility = score - 2 x every point below 7,500" || exit /b 1
call npx tsx scripts/train.ts --name highroll-d-v1 --profile HIGH_ROLL_D --games 5000 --rollouts 40 --validate 10000 --notes "streak-era HIGH-ROLL: +1,000 at 9k, +3,000 at 10k, +5,000 at 11k" || exit /b 1
