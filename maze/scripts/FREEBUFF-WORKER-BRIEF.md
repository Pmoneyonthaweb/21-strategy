# Freebuff worker brief: Triumph 21 maze improvement

Start from `research/maze-loop-automation` in `Pmoneyonthaweb/21-strategy`. Work only on a new branch `research/freebuff-maze-worker-1` based on that branch. Keep the everyday branch and hosted app unchanged. Preserve all existing experiment files and range ledgers.

## Goal

Find a **measured, repeatable improvement in complete-game score** over B (`maze-lin-v1c`, the confirmed Premium engine). Do not claim a gain from training loss, label agreement, a few games, or a development-only screen. The user hopes for 100–500 points per game, but there is no evidence that this magnitude is achievable.

## Read first

- `maze/scripts/RESEARCH-LOOP.md`, `maze/scripts/researchLoop.py`
- `maze/scripts/TAIL-HORIZON-2026-10-27.md`
- `maze/scripts/labelBudgetReport.py`, `maze/scripts/probeTailBias.ts`
- `maze/HANDOFF.md`, `maze/docs/IDENTITIES.md`
- `research/windows-v3/PLAN.md`, `research/windows-v3/REPORT.md` if present in this branch

Existing evidence: B beat A by +58.8 points/game on 5,000 paired decks (95% bootstrap CI +28.1 to +91.0). C, D, phase hybrids, deeper search, and short-future shortcuts have not demonstrated a confirmed further gain. An 18-decision H6/H12 pilot suggested three corrections, but independent K64 rechecks found zero of those three; do not repeat or promote H12 on this basis.

## First bounded assignment

1. Inspect the generator, evaluator, prior training reports, and existing seed ranges. Write a short predeclared hypothesis for *one* new way to improve close-decision label precision or tail-model bias. State compute budget, training range, development range, and a disjoint confirmation range before looking at outcomes.
2. Implement the smallest reproducible diagnostic and candidate training change on the worker branch. Prefer paired futures and independent validation; compare any estimated move ranking with higher-precision independently sampled continuations. Avoid training on, tuning to, or inspecting confirmation decks before freezing the candidate.
3. Record exact commands, configuration and model hashes, seed/range ledger, wall time, and a resumable progress log. Checkpoint data frequently. Do not let a crashed job silently regenerate different samples.
4. Run B and the frozen candidate on **the same fresh full-game decks** with independent replay verification. Report paired mean score difference, 95% bootstrap CI, P10, low-score rate, Perfect rate, avoidable busts, and live per-move latency. Use the existing research loop where applicable. Begin with a modest development screen; only a promising frozen candidate merits a separate 5,000-deck confirmation.
5. Keep negative and inconclusive results. If the candidate fails, state why and propose the next distinct hypothesis. Do not repeatedly rerun a seed until it looks good, relax safety guardrails, or change the app automatically.

A convincing promotion proposal requires a positive lower 95% CI on the *independent confirmation*, no avoidable bust regression, and the existing low-tail/Perfect guardrails. The development `screenPass` alone is insufficient. Uniform-shuffle, untimed scores do not guarantee a win in an individual paid game.

## Handoff to ChatGPT reviewer

Create a PR titled `Maze worker` into `research/maze-loop-automation` (do **not** merge it) and include: commit SHA; hypothesis; exact seed ranges and hashes; sample counts; full paired score table; bootstrap method; replay/latency results; failures; and a link to raw machine-readable results. Report even if the result is null. The reviewer will independently inspect the diff, reproduce key calculations, and decide whether another experiment is justified. Pause before any deployment.

Work in bounded iterations and checkpoint between them. Freebuff sessions, compute, and daily model access are finite; this brief does not make an agent run continuously or guarantee a score gain.
