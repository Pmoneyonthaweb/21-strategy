/**
 * Setup/clear diagnostic (research only).
 *
 * Scans decisions on a fresh discovery deck set, finds lanes that are close to
 * a regular 21 or a five-card 21 using actual remaining counts, and asks the
 * forced-action analysis whether the engine's chosen action gave that setup up.
 * It never changes a move or a score.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { F_BUST, F_CLEARS, F_T21, F_T521, F_T777 } from '../../src/engine/columnTable';
import type { Decision } from './play';
import { applyMove, playDeck } from './play';
import { analyseDecision, moveLabel } from './analysis';
import { BASELINE } from './candidates';
import { SETUP_SEEDS } from './setupDecks';
import { boardSetups, type BoardSetup, type ClearKind } from './setupPaths';
import { describe } from '../stats';

export interface SetupEvidence {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly rank: number;
  readonly cardsLeft: number;
  readonly score: number;
  readonly streak: number;
  readonly holds: number;
  readonly pattern: string;
  readonly evidence: 'moderate' | 'weak';
  readonly chosen: string;
  readonly best: string;
  readonly chosenValue: number;
  readonly bestValue: number;
  readonly regret: number;
  readonly regretLower: number;
  readonly exact: boolean;
  readonly chosenKind: ClearKind | null;
  readonly bestKind: ClearKind | null;
  readonly currentTargets: number;
  readonly five21Future: number;
  readonly regularFuture: number;
  readonly fourCard18: number;
  readonly twoCard11: number;
  readonly breaksFive21: boolean;
  readonly breaksRegular: boolean;
  readonly boardBefore: BoardSetup;
  readonly boardAfter: BoardSetup;
}

export interface SetupDiagnosis {
  readonly kind: 'setup-diagnosis';
  readonly generatedAt: string;
  readonly engine: { id: string; label: string; hash: string };
  readonly seed: number;
  readonly decks: number;
  readonly decisions: number;
  readonly setupDecisions: number;
  readonly settings: { rollouts: number; maxDepth: number };
  readonly patterns: Array<{ id: string; decisions: number; games: number; meanRegret: number; impactPerGame: number; impactLower: number; impactUpper: number; evidence: string }>;
  readonly correct: { five21Taken: number; regular21Taken: number; five21ClearTaken: number };
  readonly observed: Record<string, number>;
  readonly examples: SetupEvidence[];
  readonly all: SetupEvidence[];
  readonly elapsedMs: number;
}

function kindOf(flags: number): ClearKind | null {
  if (flags & F_BUST) return null;
  if (!(flags & F_CLEARS)) return null;
  if (flags & F_T521) return 'FIVE_CARD_21';
  if (flags & F_T21) return 'TWENTY_ONE';
  if (flags & F_T777) return 'THREE_SEVENS';
  return 'FIVE_CARD';
}

function hasFutureTarget(board: BoardSetup, kind: ClearKind): number {
  return board.columns.filter((c) => c.immediate.some((p) => p.kind === kind)).length;
}

function currentTargetLanes(board: BoardSetup): number[] {
  const out: number[] = [];
  board.columns.forEach((c, i) => {
    if (c.currentCard && (c.currentCard.kind === 'TWENTY_ONE' || c.currentCard.kind === 'FIVE_CARD_21')) out.push(i);
  });
  return out;
}

function setupScan(decision: Decision, seed: number, index: number, rollouts: number): SetupEvidence | null {
  const s = decision.state;
  const r = decision.rank;
  const before = boardSetups(s.cols, s.deck, r, 2);
  const currentTargets = currentTargetLanes(before);
  const five21Future = hasFutureTarget(before, 'FIVE_CARD_21');
  const regularFuture = hasFutureTarget(before, 'TWENTY_ONE');
  const fourCard18 = before.columns.filter((c) => c.cards === 4 && c.total === 18).length;
  const twoCard11 = before.columns.filter((c) => c.cards === 2 && c.total === 11).length;
  const tens = s.deck[9] ?? 0;
  const threes = s.deck[2] ?? 0;
  const setupExists = currentTargets.length > 0 || five21Future > 0 || regularFuture > 0 || (fourCard18 > 0 && threes > 0) || (twoCard11 > 0 && tens > 0);
  if (!setupExists) return null;

  const analysis = analyseDecision(decision, seed, index, BASELINE, {
    rollouts,
    sampleSeed: 20261106,
  });
  const chosenAfter = applyMove(s, r, decision.move);
  const bestAfter = applyMove(s, r, analysis.best);
  const chosenKind = kindOf(chosenAfter.flags);
  const bestKind = kindOf(bestAfter.flags);
  const after = boardSetups(chosenAfter.state.cols, chosenAfter.state.deck, undefined, 2);
  const bestBoard = boardSetups(bestAfter.state.cols, bestAfter.state.deck, undefined, 2);

  // A 4-card 18 with a live 3 is one card from a 1,000-point five-card 21.
  // Clearing it with anything else is an 800-point five-card, which may still
  // be right; the forced-action estimate decides whether it was a miss.
  const breaksFive21 =
    fourCard18 > 0 &&
    threes > 0 &&
    before.columns.some((c) => c.cards === 4 && c.total === 18 && c.currentCard?.kind === 'FIVE_CARD');
  const breaksRegular =
    twoCard11 > 0 &&
    tens > 0 &&
    before.columns.some((c) => c.cards === 2 && c.total === 11 && c.currentCard === null);

  let pattern: string | null = null;
  if (!chosenKind || (chosenKind !== 'TWENTY_ONE' && chosenKind !== 'FIVE_CARD_21')) {
    if (analysis.regretLower > 50 && bestKind && (bestKind === 'TWENTY_ONE' || bestKind === 'FIVE_CARD_21')) {
      pattern = 'setup-completion-missed';
    } else if (analysis.regretLower > 50 && breaksFive21) {
      pattern = 'five21-abandoned';
    } else if (analysis.regretLower > 50 && breaksRegular) {
      pattern = 'regular21-abandoned';
    } else if (analysis.regretLower > 50) {
      const bestPreserved = bestBoard.targetProbabilitySum - after.targetProbabilitySum;
      if (bestPreserved > 0.02) pattern = 'setup-flexibility-lost';
    }
  }
  if (!pattern) {
    // Record the opposite direction too: taking an available five-card clear
    // with a live 3 on a 4-card 18, where the continuation says taking it wins.
    if (breaksFive21 && analysis.regret < 50) pattern = 'five21-clear-taken';
    else if (chosenKind === 'FIVE_CARD_21' && analysis.regret < 50) pattern = 'five21-taken';
    else if (chosenKind === 'TWENTY_ONE' && analysis.regret < 50) pattern = 'regular21-taken';
    else return null;
  }

  return {
    seed,
    index,
    turn: decision.turn,
    rank: r,
    cardsLeft: s.n,
    score: s.score,
    streak: s.streak,
    holds: s.holds,
    pattern,
    evidence: analysis.regretLower > 200 ? 'moderate' : 'weak',
    chosen: moveLabel(s, r, decision.move),
    best: moveLabel(s, r, analysis.best),
    chosenValue: analysis.chosenValue,
    bestValue: analysis.bestValue,
    regret: analysis.regret,
    regretLower: analysis.regretLower,
    exact: analysis.exact,
    chosenKind,
    bestKind,
    currentTargets: currentTargets.length,
    five21Future,
    regularFuture,
    fourCard18,
    twoCard11,
    breaksFive21,
    breaksRegular,
    boardBefore: before,
    boardAfter: after,
  };
}

export function runSetupDiagnosis(options: {
  decks: number;
  rollouts: number;
  outDir: string;
  maxPerGame?: number;
}): SetupDiagnosis {
  const started = performance.now();
  const seed = SETUP_SEEDS.discovery;
  const evidence: SetupEvidence[] = [];
  const scores: number[] = [];
  const gamesWithPattern = new Map<string, Set<number>>();
  let decisions = 0;
  let setupDecisions = 0;
  for (let index = 0; index < options.decks; index++) {
    const record = playDeck(BASELINE, seed, index, true);
    scores.push(record.result.score);
    let perGame = 0;
    for (const decision of record.decisions) {
      decisions++;
      const before = boardSetups(decision.state.cols, decision.state.deck, decision.rank, 2);
      const quick = currentTargetLanes(before).length > 0 || hasFutureTarget(before, 'FIVE_CARD_21') > 0 || hasFutureTarget(before, 'TWENTY_ONE') > 0;
      if (!quick) continue;
      setupDecisions++;
      if (options.maxPerGame !== undefined && perGame >= options.maxPerGame) continue;
      const row = setupScan(decision, seed, index, options.rollouts);
      if (!row) continue;
      perGame++;
      evidence.push(row);
      const set = gamesWithPattern.get(row.pattern) ?? new Set<number>();
      set.add(index);
      gamesWithPattern.set(row.pattern, set);
    }
    console.log(`[setup-diagnose] deck ${index + 1}/${options.decks}: score ${record.result.score}, evidence ${evidence.length}`);
  }
  const patterns = new Map<string, SetupEvidence[]>();
  for (const e of evidence) {
    const list = patterns.get(e.pattern) ?? [];
    list.push(e);
    patterns.set(e.pattern, list);
  }
  const games = options.decks;
  const isMistake = (id: string) => id.includes('abandoned') || id.includes('missed') || id === 'setup-flexibility-lost';
  const patternRows = [...patterns.entries()]
    .filter(([id]) => isMistake(id))
    .map(([id, list]) => {
      const perGame = new Map<number, number>();
      for (const e of list) perGame.set(e.index, Math.max(perGame.get(e.index) ?? 0, e.regret));
      const impacts = Array.from({ length: games }, (_, g) => perGame.get(g) ?? 0);
      const d = describe(impacts);
      return {
        id,
        decisions: list.length,
        games: gamesWithPattern.get(id)?.size ?? 0,
        meanRegret: list.reduce((a, e) => a + e.regret, 0) / list.length,
        impactPerGame: d.mean,
        impactLower: d.mean - 1.96 * (d.sd / Math.sqrt(Math.max(1, games))),
        impactUpper: d.mean + 1.96 * (d.sd / Math.sqrt(Math.max(1, games))),
        evidence: list.some((e) => e.evidence === 'moderate') ? 'moderate' : 'weak',
      };
    })
    .sort((a, b) => b.impactPerGame - a.impactPerGame);
  const observed: Record<string, number> = {};
  for (const e of evidence) observed[e.pattern] = (observed[e.pattern] ?? 0) + 1;
  const correct = {
    five21Taken: observed['five21-taken'] ?? 0,
    regular21Taken: observed['regular21-taken'] ?? 0,
    five21ClearTaken: observed['five21-clear-taken'] ?? 0,
  };
  const payload: SetupDiagnosis = {
    kind: 'setup-diagnosis',
    generatedAt: new Date().toISOString(),
    engine: { id: BASELINE.id, label: BASELINE.label, hash: 'see report manifest' },
    seed,
    decks: games,
    decisions,
    setupDecisions,
    settings: { rollouts: options.rollouts, maxDepth: 2 },
    patterns: patternRows,
    correct,
    observed,
    examples: evidence
      .slice()
      .sort((a, b) => (isMistake(a.pattern) === isMistake(b.pattern) ? b.regretLower - a.regretLower : isMistake(a.pattern) ? -1 : 1))
      .slice(0, 12),
    all: evidence,
    elapsedMs: performance.now() - started,
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'setup-diagnosis.json'), JSON.stringify(payload, null, 2) + '\n');
  writeFileSync(join(options.outDir, 'setup-diagnosis.md'), markdown(payload, scores));
  return payload;
}

function markdown(result: SetupDiagnosis, scores: number[]): string {
  const f = (x: number, d = 1) => x.toFixed(d);
  const lines = [
    '# Setup diagnosis',
    '',
    `Engine **${result.engine.label}** on ${result.decks} fresh discovery decks (seed ${result.seed}); ` +
      `${result.decisions} decisions, ${result.setupDecisions} with a visible setup, ${result.settings.rollouts} shared continuations.`,
    '',
    `Baseline mean ${f(describe(scores).mean, 0)}, SD ${f(describe(scores).sd, 0)}.`,
    '',
    '| Mistake pattern | Decisions | Games | Mean regret | Impact/game (95% cluster interval) | Evidence |',
    '|---|---:|---:|---:|---:|---|',
    ...(result.patterns.length
      ? result.patterns.map((p) => `| \`${p.id}\` | ${p.decisions} | ${p.games} | ${f(p.meanRegret, 0)} | ${f(p.impactPerGame)} (${f(p.impactLower)} … ${f(p.impactUpper)}) | ${p.evidence} |`)
      : ['| _none_ | 0 | 0 | — | — | — |']),
    '',
    `Correct setup choices observed: \`five21-taken\` ${result.correct.five21Taken}, ` +
      `\`regular21-taken\` ${result.correct.regular21Taken}, \`five21-clear-taken\` ${result.correct.five21ClearTaken}. ` +
      'These are not counted as mistakes or added to the impact table.',
    '',
    '## Largest examples',
    '',
  ];
  for (const e of result.examples) {
    lines.push(
      `### seed ${e.seed} index ${e.index} turn ${e.turn} — \`${e.pattern}\``,
      '',
      `Card ${['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'][e.rank]}; score ${e.score}; streak ${e.streak}; holds ${e.holds}; ${e.cardsLeft} cards left.`,
      `Chosen **${e.chosen}** (${e.chosenKind ?? 'no clear'}), best sampled **${e.best}** (${e.bestKind ?? 'no clear'}); regret ${f(e.regret)} (95% lower ${f(e.regretLower)}${e.exact ? ', exact' : ''}).`,
      '',
      '```sh',
      `npx tsx lab/research/cli.ts replay --seed ${e.seed} --index ${e.index} --turn ${e.turn} --rollouts 32 --out lab/evidence/replays/setup-${e.index}-${e.turn}.json`,
      '```',
      '',
    );
  }
  lines.push(
    '## Reading this',
    '',
    '- `five21-clear-taken` is the opposite direction: clearing a 4-card 18 with a non-3 (800) while a 3 was live, and the continuation says taking the 800 was right.',
    '- `* -abandoned` means the chosen action cleared/broke a lane whose live target was a 21 or five-card 21 and the forced-action lower bound was positive. A single replay is not proof; the pattern interval is the evidence.',
    '- Hindsight is not used here. All values are without-replacement continuations under the fixed safe-greedy policy, or exact expectimax in the 12-card window.',
    '',
  );
  return lines.join('\n');
}
