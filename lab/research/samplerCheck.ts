/**
 * Calibration check: sampled continuation estimates vs the exact solver.
 *
 * The decision lab compares root actions with a fixed number of shared
 * without-replacement continuations under the safe-greedy policy. That estimate
 * explains decisions; it does not pick them. This check replays decks and takes
 * every decision inside the exact endgame window (the same `n + 1 <= 12` gate
 * `analyseDecision` uses), then evaluates the SAME pool of actions two ways:
 *
 *   - exact: the memoised expectimax solver, expected final score per action;
 *   - sampled: the shared continuations, forceSample so the sampler runs even
 *     inside the window.
 *
 * It reports absolute error, bias, sampled-best vs exact-best agreement, how
 * much the sampler misstates the regret of the engine's chosen move, and 95%
 * interval coverage. The scored/non-scored split is the mechanism check for the
 * setup round: a sampler that overvalues cashing a clear can make a local replay
 * look like a miss that does not generalise. This module never changes a move.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { getCompactRules } from '../../src/engine/compactGame';
import { endgameSolverFor } from '../../src/engine/endgameSolver';
import type { Decision, GameRecord } from './play';
import { playDeck } from './play';
import { actionIsSafe, analyseDecision, legalActions } from './analysis';
import { BASELINE } from './candidates';

export interface SamplerActionRow {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly move: number;
  readonly hold: number;
  readonly scored: boolean;
  readonly bust: boolean;
  readonly exact: number;
  readonly sampled: number;
  readonly se: number;
  /** Per-rollout final scores, aligned with every other action at this decision. */
  readonly samples: readonly number[];
  /** sampled − exact (positive = the sampler overvalues this action). */
  readonly error: number;
  /** exactBest − exact; how much this action gives up under optimal play. */
  exactRegret: number;
  /** sampledBest − sampled; how much this action gives up under the fixed policy. */
  sampledRegret: number;
  /** sampledRegret − exactRegret. Diagnosis claims are about this quantity. */
  regretError: number;
  readonly intervalCovers: boolean;
}

export interface SamplerDecisionRow {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly score: number;
  readonly actions: readonly SamplerActionRow[];
  readonly exactBest: number;
  readonly sampledBest: number;
  readonly exactBestAction: number;
  readonly sampledBestAction: number;
  readonly bestAgrees: boolean;
  /** How many of the two top actions the exact and sampled rankings share (0..2). */
  readonly topTwoOverlap: number;
  readonly chosen: number;
  readonly exactRegret: number;
  readonly sampledRegret: number;
  /** max(sampled) − max(exact): total bias of the estimated best (policy bias + selection). */
  readonly selectionBias: number;
  /** max(sampled) − sampled value of the exact-best action: the pure selection inflation. */
  readonly selectionInflation: number;
  /** Exact regret actually paid by following the sampler's argmax. */
  readonly samplerPickedRegret: number;
  /** Paired SE of sampledBest − sampledChosen. */
  readonly regretSe: number;
  /** Does the sampled best-vs-chosen interval cover the exact best-vs-chosen difference? */
  readonly regretIntervalCovers: boolean;
}

export interface SamplerGroup {
  readonly actions: number;
  readonly meanError: number;
  readonly meanAbsError: number;
  readonly rmse: number;
}

export interface SamplerCheck {
  readonly kind: 'sampler-check';
  readonly generatedAt: string;
  readonly engine: { readonly id: string; readonly label: string; readonly engine: string; readonly model: string };
  readonly seed: number;
  readonly decks: number;
  readonly settings: { readonly rollouts: number; readonly sampleSeed: number };
  readonly decisions: number;
  readonly actions: number;
  readonly skipped: number;
  readonly summary: {
    readonly meanAbsError: number;
    readonly rmse: number;
    readonly bias: number;
    readonly intervalCoverage: number;
    readonly bestAgreement: number;
    readonly meanTopTwoOverlap: number;
    readonly meanAbsRegretError: number;
    readonly meanSignedRegretError: number;
    /** Mean inflation of the sampled maximum over the exact maximum (includes policy bias). */
    readonly meanSelectionBias: number;
    /** Mean pure selection inflation: max sampled − sampled value of the exact-best action. */
    readonly meanSelectionInflation: number;
    /** Mean exact regret of following the sampler's argmax instead of the optimal action. */
    readonly meanSamplerPickedRegret: number;
    readonly p90SamplerPickedRegret: number;
    readonly maxSamplerPickedRegret: number;
    /** Mean exact regret of the engine's recorded move. */
    readonly meanEngineRegret: number;
    readonly p90EngineRegret: number;
    /** Coverage of the sampled best-vs-chosen interval for the exact difference. */
    readonly regretIntervalCoverage: number;
    /** Per-action regret error: the calibration of every "missed by X" claim. */
    readonly actionRegret: SamplerGroup;
    readonly scored: SamplerGroup;
    readonly nonScored: SamplerGroup;
    readonly hold: SamplerGroup;
    readonly noHold: SamplerGroup;
  };
  readonly rows: readonly SamplerDecisionRow[];
  readonly elapsedMs: number;
}

function group(rows: ReadonlyArray<{ readonly error: number }>): SamplerGroup {
  if (!rows.length) return { actions: 0, meanError: 0, meanAbsError: 0, rmse: 0 };
  let sum = 0;
  let abs = 0;
  let sq = 0;
  for (const row of rows) {
    sum += row.error;
    abs += Math.abs(row.error);
    sq += row.error * row.error;
  }
  return {
    actions: rows.length,
    meanError: sum / rows.length,
    meanAbsError: abs / rows.length,
    rmse: Math.sqrt(sq / rows.length),
  };
}

function bestOf(rows: readonly SamplerActionRow[], key: 'exact' | 'sampled'): SamplerActionRow {
  let best = rows[0]!;
  for (const row of rows) if (row[key] > best[key]) best = row;
  return best;
}

/**
 * Compare the sampled estimate with the exact value for one decision.
 * Returns null when the exact solve is incomplete or there is nothing to compare.
 */
function checkDecision(
  decision: Decision,
  seed: number,
  index: number,
  rollouts: number,
  sampleSeed: number,
): SamplerDecisionRow | null {
  const s = decision.state;
  const r = decision.rank;
  const cr = getCompactRules();
  const moves = legalActions(s, r, cr);
  const safe = moves.filter((m) => actionIsSafe(s, r, m, cr));
  let pool = safe.length ? safe : moves;
  if (decision.move !== undefined && !pool.includes(decision.move)) pool = moves;
  if (pool.length < 2) return null;

  const solver = endgameSolverFor(cr, 20, 0, false, { safeOnly: true });
  if (!solver) return null;
  const exact = solver.solve(s, r, pool, Infinity);
  if (!exact.telemetry.complete) return null;

  const analysis = analyseDecision(decision, seed, index, BASELINE, {
    rollouts,
    sampleSeed,
    forceSample: true,
  });
  const byMove = new Map(analysis.actions.map((a) => [a.move, a]));
  const rows: SamplerActionRow[] = [];
  for (let i = 0; i < pool.length; i++) {
    const sampled = byMove.get(pool[i]!);
    if (!sampled) return null;
    const exactValue = exact.values[i]! + s.score;
    const error = sampled.mean - exactValue;
    rows.push({
      seed,
      index,
      turn: decision.turn,
      cardsLeft: s.n,
      move: pool[i]!,
      hold: sampled.hold,
      scored: sampled.scored,
      bust: sampled.bust,
      exact: exactValue,
      sampled: sampled.mean,
      se: sampled.se,
      samples: sampled.samples,
      error,
      exactRegret: 0,
      sampledRegret: 0,
      regretError: 0,
      intervalCovers: Math.abs(error) <= 1.96 * sampled.se,
    });
  }

  const exactTop = bestOf(rows, 'exact');
  const sampledTop = bestOf(rows, 'sampled');
  for (const row of rows) {
    const e = exactTop.exact - row.exact;
    const q = sampledTop.sampled - row.sampled;
    row.exactRegret = e;
    row.sampledRegret = q;
    row.regretError = q - e;
  }
  const exactTopTwo = [...rows].sort((a, b) => b.exact - a.exact).slice(0, 2).map((a) => a.move);
  const sampledTopTwo = [...rows].sort((a, b) => b.sampled - a.sampled).slice(0, 2).map((a) => a.move);
  const topTwoOverlap = sampledTopTwo.filter((m) => exactTopTwo.includes(m)).length;
  const chosen = rows.find((row) => row.move === decision.move) ?? rows[0]!;
  const exactDiff = exactTop.exact - chosen.exact;
  const sampledDiff = sampledTop.sampled - chosen.sampled;
  let regretSe = 0;
  const a = sampledTop.samples;
  const b = chosen.samples;
  if (a.length === b.length && a.length > 1) {
    const diffs = a.map((v, i) => v - b[i]!);
    const m = diffs.reduce((x, y) => x + y, 0) / diffs.length;
    const variance = diffs.reduce((acc, d) => acc + (d - m) ** 2, 0) / (diffs.length - 1);
    regretSe = Math.sqrt(Math.max(0, variance) / diffs.length);
  }
  return {
    seed,
    index,
    turn: decision.turn,
    cardsLeft: s.n,
    score: s.score,
    actions: rows,
    exactBest: exactTop.exact,
    sampledBest: sampledTop.sampled,
    exactBestAction: exactTop.move,
    sampledBestAction: sampledTop.move,
    bestAgrees: exactTop.move === sampledTop.move,
    topTwoOverlap,
    chosen: decision.move,
    exactRegret: exactDiff,
    sampledRegret: sampledDiff,
    selectionBias: sampledTop.sampled - exactTop.exact,
    selectionInflation: sampledTop.sampled - exactTop.sampled,
    samplerPickedRegret: exactTop.exact - sampledTop.exact,
    regretSe,
    regretIntervalCovers: Math.abs(sampledDiff - exactDiff) <= 1.96 * regretSe,
  };
}

export function runSamplerCheck(options: {
  decks: number;
  rollouts: number;
  seed: number;
  sampleSeed?: number;
  outDir: string;
}): SamplerCheck {
  const started = performance.now();
  const sampleSeed = options.sampleSeed ?? 20261107;
  const rows: SamplerDecisionRow[] = [];
  let decisions = 0;
  let skipped = 0;
  for (let index = 0; index < options.decks; index++) {
    const record: GameRecord = playDeck(BASELINE, options.seed, index, true);
    for (const decision of record.decisions) {
      if (decision.state.n + 1 > 12) continue;
      decisions++;
      const row = checkDecision(decision, options.seed, index, options.rollouts, sampleSeed);
      if (row) rows.push(row);
      else skipped++;
    }
    console.log(
      `[sampler-check] deck ${index + 1}/${options.decks}: score ${record.result.score}, compared ${rows.length} decisions`,
    );
  }
  const all = rows.flatMap((row) => row.actions);
  const scored = all.filter((row) => row.scored);
  const nonScored = all.filter((row) => !row.scored);
  const hold = all.filter((row) => row.hold >= 0);
  const noHold = all.filter((row) => row.hold < 0);
  const regretRows = all.map((row) => ({ error: row.regretError }));
  const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const sorted = (xs: readonly number[]) => [...xs].sort((x, y) => x - y);
  const percentile = (xs: readonly number[], p: number) => {
    if (!xs.length) return 0;
    const s = sorted(xs);
    return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))]!;
  };
  const summary: SamplerCheck['summary'] = {
    meanAbsError: mean(all.map((row) => Math.abs(row.error))),
    rmse: Math.sqrt(mean(all.map((row) => row.error * row.error))),
    bias: mean(all.map((row) => row.error)),
    intervalCoverage: all.length ? all.filter((row) => row.intervalCovers).length / all.length : 0,
    bestAgreement: rows.length ? rows.filter((row) => row.bestAgrees).length / rows.length : 0,
    meanTopTwoOverlap: mean(rows.map((row) => row.topTwoOverlap)),
    meanAbsRegretError: mean(rows.map((row) => Math.abs(row.sampledRegret - row.exactRegret))),
    meanSignedRegretError: mean(rows.map((row) => row.sampledRegret - row.exactRegret)),
    meanSelectionBias: mean(rows.map((row) => row.selectionBias)),
    meanSelectionInflation: mean(rows.map((row) => row.selectionInflation)),
    meanSamplerPickedRegret: mean(rows.map((row) => row.samplerPickedRegret)),
    p90SamplerPickedRegret: percentile(rows.map((row) => row.samplerPickedRegret), 90),
    maxSamplerPickedRegret: rows.reduce((m, row) => Math.max(m, row.samplerPickedRegret), 0),
    meanEngineRegret: mean(rows.map((row) => row.exactRegret)),
    p90EngineRegret: percentile(rows.map((row) => row.exactRegret), 90),
    regretIntervalCoverage: rows.length
      ? rows.filter((row) => row.regretIntervalCovers).length / rows.length
      : 0,
    actionRegret: group(regretRows),
    scored: group(scored),
    nonScored: group(nonScored),
    hold: group(hold),
    noHold: group(noHold),
  };
  const payload: SamplerCheck = {
    kind: 'sampler-check',
    generatedAt: new Date().toISOString(),
    engine: { id: BASELINE.id, label: BASELINE.label, engine: BASELINE.engine, model: BASELINE.model },
    seed: options.seed,
    decks: options.decks,
    settings: { rollouts: options.rollouts, sampleSeed },
    decisions,
    actions: all.length,
    skipped,
    summary,
    rows,
    elapsedMs: performance.now() - started,
  };
  mkdirSync(options.outDir, { recursive: true });
  // The per-rollout arrays are only needed to compute the paired SE above; keep
  // the evidence file readable instead of serialising ~45k raw values.
  const text = JSON.stringify(payload, (key, value) => (key === 'samples' ? undefined : value), 2);
  writeFileSync(join(options.outDir, 'sampler-check.json'), text + '\n');
  writeFileSync(join(options.outDir, 'sampler-check.md'), markdown(payload));
  return payload;
}

function f(x: number, d = 1): string {
  return x.toFixed(d);
}

function markdown(result: SamplerCheck): string {
  const s = result.summary;
  const line = (label: string, g: SamplerGroup) =>
    `| ${label} | ${g.actions} | ${f(g.meanError, 2)} | ${f(g.meanAbsError, 2)} | ${f(g.rmse, 2)} |`;
  const cards = (n: number) => (n >= 8 ? '8–11' : n >= 5 ? '5–7' : '3–4');
  const byCards = new Map<string, SamplerActionRow[]>();
  for (const row of result.rows.flatMap((r) => r.actions)) {
    const key = cards(row.cardsLeft);
    byCards.set(key, [...(byCards.get(key) ?? []), row]);
  }
  return [
    '# Sampled estimates vs the exact solver',
    '',
    `Engine **${result.engine.label}** on ${result.decks} decks (seed ${result.seed}); ${result.decisions} endgame decisions, ` +
      `${result.actions} compared actions, ${result.settings.rollouts} shared continuations. ` +
      `${result.skipped} decisions skipped (exact solve incomplete or fewer than two actions).`,
    '',
    'The endgame gate is the same one `analyseDecision` uses: `cards left + 1 <= 12`. Every compared action is evaluated ' +
      'from the same visible state by both the memoised expectimax solver and the shared without-replacement sample.',
    '',
    '| Metric | Value |',
    '|---|---:|',
    `| Mean absolute error | ${f(s.meanAbsError, 1)} |`,
    `| RMSE | ${f(s.rmse, 1)} |`,
    `| Bias (sampled − exact) | ${f(s.bias, 1)} |`,
    `| 95% interval coverage | ${f(s.intervalCoverage * 100, 1)}% |`,
    `| Sampled-best = exact-best | ${f(s.bestAgreement * 100, 1)}% |`,
    `| Mean top-two overlap | ${f(s.meanTopTwoOverlap, 2)} / 2 |`,
    `| Mean abs regret error on the engine move | ${f(s.meanAbsRegretError, 1)} |`,
    `| Mean signed regret error | ${f(s.meanSignedRegretError, 1)} |`,
    `| Per-action regret bias (sampled − exact) | ${f(s.actionRegret.meanError, 1)} |`,
    `| Per-action regret MAE | ${f(s.actionRegret.meanAbsError, 1)} |`,
    `| Per-action regret RMSE | ${f(s.actionRegret.rmse, 1)} |`,
    `| Total bias of the sampled best (max sampled − max exact) | ${f(s.meanSelectionBias, 1)} |`,
    `| Pure selection inflation (max sampled − sampled(exact best)) | ${f(s.meanSelectionInflation, 1)} |`,
    `| **Regret of following the sampler's argmax** | ${f(s.meanSamplerPickedRegret, 1)} |`,
    `| … p90 / max of that regret | ${f(s.p90SamplerPickedRegret, 1)} / ${f(s.maxSamplerPickedRegret, 1)} |`,
    `| Exact regret of the engine's move (mean / p90) | ${f(s.meanEngineRegret, 1)} / ${f(s.p90EngineRegret, 1)} |`,
    `| **Best-vs-chosen interval coverage** | ${f(s.regretIntervalCoverage * 100, 1)}% |`,
    '',
    '**What is being estimated.** Each arm is the expected final score of *playing `a` and then following the fixed ' +
      'continuation*, not the optimal expected value. The exact column is the optimal value. The difference between them ' +
      'is policy error, and it is why level bias is large and negative: a one-ply greedy continuation gives up points that ' +
      'the exact solver keeps. This report is therefore a calibration of the estimator used for **relative** replay and ' +
      'diagnosis claims, not a quotient of engine strength and not an expected-score quote.',
    '',
    '**Selection.** Two different quantities are easy to confuse. `max sampled − max exact` is the total bias of the ' +
      'estimated best: it mixes the continuation\'s policy bias with the selection effect. `max sampled − ' +
      'sampled(exact best)` isolates selection: by construction it cannot be negative, and it is the winner\'s-curse ' +
      'inflation of picking the best-looking arm. The honest consequence of trusting the argmax is ' +
      '`regret of following the sampler\'s argmax`, the exact points actually given up. Read that, not the raw gap.',
    '',
    '**What the intervals cover.** The per-action interval is `sampled mean ± 1.96 × SE` for the *policy* value with the ' +
      'fixed continuation. It does not cover the optimal value, so per-action coverage below 95% is expected and is not by ' +
      'itself a bug. The decision-relevant interval is the paired **best-vs-chosen** difference reported in the last row, ' +
      'because every replay and screening claim in this lab is that difference. Its coverage is the number to read.',
    '',
    '**Earlier-game calibration is unresolved.** The exact solver only covers the last 12 cards, so this check cannot ' +
      'measure absolute error before that. A separate `validate-continuation` run compares the greedy continuation with a ' +
      'stronger search continuation on the same earlier positions; that measures *policy sensitivity*, not truth. No ' +
      'earlier-game point estimate should be treated as calibrated until a stronger reference exists.',
    '',
    '## Where the error lives',
    '',
    '| Group | Actions | Mean error | Mean abs error | RMSE |',
    '|---|---:|---:|---:|---:|',
    line('Scoring placements', s.scored),
    line('Non-scoring placements', s.nonScored),
    line('Hold + placement', s.hold),
    line('Plain placement', s.noHold),
    '',
    '| Cards left | Actions | Mean error | Mean abs error |',
    '|---|---:|---:|---:|',
    ...[...byCards.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, groupRows]) => {
        const g = group(groupRows);
        return `| ${key} | ${g.actions} | ${f(g.meanError, 1)} | ${f(g.meanAbsError, 1)} |`;
      }),
    '',
    '## Reading this',
    '',
    '- Bias > 0 means the fixed continuation makes actions look better than they are; the scored/non-scored split shows ' +
      'whether that bias is concentrated in cashing clears.',
    '- A perfect sampler would have zero error, 100% best agreement and 100% interval coverage. Neither is expected: the ' +
      'continuation is a fixed greedy policy, not the exact optimal policy, so it carries policy error as well as sampling error.',
    '- Interval coverage is the check that matters for replay claims: if the sampled mean is far outside its own interval ' +
      'relative to the exact value, a single replay win is not evidence of a general improvement.',
    '',
  ].join('\n');
}
