/**
 * Hold valuation diagnostic (research only).
 *
 * The setup round left one prompt item unfinished: compare the best safe plain
 * placement with the best legal Hold-plus-placement, and put a value on saving
 * a Hold instead of spending it. This module does exactly that on recorded
 * decisions, using the same shared without-replacement continuations as the
 * forced-action analysis, and never changes a move.
 *
 * Three quantities are reported per decision:
 *
 *   advantage     = best Hold+placement − best plain placement   (spend it now)
 *   option value  = E[score | h Holds] − E[score | h−1 Holds]    (save it)
 *   justified     = advantage > option value
 *
 * The option value is an intervention estimate: from the state after the best
 * plain move, the same sampled rank orders are played twice under the fixed
 * safe-greedy policy, once with the actual Hold count and once with one fewer.
 * It measures what one available Hold is worth in that state, which is the
 * opportunity cost of spending it now. It is not a legal game state and is
 * labelled as a diagnostic, never used for a move or a benchmark.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  copyCompact,
  createCompactState,
  getCompactRules,
  type CompactRules,
  type CompactState,
} from '../../src/engine/compactGame';
import { createRng } from '../../src/engine/cards';
import type { ValueModelData } from '../../src/engine/valueModel';
import { applyMove, playDeck, type Decision } from './play';
import {
  actionIsSafe,
  analyseDecision,
  legalActions,
  moveLabel,
  rankOrder,
  rolloutWithOrder,
} from './analysis';
import { engineFor, makeGreedyContinuation } from './policy';
import { BASELINE } from './candidates';
import { hash } from './hash';
import { describe } from '../stats';

export interface HoldActionRow {
  readonly move: number;
  readonly hold: number;
  readonly target: number;
  readonly mean: number;
  readonly se: number;
  readonly safe: boolean;
  readonly reward: number;
  readonly scored: boolean;
  readonly bust: boolean;
  readonly fiveCard: boolean;
  readonly fiveCard21: boolean;
  readonly samples?: readonly number[];
}

export interface HoldColumnOption {
  readonly col: number;
  readonly move: number;
  readonly target: number;
  readonly mean: number;
  readonly advantage: number;
}

export interface HoldSplit {
  readonly safeBest: HoldActionRow | null;
  readonly holdBest: HoldActionRow | null;
  /** holdBest.mean − safeBest.mean; positive means spending a Hold now is better. */
  readonly advantage: number;
  /** Paired standard error of the advantage when samples are available. */
  readonly pairedSe: number;
  readonly perColumn: readonly HoldColumnOption[];
}

/** Pure decomposition of one decision's legal actions. */
export function splitHoldActions(rows: readonly HoldActionRow[]): HoldSplit {
  const safe = rows.filter((row) => row.safe);
  const plain = safe.filter((row) => row.hold < 0);
  const holds = safe.filter((row) => row.hold >= 0);
  const safeBest = plain.length ? plain.reduce((a, b) => (b.mean > a.mean ? b : a)) : null;
  const holdBest = holds.length ? holds.reduce((a, b) => (b.mean > a.mean ? b : a)) : null;
  let pairedSe = 0;
  if (safeBest && holdBest) {
    const a = safeBest.samples;
    const b = holdBest.samples;
    if (a && b && a.length === b.length && a.length > 1) {
      const diffs = a.map((v, i) => b[i]! - v);
      const mean = diffs.reduce((x, y) => x + y, 0) / diffs.length;
      const variance = diffs.reduce((acc, d) => acc + (d - mean) ** 2, 0) / (diffs.length - 1);
      pairedSe = Math.sqrt(Math.max(0, variance) / diffs.length);
    } else {
      pairedSe = Math.sqrt(safeBest.se ** 2 + holdBest.se ** 2);
    }
  }
  const byColumn = new Map<number, HoldActionRow>();
  for (const row of holds) {
    const current = byColumn.get(row.hold);
    if (!current || row.mean > current.mean) byColumn.set(row.hold, row);
  }
  const perColumn = [...byColumn.entries()]
    .map(([col, row]) => ({
      col,
      move: row.move,
      target: row.target,
      mean: row.mean,
      advantage: safeBest ? row.mean - safeBest.mean : 0,
    }))
    .sort((a, b) => b.advantage - a.advantage);
  return {
    safeBest,
    holdBest,
    advantage: safeBest && holdBest ? holdBest.mean - safeBest.mean : 0,
    pairedSe,
    perColumn,
  };
}

export interface HoldOptionValue {
  readonly mean: number;
  readonly se: number;
  readonly rollouts: number;
  readonly withHold: number;
  readonly withoutHold: number;
}

/**
 * Sampled value of one available Hold at `post`: paired continuations with the
 * actual Hold count vs one fewer, same rank order in both arms.
 */
export function holdOptionValue(
  post: CompactState,
  options: {
    rollouts: number;
    sampleSeed: number;
    model: ValueModelData;
    cr?: CompactRules;
  },
): HoldOptionValue | null {
  if (post.holds <= 0) return null;
  const cr = options.cr ?? getCompactRules();
  const greedy = makeGreedyContinuation(options.model, cr);
  const rng = createRng(
    parseInt(
      hash(['hold-option-v1', options.sampleSeed, [...post.cols], [...post.deck], post.holds, post.n]).slice(0, 8),
      16,
    ),
  );
  const orders: Uint8Array[] = [];
  for (let k = 0; k < options.rollouts; k++) orders.push(rankOrder(post.deck, rng));
  const withHold = clone(post);
  const withoutHold = clone(post);
  withoutHold.holds = post.holds - 1;
  const workA = createCompactState(post.cols.length);
  const workB = createCompactState(post.cols.length);
  const diffs: number[] = [];
  let sumWith = 0;
  let sumWithout = 0;
  for (const order of orders) {
    const a = rolloutWithOrder(withHold, greedy, cr, order, workA);
    const b = rolloutWithOrder(withoutHold, greedy, cr, order, workB);
    sumWith += a;
    sumWithout += b;
    diffs.push(a - b);
  }
  const mean = diffs.reduce((x, y) => x + y, 0) / diffs.length;
  const variance = diffs.length > 1 ? diffs.reduce((acc, d) => acc + (d - mean) ** 2, 0) / (diffs.length - 1) : 0;
  return {
    mean,
    se: Math.sqrt(Math.max(0, variance) / diffs.length),
    rollouts: diffs.length,
    withHold: sumWith / orders.length,
    withoutHold: sumWithout / orders.length,
  };
}

function clone(s: CompactState): CompactState {
  const out = createCompactState(s.cols.length);
  copyCompact(s, out);
  return out;
}

export interface HoldEvidence {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly holds: number;
  readonly score: number;
  readonly streak: number;
  readonly engineHeld: boolean;
  readonly advantage: number;
  readonly advantageSe: number;
  readonly advantageLower: number;
  readonly advantageUpper: number;
  readonly option: number | null;
  readonly optionSe: number | null;
  readonly justified: boolean | null;
  readonly classification: 'hold-now' | 'save' | 'close';
  readonly mistake: 'hold-missed' | 'hold-premature' | null;
  readonly regret: number;
  readonly bestHold: { col: number; target: number; mean: number } | null;
  readonly perColumn: readonly HoldColumnOption[];
  readonly engineMove: string;
  readonly bestPlainMove: string;
  readonly bestHoldMove: string | null;
  readonly columns: readonly (readonly string[])[];
}

export interface HoldDiagnosis {
  readonly kind: 'hold-diagnosis';
  readonly generatedAt: string;
  readonly engine: { readonly id: string; readonly label: string };
  readonly seed: number;
  readonly decks: number;
  readonly decisions: number;
  readonly eligible: number;
  readonly settings: {
    readonly rollouts: number;
    readonly reserveRollouts: number;
    readonly every: number;
    readonly maxPerGame: number | null;
  };
  readonly summary: {
    readonly sampled: number;
    readonly holdSpendBetter: number;
    readonly saveBetter: number;
    readonly close: number;
    readonly justifiedNow: number;
    readonly unjustifiedNow: number;
    /** Best Hold+placement beat the plain placement but not the value of keeping the Hold. */
    readonly holdNowNotJustified: number;
    readonly meanAdvantage: number;
    readonly meanOption: number;
    readonly meanAdvantageByBucket: Record<string, { decisions: number; advantage: number; option: number }>;
    readonly missedHolds: number;
    readonly prematureHolds: number;
    readonly missedImpactPerGame: number;
    readonly missedImpactLower: number;
    readonly missedImpactUpper: number;
    readonly prematureImpactPerGame: number;
    readonly prematureImpactLower: number;
    readonly prematureImpactUpper: number;
  };
  readonly examples: readonly HoldEvidence[];
  readonly all: readonly HoldEvidence[];
  readonly elapsedMs: number;
}

function bucket(n: number): string {
  if (n > 36) return '37+ left';
  if (n > 26) return '27–36 left';
  if (n > 16) return '17–26 left';
  return '≤16 left';
}

export function analyseHold(
  decision: Decision,
  options: {
    seed: number;
    index: number;
    rollouts: number;
    reserveRollouts: number;
    sampleSeed: number;
    model: ValueModelData;
  },
): HoldEvidence | null {
  const { seed, index, rollouts, reserveRollouts, sampleSeed, model } = options;
  const analysis = analyseDecision(decision, seed, index, BASELINE, { rollouts, sampleSeed });
  const rows: HoldActionRow[] = analysis.actions.map((a) => ({
    move: a.move,
    hold: a.hold,
    target: a.target,
    mean: a.mean,
    se: a.se,
    safe: a.safe,
    reward: a.reward,
    scored: a.scored,
    bust: a.bust,
    fiveCard: a.fiveCard,
    fiveCard21: a.fiveCard21,
    samples: a.samples,
  }));
  const split = splitHoldActions(rows);
  if (!split.safeBest || !split.holdBest) return null;
  const option = holdOptionValue(applyMove(decision.state, decision.rank, split.safeBest.move).state, {
    rollouts: reserveRollouts,
    sampleSeed,
    model,
  });
  const advantage = split.advantage;
  const se = split.pairedSe;
  const lower = advantage - 1.96 * se;
  const upper = advantage + 1.96 * se;
  const chosenRow = rows.find((row) => row.move === decision.move);
  const engineHeld = (chosenRow?.hold ?? -1) >= 0;
  let classification: HoldEvidence['classification'] = 'close';
  if (lower > 0 && advantage > 50) classification = 'hold-now';
  else if (upper < 0 && advantage < -50) classification = 'save';
  const justified = option ? advantage > option.mean : null;
  // A Hold is only mispriced when spending beats the plain placement AND beats
  // the sampled value of keeping the Hold. Flagging on advantage alone would
  // count a winning Hold that is still not worth its option cost.
  let mistake: HoldEvidence['mistake'] = null;
  if (classification === 'hold-now' && !engineHeld && justified === true) mistake = 'hold-missed';
  else if (classification === 'save' && engineHeld && justified === false) mistake = 'hold-premature';
  return {
    seed,
    index,
    turn: decision.turn,
    cardsLeft: decision.state.n,
    holds: decision.state.holds,
    score: decision.scoreBefore,
    streak: decision.state.streak,
    engineHeld,
    advantage,
    advantageSe: se,
    advantageLower: lower,
    advantageUpper: upper,
    option: option ? option.mean : null,
    optionSe: option ? option.se : null,
    justified,
    classification,
    mistake,
    regret: mistake === 'hold-missed' ? Math.max(0, advantage) : mistake === 'hold-premature' ? Math.max(0, -advantage) : 0,
    bestHold: split.holdBest
      ? { col: split.holdBest.hold, target: split.holdBest.target, mean: split.holdBest.mean }
      : null,
    perColumn: split.perColumn,
    engineMove: moveLabel(decision.state, decision.rank, decision.move),
    bestPlainMove: moveLabel(decision.state, decision.rank, split.safeBest.move),
    bestHoldMove: split.holdBest ? moveLabel(decision.state, decision.rank, split.holdBest.move) : null,
    columns: decision.columns.map((col) => [...col]),
  };
}

export function runHoldDiagnosis(options: {
  decks: number;
  rollouts: number;
  reserveRollouts: number;
  every: number;
  maxPerGame: number | null;
  seed: number;
  sampleSeed?: number;
  outDir: string;
}): HoldDiagnosis {
  const started = performance.now();
  const sampleSeed = options.sampleSeed ?? 20261107;
  const cr = getCompactRules();
  const model = engineFor(BASELINE).model;
  const evidence: HoldEvidence[] = [];
  let decisions = 0;
  let eligible = 0;
  for (let index = 0; index < options.decks; index++) {
    const record = playDeck(BASELINE, options.seed, index, true);
    // Two passes: collect every eligible decision, then pick evenly spaced
    // samples over the whole game. Taking the first N would cover only the
    // opening, where Holds are rarely spent.
    const game: Decision[] = [];
    for (const decision of record.decisions) {
      decisions++;
      const s = decision.state;
      if (s.holds <= 0 || !s.cols.some((code) => code !== 0)) continue;
      const moves = legalActions(s, decision.rank, cr);
      let plain = false;
      let hold = false;
      for (const move of moves) {
        if (!actionIsSafe(s, decision.rank, move, cr)) continue;
        if ((move & 8) !== 0) hold = true;
        else plain = true;
      }
      if (!plain || !hold) continue;
      eligible++;
      game.push(decision);
    }
    const thinned = game.filter((_, i) => i % options.every === 0);
    const cap = options.maxPerGame;
    const picks =
      cap === null || thinned.length <= cap
        ? thinned
        : cap <= 1
          ? [thinned[Math.floor(thinned.length / 2)]!]
          : Array.from({ length: cap }, (_, k) => thinned[Math.round((k * (thinned.length - 1)) / (cap - 1))]!);
    for (const decision of picks) {
      const row = analyseHold(decision, {
        seed: options.seed,
        index,
        rollouts: options.rollouts,
        reserveRollouts: options.reserveRollouts,
        sampleSeed,
        model,
      });
      if (!row) continue;
      evidence.push(row);
    }
    console.log(
      `[hold-diagnose] deck ${index + 1}/${options.decks}: score ${record.result.score}, sampled ${evidence.length}, ` +
        `holds used ${record.result.holdsUsed}`,
    );
  }
  const perGameImpact = (id: 'hold-missed' | 'hold-premature') => {
    const perGame = new Map<number, number>();
    for (const row of evidence) {
      if (row.mistake !== id) continue;
      perGame.set(row.index, Math.max(perGame.get(row.index) ?? 0, row.regret));
    }
    const impacts = Array.from({ length: options.decks }, (_, g) => perGame.get(g) ?? 0);
    const d = describe(impacts);
    const half = 1.96 * (d.sd / Math.sqrt(Math.max(1, options.decks)));
    return { mean: d.mean, lower: d.mean - half, upper: d.mean + half };
  };
  const missed = perGameImpact('hold-missed');
  const premature = perGameImpact('hold-premature');
  const withOption = evidence.filter((row) => row.option !== null);
  const buckets: Record<string, { decisions: number; advantage: number; option: number }> = {};
  for (const row of evidence) {
    const key = bucket(row.cardsLeft);
    const entry = buckets[key] ?? { decisions: 0, advantage: 0, option: 0 };
    entry.decisions++;
    entry.advantage += row.advantage;
    entry.option += row.option ?? 0;
    buckets[key] = entry;
  }
  for (const key of Object.keys(buckets)) {
    const entry = buckets[key]!;
    entry.advantage /= entry.decisions;
    entry.option /= entry.decisions;
  }
  const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const payload: HoldDiagnosis = {
    kind: 'hold-diagnosis',
    generatedAt: new Date().toISOString(),
    engine: { id: BASELINE.id, label: BASELINE.label },
    seed: options.seed,
    decks: options.decks,
    decisions,
    eligible,
    settings: {
      rollouts: options.rollouts,
      reserveRollouts: options.reserveRollouts,
      every: options.every,
      maxPerGame: options.maxPerGame,
    },
    summary: {
      sampled: evidence.length,
      holdSpendBetter: evidence.filter((row) => row.classification === 'hold-now').length,
      saveBetter: evidence.filter((row) => row.classification === 'save').length,
      close: evidence.filter((row) => row.classification === 'close').length,
      justifiedNow: withOption.filter((row) => row.justified === true).length,
      unjustifiedNow: withOption.filter((row) => row.justified === false).length,
      holdNowNotJustified: evidence.filter((row) => row.classification === 'hold-now' && row.justified === false).length,
      meanAdvantage: mean(evidence.map((row) => row.advantage)),
      meanOption: mean(withOption.map((row) => row.option ?? 0)),
      meanAdvantageByBucket: buckets,
      missedHolds: evidence.filter((row) => row.mistake === 'hold-missed').length,
      prematureHolds: evidence.filter((row) => row.mistake === 'hold-premature').length,
      missedImpactPerGame: missed.mean,
      missedImpactLower: missed.lower,
      missedImpactUpper: missed.upper,
      prematureImpactPerGame: premature.mean,
      prematureImpactLower: premature.lower,
      prematureImpactUpper: premature.upper,
    },
    examples: evidence
      .slice()
      .sort((a, b) => Math.abs(b.advantage) - Math.abs(a.advantage))
      .slice(0, 10),
    all: evidence,
    elapsedMs: performance.now() - started,
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'hold-diagnosis.json'), JSON.stringify(payload, null, 2) + '\n');
  writeFileSync(join(options.outDir, 'hold-diagnosis.md'), markdown(payload));
  return payload;
}

function f(x: number, d = 1): string {
  return x.toFixed(d);
}

function laneText(columns: readonly (readonly string[])[]): string {
  return columns.map((c, i) => `[${i + 1}] ${c.length ? c.join(' ') : '—'}`).join('   ');
}

function markdown(result: HoldDiagnosis): string {
  const s = result.summary;
  const lines = [
    '# Hold valuation diagnosis',
    '',
    `Engine **${result.engine.label}** on ${result.decks} decks (seed ${result.seed}); ` +
      `${result.decisions} decisions, ${result.eligible} with a legal plain placement AND a legal Hold+placement, ` +
      `${s.sampled} sampled with ${result.settings.rollouts} shared continuations and ` +
      `${result.settings.reserveRollouts} reserve continuations.`,
    '',
    'Every sampled decision compares the best safe **plain** placement with the best safe **Hold+placement** from the same ' +
      'visible state, paired on the same rank orders. `advantage = best Hold+placement − best plain placement`; positive ' +
      'means spending a Hold now was better.',
    '',
    'The **option value** is the sampled worth of one available Hold at the post-placement state ' +
      '(`E[score | h] − E[score | h−1]`, same rank orders). Spending a Hold now is *justified* when the advantage exceeds ' +
      'that option value.',
    '',
    '## Spend vs save by stage',
    '',
    '| Cards left | Sampled | Mean advantage | Mean value of one saved Hold |',
    '|---|---:|---:|---:|',
    ...Object.entries(s.meanAdvantageByBucket)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, v]) => `| ${key} | ${v.decisions} | ${f(v.advantage)} | ${f(v.option)} |`),
    `| **all** | ${s.sampled} | ${f(s.meanAdvantage)} | ${f(s.meanOption)} |`,
    '',
    '## Decisions',
    '',
    `- Hold clearly better (advantage lower bound > 0): **${s.holdSpendBetter}**`,
    `- Plain placement clearly better (advantage upper bound < 0): **${s.saveBetter}**`,
    `- Close / inconclusive: **${s.close}**`,
    `- Spending now beat saving (advantage > option value): **${s.justifiedNow}**`,
    `- Saving was worth more than spending: **${s.unjustifiedNow}**`,
    `- Hold beat the plain placement but not its own option cost: **${s.holdNowNotJustified}** (not counted as a mistake)`,
    '',
    '## Recurring mistakes',
    '',
    '| Pattern | Decisions | Impact/game (95% cluster interval) |',
    '|---|---:|---:|',
    `| \`hold-missed\` (engine saved, spending was better) | ${s.missedHolds} | ${f(s.missedImpactPerGame)} (${f(s.missedImpactLower)} … ${f(s.missedImpactUpper)}) |`,
    `| \`hold-premature\` (engine spent, saving was better) | ${s.prematureHolds} | ${f(s.prematureImpactPerGame)} (${f(s.prematureImpactLower)} … ${f(s.prematureImpactUpper)}) |`,
    '',
    'A single replay is not proof. The cluster interval and the count are the evidence; both intervals include zero unless ' +
      'the lower bound is above it.',
    '',
    '## Largest examples',
    '',
  ];
  for (const e of result.examples) {
    lines.push(
      `### seed ${e.seed} index ${e.index} turn ${e.turn} — ${e.classification}${e.mistake ? ` / \`${e.mistake}\`` : ''}`,
      '',
      `Board ${laneText(e.columns)}; score ${e.score}; streak ${e.streak}; Holds ${e.holds}; ${e.cardsLeft} cards left.`,
      `Engine **${e.engineMove}**${e.engineHeld ? ' (spent a Hold)' : ''}; best plain **${e.bestPlainMove}**; ` +
        `best Hold+placement **${e.bestHoldMove ?? '—'}**.`,
      `Advantage ${f(e.advantage)} (95% ${f(e.advantageLower)} … ${f(e.advantageUpper)}), ` +
        `one saved Hold worth ${e.option === null ? 'n/a' : f(e.option)}${e.justified === null ? '' : e.justified ? ' — spending justified' : ' — saving was worth more'}.`,
      '',
      '```sh',
      `npx tsx lab/research/cli.ts hold-replay --seed ${e.seed} --index ${e.index} --turn ${e.turn} --rollouts 32`,
      '```',
      '',
    );
  }
  lines.push(
    '## Reading this',
    '',
    '- `hold-missed` and `hold-premature` are the two directions of the same comparison; they can both be present and they ' +
      'are not symmetric evidence.',
    '- The option value is an intervention (one fewer Hold) on the fixed safe-greedy continuation. It is a diagnostic of ' +
      'opportunity cost, not a legal move and never a benchmark input.',
    '- The sampled comparison inherits the continuation-policy bias measured by `validate-sampler`; read it with that report.',
    '',
  );
  return lines.join('\n');
}
