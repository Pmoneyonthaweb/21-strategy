/**
 * Decision-lab command line.
 *
 * The whole loop is here so a result can be reproduced from a fresh shell:
 *   rules      -> verify the scoring table against the immutable engine
 *   baseline   -> one-arm reproducible score check
 *   replay     -> one decision, every legal action, with hindsight separated
 *   diagnose   -> pattern ranking over discovery decks
 *   run        -> checkpointed paired screening/validation/holdout
 *   report     -> paired statistics from the checkpoints
 *
 * Run with `npx tsx lab/research/cli.ts <command> ...` from the repository root.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { BASELINE, candidateById } from './candidates';
import { armOf, defaultSet, loadRun, runShard, type ExperimentPlan, type PairRecord } from './experiment';
import { assertDisjoint, DECK_ROLES, ROLE_SEEDS, type DeckRole, type DeckSet } from './decks';
import { REPO_ROOT } from './hash';
import { playDeck, type Decision } from './play';
import { analyseDecision, moveLabel } from './analysis';
import { runDiagnosis } from './diagnose';
import { boardSetups, formatSetup } from './setupPaths';
import { runSetupDiagnosis } from './setupDiagnose';
import { runSamplerCheck } from './samplerCheck';
import { runContinuationCheck } from './continuationCheck';
import { runEstimatorAudit } from './estimatorAudit';
import { runReconciliation } from './reconcile';
import { reassessDecision } from './reassess';
import { analyseHold, runHoldDiagnosis } from './holdValue';
import { engineFor } from './policy';
import { SETUP_SEEDS } from './setupDecks';
import { buildReport, reportMarkdown, writeReport, armSummary } from './report';
import { runRuleChecks } from './rules';
import { describe } from '../stats';

type Args = Record<string, string | boolean>;

function parse(argv: string[]): { command: string; args: Args } {
  const command = argv[0] ?? 'help';
  const args: Args = {};
  for (let i = 1; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith('--')) throw new Error(`Unexpected argument "${token}"`);
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }
  return { command, args };
}

function str(args: Args, key: string, fallback?: string): string {
  const v = args[key];
  if (v === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing --${key}`);
  }
  if (typeof v !== 'string') throw new Error(`--${key} needs a value`);
  return v;
}

function num(args: Args, key: string, fallback?: number): number {
  const v = args[key];
  if (v === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing --${key}`);
  }
  if (typeof v !== 'string') throw new Error(`--${key} needs a value`);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${key} must be a number`);
  return n;
}

const RANK_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;

function counts(s: Decision): string {
  return Array.from(s.state.deck).map((n, r) => `${RANK_NAMES[r]}:${n}`).join(' ');
}

function laneText(columns: ReadonlyArray<ReadonlyArray<string>>): string {
  return columns.map((c, i) => `[${i + 1}] ${c.length ? c.join(' ') : '—'}`).join('   ');
}

function ruleCommand(args: Args): void {
  const result = runRuleChecks();
  console.log(`rules version ${result.rulesVersion}`);
  for (const row of result.table) console.log(`- ${row.rule}: ${row.value}  (${row.source})`);
  console.log(`\n${result.checks.length} hand-calculated checks passed.`);
  if (typeof args.out === 'string') {
    mkdirSync(join(args.out, '..'), { recursive: true });
    writeFileSync(args.out, JSON.stringify(result, null, 2) + '\n');
    console.log(`wrote ${args.out}`);
  }
}

function baselineCommand(args: Args): void {
  const role = str(args, 'role', 'smoke') as DeckRole;
  if (!(role in ROLE_SEEDS)) throw new Error(`Unknown role ${role}`);
  const count = num(args, 'decks', 20);
  if (!Number.isInteger(count) || count < 1 || count > 5000) throw new Error('--decks must be 1..5000');
  const set: DeckSet = defaultSet(role, count);
  const started = performance.now();
  const games = [];
  for (let i = 0; i < count; i++) games.push(playDeck(BASELINE, set.seed, set.startIndex + i, false));
  // Determinism: replay the first deck once more and require the same result.
  const repeat = playDeck(BASELINE, set.seed, set.startIndex, false);
  if (repeat.result.score !== games[0]!.result.score || repeat.moves.join() !== games[0]!.moves.join()) {
    throw new Error('Baseline is not deterministic for the same deck');
  }
  const scores = games.map((g) => g.result.score);
  const stats = describe(scores);
  const latency = games.flatMap((g) => g.decisionMs).sort((a, b) => a - b);
  const q = (p: number) => latency[Math.min(latency.length - 1, Math.floor((latency.length - 1) * p))]!;
  const payload = {
    kind: 'baseline-check',
    generatedAt: new Date().toISOString(),
    engine: { id: BASELINE.id, label: BASELINE.label, engine: BASELINE.engine, model: BASELINE.model },
    deckSet: set,
    deckRoot: games[0]!.deckHash,
    scores,
    stats,
    replayVerified: games.every((g) => g.replayVerified),
    deterministicRepeat: true,
    latencyMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: latency[latency.length - 1] ?? 0 },
    elapsedMs: performance.now() - started,
  };
  if (typeof args.out === 'string') {
    mkdirSync(join(args.out, '..'), { recursive: true });
    writeFileSync(args.out, JSON.stringify(payload, null, 2) + '\n');
  }
  console.log(`baseline ${BASELINE.id} on ${count} ${role} decks: mean ${stats.mean.toFixed(1)} sd ${stats.sd.toFixed(1)} median ${stats.median.toFixed(0)} min ${stats.min} max ${stats.max}`);
  console.log(`busts ${games.reduce((a, g) => a + g.result.busts, 0)} holds ${games.reduce((a, g) => a + g.result.holdsUsed, 0)} five-card ${games.reduce((a, g) => a + g.result.fiveCards, 0)} five-card-21 ${games.reduce((a, g) => a + g.result.fiveCard21s, 0)}`);
  console.log(`decision latency p50 ${q(0.5).toFixed(2)} ms p95 ${q(0.95).toFixed(1)} ms p99 ${q(0.99).toFixed(1)} ms; wall ${(payload.elapsedMs / 1000).toFixed(1)} s; replay+repeat verified`);
  if (typeof args.out === 'string') console.log(`wrote ${args.out}`);
}

function replayCommand(args: Args): void {
  const candidate = candidateById(str(args, 'candidate', 'baseline-B'));
  const seed = num(args, 'seed', ROLE_SEEDS.discovery);
  const index = num(args, 'index', 0);
  const turn = num(args, 'turn', 20);
  const rollouts = num(args, 'rollouts', 32);
  const model = str(args, 'model', 'greedy');
  if (model !== 'greedy') throw new Error('Only the fixed safe-greedy continuation is implemented (--model greedy)');
  const record = playDeck(candidate, seed, index, true);
  const decision = record.decisions[turn - 1];
  if (!decision) throw new Error(`turn ${turn} outside 1..${record.decisions.length} (game lasted ${record.decisions.length} cards)`);
  const analysis = analyseDecision(decision, seed, index, candidate, {
    rollouts,
    sampleSeed: 20261106,
    hindsight: record.cards.slice(decision.turn),
  });
  const root = decision.root;
  console.log(`# replay seed ${seed} index ${index} turn ${turn} — ${candidate.label}`);
  console.log(`game score ${record.result.score}, busts ${record.result.busts}, holds ${record.result.holdsUsed}, cards ${record.moves.length}, replay verified ${record.replayVerified}`);
  console.log(`score ${decision.scoreBefore} | streak ${decision.streakBefore} | lives ${decision.livesBefore} | holds ${decision.holdsBefore}`);
  console.log(`board ${laneText(decision.columns)}`);
  console.log(`current ${RANK_NAMES[decision.rank]} | unseen counts ${counts(decision)} | cards left ${decision.state.n}`);
  console.log(`chosen ${moveLabel(decision.state, decision.rank, decision.move)}`);
  if (root) {
    console.log(`engine ${root.exact ? 'exact' : 'search'} values (depth ${root.telemetry?.depth ?? 0}, ${root.telemetry?.nodes ?? 0} nodes):`);
    for (let i = 0; i < root.moves.length; i++) {
      const a = root.moves[i]!;
      console.log(`  ${i === root.chosen ? '*' : ' '} ${moveLabel(decision.state, decision.rank, a.move)}  value ${Number.isFinite(root.values[i]!) ? root.values[i]!.toFixed(1) : 'n/a'}  reward ${a.reward}${a.bust ? ' BUST' : ''}${a.scored ? ' SCORES' : ''}${a.fiveCard ? ' FIVE' : ''}${a.fiveCard21 ? ' FIVE21' : ''}`);
    }
  } else {
    console.log('engine root values unavailable on this path');
  }
  console.log(`\nforced-action analysis (${analysis.sampleCount ? `${analysis.sampleCount} shared without-replacement continuations` : 'exact expectimax'}):`);
  console.log(`  chosen ${analysis.chosenValue.toFixed(1)} (SE ${analysis.regretSe.toFixed(1)})  best ${analysis.bestValue.toFixed(1)}  regret ${analysis.regret.toFixed(1)}  95% lower ${analysis.regretLower.toFixed(1)}  exact ${analysis.exact}`);
  const sorted = [...analysis.actions].sort((a, b) => b.mean - a.mean);
  for (const a of sorted) {
    console.log(`  ${a.move === analysis.chosen ? '*' : ' '} ${moveLabel(decision.state, decision.rank, a.move)}  mean ${a.mean.toFixed(1)} SE ${a.se.toFixed(1)}  reward ${a.reward}  safe ${a.safe}  cover ${(a.cover * 100).toFixed(0)}%  clogged ${a.clogged}  dead ${a.deadLanes}  hindsight ${a.hindsight === null ? 'n/a' : a.hindsight.toFixed(0)}`);
  }
  console.log(`  pattern ${analysis.features.forcedBust ? 'forced-bust' : analysis.features.targetTradeoff ? 'endgame-target-tradeoff' : analysis.features.holdChosen && !analysis.features.bestHold ? 'premature-hold' : analysis.features.bestHoldWeak && !analysis.features.holdChosen ? 'hold-reset' : 'root-ordering'}`);
  console.log(`  HINDSIGHT (actual suffix, diagnosis only — never a live/benchmark estimate): chosen ${analysis.hindsightChosen?.toFixed(0) ?? 'n/a'}, best ${analysis.hindsightBest?.toFixed(0) ?? 'n/a'}`);
  if (typeof args.out === 'string') {
    mkdirSync(join(args.out, '..'), { recursive: true });
    writeFileSync(
      args.out,
      JSON.stringify(
        {
          kind: 'decision-replay',
          candidate: candidate.id,
          seed,
          index,
          turn,
          game: { score: record.result.score, busts: record.result.busts, holds: record.result.holdsUsed, deckHash: record.deckHash },
          decision: {
            rank: RANK_NAMES[decision.rank],
            columns: decision.columns,
            unseen: Array.from(decision.state.deck),
            holds: decision.holdsBefore,
            streak: decision.streakBefore,
            score: decision.scoreBefore,
            lives: decision.livesBefore,
            chosen: moveLabel(decision.state, decision.rank, decision.move),
            legal: analysis.actions.map((a) => ({ move: moveLabel(decision.state, decision.rank, a.move), mean: a.mean, se: a.se, reward: a.reward, safe: a.safe, exact: a.exact, hindsight: a.hindsight })),
          },
          engineRoot: root ? { exact: root.exact, values: root.values, chosen: root.chosen, telemetry: root.telemetry } : null,
          analysis,
        },
        null,
        2,
      ) + '\n',
    );
    console.log(`wrote ${args.out}`);
  }
}

function setupCommand(args: Args): void {
  const seed = num(args, 'seed', SETUP_SEEDS.discovery);
  const index = num(args, 'index', 0);
  const turn = num(args, 'turn', 20);
  const rollouts = num(args, 'rollouts', 32);
  const record = playDeck(BASELINE, seed, index, true);
  const decision = record.decisions[turn - 1];
  if (!decision) throw new Error(`turn ${turn} outside 1..${record.decisions.length}`);
  const board = boardSetups(decision.state.cols, decision.state.deck, decision.rank, 3);
  console.log(`# setup seed ${seed} index ${index} turn ${turn} — ${BASELINE.label}`);
  console.log(`board ${laneText(decision.columns)} | current ${RANK_NAMES[decision.rank]} | unseen ${counts(decision)}`);
  console.log(`score ${decision.scoreBefore} streak ${decision.streakBefore} holds ${decision.holdsBefore} lives ${decision.livesBefore}`);
  for (let c = 0; c < board.columns.length; c++) {
    for (const line of formatSetup(board.columns[c]!)) console.log(`[col ${c + 1}] ${line}`);
  }
  console.log(
    `board: ${board.targetLanes} lanes with target paths, ${board.five21Ready} immediate five-card-21, ` +
      `${board.regular21Ready} immediate 21, ${board.flexibility} distinct finishing ranks; ` +
      `P(target next draw)=${(board.targetNextDraw * 100).toFixed(2)}%, ` +
      `P(target within 2 draws)=${(board.targetWithinTwo * 100).toFixed(2)}% ` +
      `(plain placements, no Holds)${board.truncated ? ' (TRUNCATED)' : ''}`,
  );
  const analysis = analyseDecision(decision, seed, index, BASELINE, { rollouts, sampleSeed: 20261106 });
  console.log(`\nchosen ${moveLabel(decision.state, decision.rank, decision.move)}; best sampled ${moveLabel(decision.state, decision.rank, analysis.best)}; regret ${analysis.regret.toFixed(0)} (lower ${analysis.regretLower.toFixed(0)}) exact ${analysis.exact}`);
  for (const a of analysis.actions.slice().sort((x, y) => y.mean - x.mean)) {
    console.log(`  ${a.move === analysis.best ? '*' : ' '} ${moveLabel(decision.state, decision.rank, a.move)}  mean ${a.mean.toFixed(0)} SE ${a.se.toFixed(0)}  reward ${a.reward}  safe ${a.safe}  five ${a.fiveCard}  five21 ${a.fiveCard21}  scored ${a.scored}`);
  }
  if (typeof args.out === 'string') {
    mkdirSync(join(args.out, '..'), { recursive: true });
    writeFileSync(args.out, JSON.stringify({ kind: 'setup-replay', seed, index, turn, board, analysis }, null, 2) + '\n');
    console.log(`wrote ${args.out}`);
  }
}

function setupDiagnoseCommand(args: Args): void {
  const decks = num(args, 'decks', 8);
  const rollouts = num(args, 'rollouts', 32);
  const outDir = str(args, 'out', 'lab/evidence/setup-diagnosis');
  const maxPerGame = args['max-per-game'] === undefined ? undefined : num(args, 'max-per-game');
  const started = performance.now();
  const result = runSetupDiagnosis({ decks, rollouts, outDir, maxPerGame });
  console.log(`setup diagnosis: ${result.decisions} decisions, ${result.setupDecisions} with a visible setup, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  for (const p of result.patterns) {
    console.log(`${p.evidence.padEnd(8)} ${p.id.padEnd(26)} n=${String(p.decisions).padEnd(4)} games=${String(p.games).padEnd(3)} regret=${p.meanRegret.toFixed(0).padStart(5)} impact/game=${p.impactPerGame.toFixed(1).padStart(7)} 95%=[${p.impactLower.toFixed(1)}, ${p.impactUpper.toFixed(1)}]`);
  }
  console.log(`observed: ${JSON.stringify(result.observed)}`);
  console.log(`wrote ${join(outDir, 'setup-diagnosis.json')} and ${join(outDir, 'setup-diagnosis.md')}`);
}

function validateSamplerCommand(args: Args): void {
  const decks = num(args, 'decks', 24);
  const rollouts = num(args, 'rollouts', 32);
  const seed = num(args, 'seed', ROLE_SEEDS['hold-discovery']);
  const outDir = str(args, 'out', 'lab/evidence/sampler-check');
  const started = performance.now();
  const result = runSamplerCheck({ decks, rollouts, seed, outDir });
  const s = result.summary;
  console.log(
    `sampler check: ${result.decisions} endgame decisions, ${result.actions} actions, ${result.skipped} skipped, ` +
      `${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
  console.log(
    `MAE ${s.meanAbsError.toFixed(1)} RMSE ${s.rmse.toFixed(1)} bias ${s.bias.toFixed(1)} ` +
      `coverage ${(s.intervalCoverage * 100).toFixed(0)}% best-agreement ${(s.bestAgreement * 100).toFixed(0)}%`,
  );
  console.log(
    `scored moves n=${s.scored.actions} bias ${s.scored.meanError.toFixed(1)} MAE ${s.scored.meanAbsError.toFixed(1)}; ` +
      `non-scoring n=${s.nonScored.actions} bias ${s.nonScored.meanError.toFixed(1)} MAE ${s.nonScored.meanAbsError.toFixed(1)}`,
  );
  console.log(`wrote ${join(outDir, 'sampler-check.json')} and ${join(outDir, 'sampler-check.md')}`);
}

function validateContinuationCommand(args: Args): void {
  const decks = num(args, 'decks', 8);
  const rollouts = num(args, 'rollouts', 16);
  const searchNodes = num(args, 'search-nodes', 300);
  const every = num(args, 'every', 6);
  const maxPerGame = num(args, 'max-per-game', 3);
  const seed = num(args, 'seed', ROLE_SEEDS['hold-discovery']);
  const outDir = str(args, 'out', 'lab/evidence/continuation-check');
  const independent = args['independent'] === true;
  const started = performance.now();
  const result = runContinuationCheck({ decks, rollouts, searchNodes, every, maxPerGame, seed, independent, outDir });
  const s = result.summary;
  console.log(
    `continuation check: ${result.sampled} pre-endgame decisions, ${result.skipped} skipped, ` +
      `${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
  console.log(
    `greedy gain ${s.meanGreedyGain.toFixed(1)}, search gain ${s.meanSearchGain.toFixed(1)}, ` +
      `difference ${s.meanGainDifference.toFixed(1)} (95% ${s.gainDifferenceLower.toFixed(1)} … ${s.gainDifferenceUpper.toFixed(1)})`,
  );
  console.log(`wrote ${join(outDir, 'continuation-check.json')} and ${join(outDir, 'continuation-check.md')}`);
}

function reconcileCommand(args: Args): void {
  const r = runReconciliation({
    sharedPath: str(args, 'shared', 'lab/evidence/continuation-check/continuation-check.json'),
    independentPath: str(
      args,
      'independent',
      'lab/evidence/continuation-check-independent/continuation-check.json',
    ),
    planPath: str(args, 'plan', 'lab/experiments/search-round-v1-screening.json'),
    outDir: str(args, 'out', 'lab/evidence/reconciliation'),
  });
  for (const a of r.continuation) {
    console.log(
      `${a.arm}: same argmax ${a.sameBest}/${a.decisions} (${(a.share * 100).toFixed(1)}%), ` +
        `gains ${a.greedyGain.toFixed(1)} vs ${a.searchGain.toFixed(1)}`,
    );
  }
  for (const fit of r.armFits) console.log(`${fit.label}: MDE80 ${fit.mde80.toFixed(1)} at n=${fit.n}`);
  const need = r.requiredPairs.find((x) => x.target === 25)!;
  console.log(`pairs for a 25-point margin: ${need.adaptiveVsBaseline} (vs baseline) / ${need.adaptiveVsFixed} (vs fixed)`);
}

function estimatorAuditCommand(args: Args): void {
  const input = str(args, 'input', 'lab/evidence/sampler-check/sampler-check.json');
  const outDir = str(args, 'out', 'lab/evidence/estimator-audit');
  const r = runEstimatorAudit({ input, outDir });
  console.log(
    `estimator audit: ${r.counts.decisions} decisions, ${r.counts.actionPairs} action pairs; ` +
      `pair MAE ${r.pairedDifference.mae.toFixed(1)}, sign agreement ${(r.pairedDifference.signAgreement * 100).toFixed(1)}%, ` +
      `selection inflation ${r.selection.meanInflation.toFixed(1)}, sampler regret ${r.selection.meanSamplerRegret.toFixed(1)}`,
  );
  console.log(`wrote ${join(outDir, 'estimator-audit.json')} and ${join(outDir, 'estimator-audit.md')}`);
}

function reassessCommand(args: Args): void {
  const seed = num(args, 'seed');
  const index = num(args, 'index');
  const turn = num(args, 'turn');
  const rollouts = num(args, 'rollouts', 64);
  const seeds = num(args, 'seeds', 8);
  const searchRollouts = num(args, 'search-rollouts', 32);
  const searchSeeds = num(args, 'search-seeds', 4);
  const searchNodes = num(args, 'search-nodes', 300);
  const outDir = str(args, 'out', 'lab/evidence/reassessment');
  const independent = args['independent'] === true;
  const started = performance.now();
  const r = reassessDecision({
    seed,
    index,
    turn,
    rollouts,
    seeds,
    searchRollouts,
    searchSeeds,
    searchNodes,
    independent,
    outDir,
  });
  console.log(`# reassess seed ${seed} index ${index} turn ${turn} (${((performance.now() - started) / 1000).toFixed(1)} s)`);
  console.log(`engine ${r.chosen}; reassessed ${r.target} (${r.targetKind}); root gap ${r.engineRootGap?.toFixed(1) ?? 'n/a'}`);
  console.log(
    `greedy ${r.greedy.meanAdvantage.toFixed(1)} (95% ${r.greedy.lower.toFixed(1)} … ${r.greedy.upper.toFixed(1)}), ` +
      `search ${r.search.meanAdvantage.toFixed(1)} (95% ${r.search.lower.toFixed(1)} … ${r.search.upper.toFixed(1)})`,
  );
  console.log(`wrote ${join(outDir, 'reassessment.json')} and ${join(outDir, 'reassessment.md')}`);
}

function holdDiagnoseCommand(args: Args): void {
  const role = str(args, 'role', 'hold-discovery') as DeckRole;
  if (role !== 'hold-discovery') {
    throw new Error('Hold diagnosis is restricted to the hold-discovery role; tuning/confirmation sets are kept blind');
  }
  const decks = num(args, 'decks', 24);
  const rollouts = num(args, 'rollouts', 24);
  const reserve = num(args, 'reserve-rollouts', 16);
  const every = num(args, 'every', 2);
  const max = args['max-per-game'] === undefined ? 6 : num(args, 'max-per-game');
  const outDir = str(args, 'out', 'lab/evidence/hold-diagnosis');
  const started = performance.now();
  const result = runHoldDiagnosis({
    decks,
    rollouts,
    reserveRollouts: reserve,
    every,
    maxPerGame: max,
    seed: ROLE_SEEDS[role],
    outDir,
  });
  const s = result.summary;
  console.log(
    `hold diagnosis: ${result.decisions} decisions, ${result.eligible} hold-eligible, ${s.sampled} sampled, ` +
      `${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
  console.log(
    `spend better ${s.holdSpendBetter}, save better ${s.saveBetter}, close ${s.close}; ` +
      `mean advantage ${s.meanAdvantage.toFixed(1)}, mean saved-Hold value ${s.meanOption.toFixed(1)}`,
  );
  console.log(
    `missed holds ${s.missedHolds} (impact/game ${s.missedImpactPerGame.toFixed(1)}, 95% ${s.missedImpactLower.toFixed(1)} … ${s.missedImpactUpper.toFixed(1)}); ` +
      `premature holds ${s.prematureHolds} (impact/game ${s.prematureImpactPerGame.toFixed(1)}, ` +
      `95% ${s.prematureImpactLower.toFixed(1)} … ${s.prematureImpactUpper.toFixed(1)})`,
  );
  console.log(
    `resource accounting: ${s.holdArmOneFewer}/${s.sampled} Hold arms continued with one fewer Hold, ` +
      `${s.resourceMismatch} mismatches`,
  );
  console.log(`wrote ${join(outDir, 'hold-diagnosis.json')} and ${join(outDir, 'hold-diagnosis.md')}`);
}

function holdReplayCommand(args: Args): void {
  const seed = num(args, 'seed', ROLE_SEEDS['hold-discovery']);
  const index = num(args, 'index', 0);
  const turn = num(args, 'turn', 20);
  const rollouts = num(args, 'rollouts', 32);
  const reserve = num(args, 'reserve-rollouts', 24);
  const record = playDeck(BASELINE, seed, index, true);
  const decision = record.decisions[turn - 1];
  if (!decision) throw new Error(`turn ${turn} outside 1..${record.decisions.length}`);
  const row = analyseHold(decision, {
    seed,
    index,
    rollouts,
    reserveRollouts: reserve,
    sampleSeed: 20261107,
    model: engineFor(BASELINE).model,
  });
  if (!row) throw new Error('No Hold comparison for this decision (needs a safe plain move and a safe Hold+placement)');
  console.log(`# hold replay seed ${seed} index ${index} turn ${turn} — ${BASELINE.label}`);
  console.log(`game score ${record.result.score}, holds used ${record.result.holdsUsed}, cards ${record.moves.length}`);
  console.log(`board ${laneText(decision.columns)} | current ${RANK_NAMES[decision.rank]} | holds ${decision.state.holds}`);
  console.log(`engine ${row.engineMove}${row.engineHeld ? ' (Hold)' : ''}`);
  console.log(`best plain ${row.bestPlainMove}; best Hold+placement ${row.bestHoldMove ?? '—'}`);
  console.log(      `advantage ${row.advantage.toFixed(1)} (SE ${row.advantageSe.toFixed(1)}, 95% ${row.advantageLower.toFixed(1)} … ${row.advantageUpper.toFixed(1)}); ` +
      `continuation Holds ${row.plainPostHolds} (plain) vs ${row.holdPostHolds} (Hold); ` +
      `diagnostic saved-Hold value ${row.option === null ? 'n/a' : row.option.toFixed(1)}`,
  );
  for (const c of row.perColumn) {
    console.log(`  hold col ${c.col + 1}, play col ${c.target + 1}: mean ${c.mean.toFixed(1)} (${c.advantage >= 0 ? '+' : ''}${c.advantage.toFixed(1)} vs best plain)`);
  }
  if (typeof args.out === 'string') {
    mkdirSync(join(args.out, '..'), { recursive: true });
    writeFileSync(args.out, JSON.stringify({ kind: 'hold-replay', seed, index, turn, row }, null, 2) + '\n');
    console.log(`wrote ${args.out}`);
  }
}

function diagnoseCommand(args: Args): void {
  const role = str(args, 'role', 'discovery') as DeckRole;
  if (role !== 'discovery') throw new Error('Diagnosis is restricted to the discovery role; tuning/validation/holdout are kept blind');
  const count = num(args, 'decks', 12);
  const rollouts = num(args, 'rollouts', 32);
  const every = num(args, 'every', 1);
  const max = args['max-per-game'] === undefined ? null : num(args, 'max-per-game');
  const outDir = str(args, 'out', 'lab/evidence/diagnosis');
  const started = performance.now();
  const result = runDiagnosis({
    deckSet: defaultSet(role, count),
    candidate: BASELINE,
    rollouts,
    every,
    maxDecisionsPerGame: max,
    outDir,
  });
  console.log(`diagnosis: ${result.games} games, ${result.decisions} decisions, ${result.analysedDecisions} actionable, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  console.log(`baseline mean ${result.baseStats.mean.toFixed(0)} sd ${result.baseStats.sd.toFixed(0)}`);
  for (const p of result.patterns) {
    console.log(`${p.evidence.padEnd(8)} ${p.id.padEnd(24)} n=${String(p.decisions).padEnd(4)} games=${String(p.games).padEnd(3)} regret=${p.meanRegret.toFixed(0).padStart(5)} impact/game=${p.impactPerGame.toFixed(1).padStart(7)} 95%=[${p.impactLower.toFixed(1)}, ${p.impactUpper.toFixed(1)}]`);
  }
  console.log(`observed decisions: ${JSON.stringify(result.observed)}`);
  console.log(`wrote ${join(outDir, 'diagnosis.json')}`);
}

function assertPlanDecksDisjoint(plan: ExperimentPlan): void {
  // Every role is generated at the plan's pair count, so the check covers all
  // decks any used stage could have drawn (the holdout count is the largest).
  const sets = DECK_ROLES.map((role) => defaultSet(role, plan.pairs));
  const result = assertDisjoint(sets);
  console.log(`deck roles disjoint: ${result.compared} generated decks (${DECK_ROLES.join(', ')})`);
}

function planFromFile(path: string): ExperimentPlan {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as ExperimentPlan;
  if (raw.purpose !== 'smoke' && raw.purpose !== 'screen' && raw.purpose !== 'validate' && raw.purpose !== 'holdout') {
    throw new Error(`${path}: invalid purpose`);
  }
  if (!Number.isInteger(raw.pairs) || raw.pairs < 2) throw new Error(`${path}: invalid pairs`);
  if (!Number.isInteger(raw.shards) || raw.shards < 1 || raw.shards > 16) throw new Error(`${path}: invalid shards`);
  return raw;
}

function childCommand(args: Args): void {
  const planPath = str(args, 'plan');
  const plan = planFromFile(planPath);
  const candidate = candidateById(str(args, 'candidate'));
  if (plan.candidateIds.length && !plan.candidateIds.includes(candidate.id)) {
    throw new Error(`Plan ${plan.id} does not authorize candidate ${candidate.id}; freeze it in the plan first`);
  }
  if (!plan.candidateIds.length) throw new Error(`Plan ${plan.id} has no frozen candidate; screening must finish first`);
  const shard = num(args, 'shard');
  const outDir = str(args, 'out', 'lab/evidence/runs');
  const set = defaultSet(plan.role, plan.pairs);
  let stop = false;
  process.on('SIGINT', () => {
    stop = true;
  });
  const started = performance.now();
  const result = runShard({
    plan,
    candidate,
    set,
    shard,
    outDir,
    keepGoing: () => !stop,
    onPair: (p, done, total) => {
      const elapsed = (performance.now() - started) / 1000;
      const eta = done > 0 ? (elapsed / done) * (total - done) : 0;
      console.log(`[shard ${shard}] ${done}/${total} index ${p.index} base ${p.base.score} cand ${p.cand.score} diff ${p.cand.score - p.base.score} elapsed ${elapsed.toFixed(0)}s eta ${eta.toFixed(0)}s`);
    },
  });
  console.log(`[shard ${shard}] ${stop ? 'stopped' : 'done'}: ${result.completed}/${result.total} pairs (${result.skipped} already complete) -> ${result.path}`);
}

function runCommand(args: Args): void {
  if (args.shard !== undefined) {
    childCommand(args);
    return;
  }
  const planPath = str(args, 'plan');
  const plan = planFromFile(planPath);
  const candidate = candidateById(str(args, 'candidate'));
  if (plan.candidateIds.length && !plan.candidateIds.includes(candidate.id)) {
    throw new Error(`Plan ${plan.id} does not authorize candidate ${candidate.id}; freeze it in the plan first`);
  }
  if (!plan.candidateIds.length) throw new Error(`Plan ${plan.id} has no frozen candidate; screening must finish first`);
  const outDir = str(args, 'out', 'lab/evidence/runs');
  mkdirSync(outDir, { recursive: true });
  assertPlanDecksDisjoint(plan);
  const tsx = join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
  const cli = join(REPO_ROOT, 'lab', 'research', 'cli.ts');
  const children = [] as ReturnType<typeof spawn>[];
  const logs: string[] = [];
  for (let shard = 0; shard < plan.shards; shard++) {
    const logPath = join(outDir, `${plan.id}-${plan.purpose}-${candidate.id}-s${shard}.log`);
    logs.push(logPath);
    const stream = createWriteStream(logPath, { flags: 'a' });
    const child = spawn(tsx, [cli, 'run', '--plan', planPath, '--candidate', candidate.id, '--shard', String(shard), '--out', outDir], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    const relay = (chunk: Buffer) => {
      const text = chunk.toString();
      stream.write(text);
      for (const line of text.split('\n')) if (line.trim()) console.log(`[s${shard}] ${line}`);
    };
    child.stdout!.on('data', relay);
    child.stderr!.on('data', relay);
    children.push(child);
  }
  process.on('SIGINT', () => {
    console.log('stopping: children will finish the current pair and checkpoint');
    for (const child of children) child.kill('SIGINT');
  });
  void Promise.all(
    children.map(
      (child, i) =>
        new Promise<number>((resolve) => {
          child.on('exit', (code) => {
            console.log(`[s${i}] exited ${code} (log ${logs[i]})`);
            resolve(code ?? 1);
          });
        }),
    ),
  ).then(() => {
    const set = defaultSet(plan.role, plan.pairs);
    const shards = loadRun(outDir, plan, candidate, set);
    const report = buildReport(plan, candidate, shards);
    const paths = writeReport(report, outDir);
    console.log(reportMarkdown(report));
    console.log(`wrote ${paths.json} and ${paths.markdown}`);
    if (!report.paired.complete) {
      console.error(`INCOMPLETE: ${report.paired.pairs}/${report.paired.plannedPairs} pairs; resume with the same command`);
      process.exitCode = 1;
    }
  });
}

function reportCommand(args: Args): void {
  const plan = planFromFile(str(args, 'plan'));
  const candidate = candidateById(str(args, 'candidate'));
  const outDir = str(args, 'out', 'lab/evidence/runs');
  assertPlanDecksDisjoint(plan);
  const set = defaultSet(plan.role, plan.pairs);
  const shards = loadRun(outDir, plan, candidate, set);
  const report = buildReport(plan, candidate, shards);
  const paths = writeReport(report, outDir);
  console.log(reportMarkdown(report));
  console.log(`wrote ${paths.json} and ${paths.markdown}`);
  if (!report.paired.complete) process.exitCode = 1;
}

function pairReportCommand(args: Args): void {
  // A one-arm file report is useful for the baseline; keep it separate from the
  // paired report so the two can never be confused.
  const role = str(args, 'role', 'smoke') as DeckRole;
  const count = num(args, 'decks', 20);
  const candidate = candidateById(str(args, 'candidate', 'baseline-B'));
  const set = defaultSet(role, count);
  const pairs: PairRecord[] = [];
  for (let i = 0; i < count; i++) {
    const base = playDeck(BASELINE, set.seed, set.startIndex + i, false);
    const cand = playDeck(candidate, set.seed, set.startIndex + i, false);
    pairs.push({
      type: 'pair',
      index: set.startIndex + i,
      deckHash: base.deckHash,
      base: armOf(base),
      cand: armOf(cand),
      elapsedMs: base.elapsedMs + cand.elapsedMs,
    });
  }
  const base = armSummary(pairs, 'base');
  const cand = armSummary(pairs, 'cand');
  console.log(`single-process paired check on ${count} ${role} decks`);
  console.log(`baseline mean ${base.mean.toFixed(1)}; candidate mean ${cand.mean.toFixed(1)}; difference ${(cand.mean - base.mean).toFixed(1)}`);
  console.log(`baseline p50 latency ${base.latencyP50.toFixed(2)} ms, candidate p50 ${cand.latencyP50.toFixed(2)} ms`);
  if (typeof args.out === 'string') {
    mkdirSync(join(args.out, '..'), { recursive: true });
    writeFileSync(args.out, JSON.stringify({ role, count, base, cand }, null, 2) + '\n');
    console.log(`wrote ${args.out}`);
  }
}

/**
 * Repair a checkpoint after a hard kill. Only a trailing partial line is
 * removed; any malformed interior line, duplicate index or missing manifest is
 * reported and left untouched. Run with no shard writing the file.
 */
function repairCommand(args: Args): void {
  const dir = str(args, 'out', 'lab/evidence/runs');
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  if (!files.length) throw new Error(`No .jsonl checkpoints in ${dir}`);
  let repaired = 0;
  for (const name of files) {
    const path = join(dir, name);
    const raw = readFileSync(path, 'utf8');
    const lines = raw.split('\n');
    // Keep the trailing empty element produced by a final newline.
    const trailingNewline = lines[lines.length - 1] === '';
    if (trailingNewline) lines.pop();
    if (!lines.length) throw new Error(`${path}: empty`);
    JSON.parse(lines[0]!);
    let lastValid = 0;
    for (let i = 1; i < lines.length; i++) {
      try {
        const parsed = JSON.parse(lines[i]!) as { type?: string; index?: number };
        if (parsed.type !== 'pair' || !Number.isInteger(parsed.index)) throw new Error('not a pair');
        lastValid = i;
      } catch {
        if (i !== lines.length - 1) throw new Error(`${path}: malformed interior line ${i + 1}; refusing to repair`);
        console.log(`${path}: removing trailing partial line ${i + 1}`);
      }
    }
    const kept = lines.slice(0, lastValid + 1);
    const ids = new Set<number>();
    for (let i = 1; i < kept.length; i++) {
      const p = JSON.parse(kept[i]!) as { index: number };
      if (ids.has(p.index)) throw new Error(`${path}: duplicate index ${p.index}; refusing to repair`);
      ids.add(p.index);
    }
    if (kept.length !== lines.length) {
      writeFileSync(path, kept.join('\n') + '\n');
      repaired++;
    }
  }
  console.log(`checked ${files.length} checkpoint(s), repaired ${repaired}`);
}

function help(): void {
  console.log(`decision lab commands

  rules [--out FILE]
  baseline [--role smoke] [--decks 20] [--out FILE]
  replay --index N [--turn N] [--seed S] [--candidate ID] [--rollouts 32] [--out FILE]
  setup --seed S --index N --turn T [--rollouts 32] [--out FILE]
  setup-diagnose [--decks 8] [--rollouts 32] [--max-per-game N] [--out DIR]
  validate-sampler [--decks 24] [--rollouts 32] [--seed S] [--out DIR]
  validate-continuation [--decks 8] [--rollouts 16] [--search-nodes 300] [--every 6] [--max-per-game 3] [--out DIR]
  reassess --seed S --index N --turn T [--rollouts 64] [--seeds 8] [--search-rollouts 32] [--search-seeds 4] [--search-nodes 300] [--out DIR]
  hold-diagnose [--decks 24] [--rollouts 24] [--reserve-rollouts 16] [--every 2] [--max-per-game 6] [--out DIR]
  hold-replay --seed S --index N --turn T [--rollouts 32] [--out FILE]
  diagnose [--decks 12] [--rollouts 32] [--every 1] [--max-per-game N] [--out DIR]
  run --plan FILE --candidate ID [--out DIR]      (spawns the plan's shards, then reports)
  report --plan FILE --candidate ID [--out DIR]
  repair [--out DIR]                              (remove only a trailing partial checkpoint line)
  check --role smoke --decks 20 [--candidate ID] [--out FILE]

Roles: smoke, discovery, tuning, validation, holdout (disjoint seeds; discovery is diagnosis-only).  Candidates: ${['baseline-B', 'baseline-A', 'baseline-C', 'hold-reset-300', 'hold-any-300', 'pure-mean-endgame', 'deep-search-32k', 'setup-completion-300', 'setup-completion-1000', 'setup-flex-300'].join(', ')}
  Setup: setup --seed 2111020 --index 22 --turn 16; setup-diagnose --decks 24 --out DIR`);
}

function main(): void {
  const { command, args } = parse(process.argv.slice(2));
  switch (command) {
    case 'rules':
      return ruleCommand(args);
    case 'baseline':
      return baselineCommand(args);
    case 'replay':
      return replayCommand(args);
    case 'setup':
      return setupCommand(args);
    case 'setup-diagnose':
      return setupDiagnoseCommand(args);
    case 'validate-sampler':
      return validateSamplerCommand(args);
    case 'validate-continuation':
      return validateContinuationCommand(args);
    case 'estimator-audit':
      return estimatorAuditCommand(args);
    case 'reconcile':
      return reconcileCommand(args);
    case 'reassess':
      return reassessCommand(args);
    case 'hold-diagnose':
      return holdDiagnoseCommand(args);
    case 'hold-replay':
      return holdReplayCommand(args);
    case 'diagnose':
      return diagnoseCommand(args);
    case 'run':
      return runCommand(args);
    case 'report':
      return reportCommand(args);
    case 'repair':
      return repairCommand(args);
    case 'check':
      return pairReportCommand(args);
    case 'help':
    case '--help':
      return help();
    default:
      help();
      throw new Error(`Unknown command "${command}"`);
  }
}

main();
