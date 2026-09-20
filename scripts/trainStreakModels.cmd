@echo off
rem Train the three streak-aware ablation models on identical data settings (V1 streak-aware heuristic rollouts, TRAIN decks).
call npx tsx scripts/train.ts --name streak-base-v1 --profile SCORE --games 5000 --rollouts 40 --validate 10000 --disable CHAIN,SPECIAL,FLEX --notes "ablation C: real rules, first-generation features only" || exit /b 1
call npx tsx scripts/train.ts --name streak-chain-v1 --profile SCORE --games 5000 --rollouts 40 --validate 10000 --disable SPECIAL --notes "ablation C2/D/E: + chain readiness and flexibility features" || exit /b 1
call npx tsx scripts/train.ts --name streak-full-v2 --profile SCORE --games 5000 --rollouts 40 --validate 10000 --notes "ablation F: all features, rollouts by the re-tuned streak-aware V1 heuristic" || exit /b 1
