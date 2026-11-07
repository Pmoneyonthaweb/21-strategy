/**
 * Earlier-game policy-sensitivity check (audit only, never a decision path).
 *
 * The exact solver only covers the last 12 cards, so absolute calibration
 * outside that window is unknown. This check measures the next-best thing: how
 * much a replay claim depends on the continuation policy. Every sampled action
 * is valued twice from the same visible state, on the same without-replacement
 * rank orders:
 *
 *   greedy: the one-ply safe-greedy projection used by every replay so far;
 *   search: the production search at a small node budget, no exact endgame.
 *
 * If `best − chosen` shrinks a lot under the stronger continuation, the original
 * local regret was largely an artefact of the weak continuation. This is NOT a
 * validation against truth: the search continuation is still a policy, so an
 * estimate that survives only means it is not greedy-specific. Reported as a
 * proxy, with the same paired standard error as the rest of the lab.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { getCompactRules } from '../../src/engine/compactGame';
import type { ValueModelData } from '../../src/engine/valueModel';
import { analyseDecision } from './analysis';
import { BASELINE } from './candidates';
import { engineFor, makeSearchContinuation } from './policy';
import { playDeck, type Decision } from './play';
import { describe } from '../stats';

export interface ContinuationRow {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly score: number;
  readonly holds: number;
  readonly actions: number;
  readonly chosen: number;
  readonly greedyBest: number;
  readonly greedyGain: number;
  readonly searchBest: number;
  readonly searchGain: number;
  readonly gainDifference: number;
  readonly sameBest: boolean;
}

export interface ContinuationCheck {
  readonly kind: 'continuation-check';
  readonly generatedAt: string;
  readonly note: string;
  readonly engine: { readonly id: string; readonly label: string };
  readonly seed: number;
  readonly decks: number;
  readonly settings: {
    readonly rollouts: number;
    readonly searchNodes: number;
    readonly every: number;
    readonly maxPerGame: number;
    readonly sampleSeed: number;
    /** `shared` = common random numbers per decision; `independent` = fresh orders per action. */
    readonly orders: 'shared' | 'independent';
  };
  readonly sampled: number;
  readonly skipped: number;
  readonly summary: {
    readonly meanGreedyGain: number;
    readonly meanSearchGain: number;
    readonly meanGainDifference: number;
    readonly gainDifferenceSe: number;
    readonly gainDifferenceLower: number;
    readonly gainDifferenceUpper: number;
    readonly meanAbsGainDifference: number;
    readonly sameBestShare: number;
    readonly greedyGainShareAbove100: number;
    readonly searchGainShareAbove100: number;
  };
  readonly rows: readonly ContinuationRow[];
  readonly elapsedMs: number;
}

function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function runContinuationCheck(options: {
  decks: number;
  rollouts: number;
  searchNodes: number;
  every: number;
  maxPerGame: number;
  seed: number;
  sampleSeed?: number;
  /** Audit arm: draw fresh rank orders per action instead of sharing one set. */
  independent?: boolean;
  outDir: string;
}): ContinuationCheck {
  const started = performance.now();
  const sampleSeed = options.sampleSeed ?? 20261107;
  const cr = getCompactRules();
  const model: ValueModelData = engineFor(BASELINE).model;
  const search = engineFor(BASELINE).search;
  const searchContinuation = makeSearchContinuation(model, cr, search, options.searchNodes);
  const rows: ContinuationRow[] = [];
  let skipped = 0;
  for (let index = 0; index < options.decks; index++) {
    const record = playDeck(BASELINE, options.seed, index, true);
    const pool: Decision[] = [];
    for (const decision of record.decisions) {
      // Outside the exact window only: this check is about the earlier game.
      if (decision.state.n + 1 <= 12) continue;
      if (decision.state.holds < 0) continue;
      pool.push(decision);
    }
    const thinned = pool.filter((_, i) => i % options.every === 0);
    const picks = thinned.slice(0, options.maxPerGame);
    for (const decision of picks) {
      const greedy = analyseDecision(decision, options.seed, index, BASELINE, {
        rollouts: options.rollouts,
        sampleSeed,
        independentOrders: options.independent === true,
      });
      const searchOut = analyseDecision(decision, options.seed, index, BASELINE, {
        rollouts: options.rollouts,
        sampleSeed,
        continuation: searchContinuation,
        independentOrders: options.independent === true,
      });
      if (greedy.actions.length < 2) {
        skipped++;
        continue;
      }
      const greedyChosen = greedy.actions.find((a) => a.move === decision.move);
      const searchChosen = searchOut.actions.find((a) => a.move === decision.move);
      if (!greedyChosen || !searchChosen) {
        skipped++;
        continue;
      }
      rows.push({
        seed: options.seed,
        index,
        turn: decision.turn,
        cardsLeft: decision.state.n,
        score: decision.scoreBefore,
        holds: decision.state.holds,
        actions: greedy.actions.length,
        chosen: decision.move,
        greedyBest: greedy.best,
        greedyGain: greedy.bestValue - greedyChosen.mean,
        searchBest: searchOut.best,
        searchGain: searchOut.bestValue - searchChosen.mean,
        gainDifference: searchOut.bestValue - searchChosen.mean - (greedy.bestValue - greedyChosen.mean),
        sameBest: greedy.best === searchOut.best,
      });
    }
    console.log(
      `[validate-continuation] deck ${index + 1}/${options.decks}: score ${record.result.score}, sampled ${rows.length}`,
    );
  }
  const diffs = rows.map((row) => row.gainDifference);
  const d = describe(diffs);
  const half = rows.length > 1 ? 1.96 * (d.sd / Math.sqrt(rows.length)) : 0;
  const above = (key: 'greedyGain' | 'searchGain') =>
    rows.length ? rows.filter((row) => row[key] > 100).length / rows.length : 0;
  const payload: ContinuationCheck = {
    kind: 'continuation-check',
    generatedAt: new Date().toISOString(),
    note:
      (options.independent
        ? 'Values every sampled action on its own rank orders; the two continuations still share the per-action order set. '
        : 'Pairs every sampled action under the greedy and search continuations on the same rank orders. ') +
      'A smaller search gain means the local regret was policy-specific. This is a proxy, not ground truth.',
    engine: { id: BASELINE.id, label: BASELINE.label },
    seed: options.seed,
    decks: options.decks,
    settings: {
      rollouts: options.rollouts,
      searchNodes: options.searchNodes,
      every: options.every,
      maxPerGame: options.maxPerGame,
      sampleSeed,
      orders: options.independent ? 'independent' : 'shared',
    },
    sampled: rows.length,
    skipped,
    summary: {
      meanGreedyGain: mean(rows.map((row) => row.greedyGain)),
      meanSearchGain: mean(rows.map((row) => row.searchGain)),
      meanGainDifference: mean(diffs),
      gainDifferenceSe: rows.length > 1 ? d.sd / Math.sqrt(rows.length) : 0,
      gainDifferenceLower: mean(diffs) - half,
      gainDifferenceUpper: mean(diffs) + half,
      meanAbsGainDifference: mean(diffs.map((diff) => Math.abs(diff))),
      sameBestShare: rows.length ? rows.filter((row) => row.sameBest).length / rows.length : 0,
      greedyGainShareAbove100: above('greedyGain'),
      searchGainShareAbove100: above('searchGain'),
    },
    rows,
    elapsedMs: performance.now() - started,
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'continuation-check.json'), JSON.stringify(payload, null, 2) + '\n');
  writeFileSync(join(options.outDir, 'continuation-check.md'), markdown(payload));
  return payload;
}

function f(x: number, d = 1): string {
  return x.toFixed(d);
}

function markdown(result: ContinuationCheck): string {
  const s = result.summary;
  return [
    '# Earlier-game continuation sensitivity',
    '',
    `Engine **${result.engine.label}** on ${result.decks} decks (seed ${result.seed}); ${result.sampled} sampled ` +
      `pre-endgame decisions (${result.settings.every}th eligible decision, at most ${result.settings.maxPerGame} per game), ` +
      `${result.settings.rollouts} ${result.settings.orders} continuations per action, search continuation at ${result.settings.searchNodes} nodes. ` +
      `${result.skipped} skipped.`,
    '',
    (result.settings.orders === 'shared'
      ? 'Each action is valued twice from the same visible state on the same rank orders: once with the fixed safe-greedy '
      : 'Each action is valued twice from the same visible state, each time on its own fresh rank orders (the two policies share the per-action set): once with the fixed safe-greedy ') +
      'continuation used by every replay, once with the production search at a small node budget (no exact endgame). ' +
      '`gain = best action − recorded action` under each policy.',
    '',
    '| Metric | Value |',
    '|---|---:|',
    `| Mean greedy gain | ${f(s.meanGreedyGain)} |`,
    `| Mean search gain | ${f(s.meanSearchGain)} |`,
    `| Mean difference (search − greedy) | ${f(s.meanGainDifference)} |`,
    `| 95% interval of that difference | ${f(s.gainDifferenceLower)} … ${f(s.gainDifferenceUpper)} |`,
    `| Mean absolute difference | ${f(s.meanAbsGainDifference)} |`,
    `| Same argmax under both policies | ${f(s.sameBestShare * 100, 1)}% |`,
    `| Decisions with greedy gain > 100 | ${f(s.greedyGainShareAbove100 * 100, 1)}% |`,
    `| Decisions with search gain > 100 | ${f(s.searchGainShareAbove100 * 100, 1)}% |`,
    '',
    '## Reading this',
    '',
    '- A negative mean difference means the greedy continuation inflated the apparent local regret. That is the ' +
      'policy-error direction the exact-window check cannot see.',
    '- This is a policy sensitivity measure, not a validation: the search continuation is itself a policy. A claim that ' +
      'survives here is "not greedy-specific", not "correct".',
    '- The interval is paired over decisions, so it answers whether the inflation is systematic in this sample, not ' +
      'whether any single replay was wrong.',
    '',
  ].join('\n');
}
