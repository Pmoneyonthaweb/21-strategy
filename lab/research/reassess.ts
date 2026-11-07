/**
 * Reassess one replay claim with independent continuations and a stronger policy.
 *
 * A single forced-action replay uses one sample seed and a fixed safe-greedy
 * continuation. Both choices can manufacture a local "miss". This command takes
 * one recorded decision, finds the legal 21/five-card-21 action a completion
 * rule would take, and re-estimates `target − chosen`:
 *
 *   - across independent sample seeds (fresh without-replacement orders), and
 *   - under a stronger continuation (production search at a small node budget).
 *
 * The across-seed spread is the honest uncertainty for "would this move have
 * helped", because it includes continuation noise that a single shared sample
 * cannot see. It is still a policy estimate, not a hindsight result: the real
 * deck suffix is never used. Replay/hindsight separation is unchanged.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { getCompactRules } from '../../src/engine/compactGame';
import { rankAt } from '../../src/engine/cards';
import { analyseDecision, moveLabel, type DecisionAnalysis } from './analysis';
import { BASELINE } from './candidates';
import { engineFor, makeSearchContinuation } from './policy';
import { playDeck, type Decision } from './play';
import { describe } from '../stats';

export interface ReassessSample {
  readonly sampleSeed: number;
  readonly targetMean: number;
  readonly chosenMean: number;
  readonly advantage: number;
  readonly se: number;
}

export interface ReassessArm {
  readonly samples: readonly ReassessSample[];
  readonly meanAdvantage: number;
  readonly sdAcrossSeeds: number;
  readonly lower: number;
  readonly upper: number;
  readonly min: number;
  readonly max: number;
}

export interface Reassessment {
  readonly kind: 'decision-reassessment';
  readonly generatedAt: string;
  readonly note: string;
  readonly engine: { readonly id: string; readonly label: string };
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly score: number;
  readonly streak: number;
  readonly holds: number;
  readonly rank: string;
  readonly board: readonly (readonly string[])[];
  readonly chosen: string;
  readonly target: string;
  readonly targetKind: 'regular-21' | 'five-card-21';
  readonly targetCopiesNeeded: number;
  readonly engineRootGap: number | null;
  /** Search value of the reassessed action relative to the search's own best. */
  readonly targetRootGap: number | null;
  /** Would a 300-point root band even see this action as a candidate? */
  readonly targetInsideSearchBand: boolean | null;
  readonly greedy: ReassessArm;
  readonly search: ReassessArm;
  readonly settings: {
    readonly rollouts: number;
    readonly seeds: number;
    readonly searchRollouts: number;
    readonly searchSeeds: number;
    readonly searchNodes: number;
    /** `shared` shares one order set across actions; `independent` draws fresh orders per action. */
    readonly orders: 'shared' | 'independent';
  };
  readonly elapsedMs: number;
}

function arm(samples: readonly ReassessSample[]): ReassessArm {
  const values = samples.map((s) => s.advantage);
  const d = describe(values);
  const half = values.length > 1 ? 1.96 * (d.sd / Math.sqrt(values.length)) : 0;
  return {
    samples,
    meanAdvantage: d.mean,
    sdAcrossSeeds: d.sd,
    lower: d.mean - half,
    upper: d.mean + half,
    min: values.length ? Math.min(...values) : 0,
    max: values.length ? Math.max(...values) : 0,
  };
}

function pair(analysis: DecisionAnalysis, targetMove: number, independent: boolean): ReassessSample {
  const chosen = analysis.actions.find((a) => a.move === analysis.chosen);
  const target = analysis.actions.find((a) => a.move === targetMove);
  if (!chosen || !target) throw new Error('Target or chosen action missing from the analysis');
  const a = target.samples;
  const b = chosen.samples;
  let se = 0;
  if (independent) {
    // Different card draws per action: the samples are not aligned, so the
    // honest standard error is the unpaired combination.
    se = Math.sqrt(target.se ** 2 + chosen.se ** 2);
  } else if (a.length === b.length && a.length > 1) {
    const diffs = a.map((v, i) => v - b[i]!);
    const m = diffs.reduce((x, y) => x + y, 0) / diffs.length;
    const variance = diffs.reduce((acc, d) => acc + (d - m) ** 2, 0) / (diffs.length - 1);
    se = Math.sqrt(Math.max(0, variance) / diffs.length);
  }
  return {
    sampleSeed: -1,
    targetMean: target.mean,
    chosenMean: chosen.mean,
    advantage: target.mean - chosen.mean,
    se,
  };
}

export function reassessDecision(options: {
  seed: number;
  index: number;
  turn: number;
  rollouts: number;
  seeds: number;
  searchRollouts: number;
  searchSeeds: number;
  searchNodes: number;
  baseSampleSeed?: number;
  /** Audit arm: fresh rank orders per action instead of one shared set. */
  independent?: boolean;
  outDir: string;
}): Reassessment {
  const started = performance.now();
  const record = playDeck(BASELINE, options.seed, options.index, true);
  const decision: Decision | undefined = record.decisions[options.turn - 1];
  if (!decision) throw new Error(`Turn ${options.turn} outside 1..${record.decisions.length}`);
  const baseSeed = options.baseSampleSeed ?? 20261107;
  const cr = getCompactRules();
  const engine = engineFor(BASELINE);

  // Identify the legal 21/five-card-21 action a completion rule would take.
  const probe = analyseDecision(decision, options.seed, options.index, BASELINE, {
    rollouts: 8,
    sampleSeed: baseSeed,
  });
  const eligible = probe.actions.filter(
    (a) => a.safe && !a.bust && (a.twentyOne || a.fiveCard21),
  );
  const target = eligible.sort((a, b) => b.mean - a.mean)[0] ?? null;
  if (!target) {
    throw new Error('No legal 21/five-card-21 action at this decision; nothing to reassess');
  }

  const greedySamples: ReassessSample[] = [];
  for (let k = 0; k < options.seeds; k++) {
    const sampleSeed = baseSeed + k * 101;
    const analysis = analyseDecision(decision, options.seed, options.index, BASELINE, {
      rollouts: options.rollouts,
      sampleSeed,
      independentOrders: options.independent === true,
    });
    const row = pair(analysis, target.move, options.independent === true);
    greedySamples.push({ ...row, sampleSeed });
  }

  const search = makeSearchContinuation(engine.model, cr, engine.search, options.searchNodes);
  const searchSamples: ReassessSample[] = [];
  for (let k = 0; k < options.searchSeeds; k++) {
    const sampleSeed = baseSeed + k * 101;
    const analysis = analyseDecision(decision, options.seed, options.index, BASELINE, {
      rollouts: options.searchRollouts,
      sampleSeed,
      continuation: search,
      independentOrders: options.independent === true,
    });
    const row = pair(analysis, target.move, options.independent === true);
    searchSamples.push({ ...row, sampleSeed });
  }

  const rootValues = decision.root && decision.root.values.length ? decision.root.values : null;
  const rootBest = rootValues ? Math.max(...rootValues) : null;
  const chosenIndex = decision.root ? decision.root.moves.findIndex((a) => a.move === decision.move) : -1;
  const targetIndex = decision.root ? decision.root.moves.findIndex((a) => a.move === target.move) : -1;
  const rootGap = rootValues && rootBest !== null && chosenIndex >= 0 ? rootBest - rootValues[chosenIndex]! : null;
  const targetRootGap =
    rootValues && rootBest !== null && targetIndex >= 0 ? rootBest - rootValues[targetIndex]! : null;

  const payload: Reassessment = {
    kind: 'decision-reassessment',
    generatedAt: new Date().toISOString(),
    note:
      'Independent sample seeds and a stronger continuation on one recorded decision. ' +
      'This measures how much of the local regret survives, not what the real deck would have done.',
    engine: { id: BASELINE.id, label: BASELINE.label },
    seed: options.seed,
    index: options.index,
    turn: options.turn,
    cardsLeft: decision.state.n,
    score: decision.scoreBefore,
    streak: decision.state.streak,
    holds: decision.state.holds,
    rank: rankAt(decision.rank),
    board: decision.columns.map((col) => [...col]),
    chosen: moveLabel(decision.state, decision.rank, decision.move),
    target: moveLabel(decision.state, decision.rank, target.move),
    targetKind: target.fiveCard21 ? 'five-card-21' : 'regular-21',
    targetCopiesNeeded: 1,
    engineRootGap: rootGap,
    targetRootGap,
    targetInsideSearchBand: targetRootGap === null ? null : targetRootGap <= 300,
    greedy: arm(greedySamples),
    search: arm(searchSamples),
    settings: {
      rollouts: options.rollouts,
      seeds: options.seeds,
      searchRollouts: options.searchRollouts,
      searchSeeds: options.searchSeeds,
      searchNodes: options.searchNodes,
      orders: options.independent ? 'independent' : 'shared',
    },
    elapsedMs: performance.now() - started,
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'reassessment.json'), JSON.stringify(payload, null, 2) + '\n');
  writeFileSync(join(options.outDir, 'reassessment.md'), markdown(payload));
  return payload;
}

function f(x: number, d = 1): string {
  return x.toFixed(d);
}

function markdown(r: Reassessment): string {
  const lane = r.board.map((c, i) => `[${i + 1}] ${c.length ? c.join(' ') : '—'}`).join('   ');
  const table = (name: string, a: ReassessArm, rollouts: number) => [
    `### ${name} (${a.samples.length} seeds × ${rollouts} continuations)`,
    '',
    '| Sample seed | Target | Chosen | Advantage | Paired SE |',
    '|---:|---:|---:|---:|---:|',
    ...a.samples.map(
      (s) =>
        `| ${s.sampleSeed} | ${f(s.targetMean)} | ${f(s.chosenMean)} | ${f(s.advantage)} | ${f(s.se)} |`,
    ),
    `| **across seeds** | | | **${f(a.meanAdvantage)}** | SD ${f(a.sdAcrossSeeds)} |`,
    '',
  ];
  return [
    '# Decision reassessment',
    '',
    `Seed **${r.seed}** index **${r.index}** turn **${r.turn}** — card ${r.rank}, ${r.cardsLeft} left, ` +
      `score ${r.score}, streak ${r.streak}, Holds ${r.holds}.`,
    '',
    `Board ${lane}`,
    '',
    `Engine chose **${r.chosen}**. Reassessed completion **${r.target}** (${r.targetKind}).`,
    r.engineRootGap === null ? '' : `Engine root gap ${f(r.engineRootGap)} points (its own search values).`,
    r.targetRootGap === null
      ? ''
      : `Reassessed action is ${f(r.targetRootGap)} points below the search max — ` +
        `${r.targetInsideSearchBand ? 'inside' : 'OUTSIDE'} a 300-point root band.`,
    '',
    `greedy: **${f(r.greedy.meanAdvantage)}** (95% ${f(r.greedy.lower)} … ${f(r.greedy.upper)}; ` +
      `range ${f(r.greedy.min)} … ${f(r.greedy.max)}).`,
    `search: **${f(r.search.meanAdvantage)}** (95% ${f(r.search.lower)} … ${f(r.search.upper)}; ` +
      `range ${f(r.search.min)} … ${f(r.search.max)}).`,
    '',
    ...table('Greedy continuation', r.greedy, r.settings.rollouts),
    ...table('Search continuation', r.search, r.settings.searchRollouts),
    '## Reading this',
    '',
    `Orders: **${r.settings.orders}** per action (${r.settings.orders === 'independent' ? 'fresh rank orders for each action' : 'one shared set per sample seed'}).`,
    '',
    '- The across-seed interval is the honest local uncertainty: each seed draws fresh without-replacement orders.',
    '- `search` replaces the one-ply greedy continuation with the production search at ' +
      `${r.settings.searchNodes} nodes. If the advantage shrinks, the original number was partly policy error.`,
    '- With `independent` orders the per-sample SE is the unpaired combination, so it is larger than the shared-order SE by construction.',
    '- Neither arm sees the recorded deck suffix. This is not hindsight and it does not prove what would have happened.',
    '',
  ].join('\n');
}
