/**
 * Estimator audit against completed exact solves (audit only).
 *
 * Reads an existing `sampler-check` artifact and re-derives the quantities the
 * replay path actually uses:
 *
 *   - paired action-difference error: (sampled_i − sampled_j) − (exact_i − exact_j)
 *     for every action pair inside a decision, which is the quantity a replay
 *     claim ("this move is better by X") is built from;
 *   - ranking accuracy: top-1 agreement, pairwise sign agreement, mean Kendall
 *     tau over each decision's actions;
 *   - decision regret of following the sampled argmax, and the share of that
 *     regret that is pure selection (max of noisy estimates vs the sampled
 *     value of the exact best action).
 *
 * It never recomputes or rewrites the source evidence, and it cannot be used on
 * a live decision: nothing here is imported by the policy path.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, quantile } from '../stats';

interface ActionRow {
  readonly move: number;
  readonly hold: number;
  readonly exact: number;
  readonly sampled: number;
  readonly se: number;
  readonly intervalCovers?: boolean;
}

interface SamplerRow {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly chosen: number;
  readonly exactBestAction: number;
  readonly sampledBestAction: number;
  readonly regretIntervalCovers?: boolean;
  readonly actions: readonly ActionRow[];
}

export interface EstimatorAudit {
  readonly kind: 'estimator-audit';
  readonly generatedAt: string;
  readonly source: { readonly path: string; readonly generatedAt: string; readonly decisions: number };
  readonly note: string;
  readonly counts: {
    readonly decisions: number;
    readonly actionPairs: number;
    readonly informativePairs: number;
  };
  readonly level: {
    readonly signedBias: number;
    readonly mae: number;
    readonly rmse: number;
    readonly intervalCoverage: number;
  };
  readonly pairedDifference: {
    readonly signedBias: number;
    readonly mae: number;
    readonly rmse: number;
    readonly p90Abs: number;
    readonly signAgreement: number;
    readonly kendallTauMean: number;
    readonly exactRankingShare: number;
    readonly regretsAbove100Share: number;
    readonly regretsAbove300Share: number;
  };
  readonly ranking: {
    readonly top1Agreement: number;
    readonly topTwoOverlap: number;
    readonly meanExactTopGap: number;
    readonly meanSampledTopGap: number;
    readonly gapInflation: number;
  };
  readonly selection: {
    readonly meanInflation: number;
    readonly positiveInflationShare: number;
    readonly meanSamplerRegret: number;
    readonly p90SamplerRegret: number;
    readonly maxSamplerRegret: number;
    readonly meanEngineRegret: number;
    readonly pairedBestChosenCoverage: number;
  };
  readonly reading: readonly string[];
}

function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}
function rmse(xs: readonly number[]): number {
  return xs.length ? Math.sqrt(xs.reduce((a, b) => a + b * b, 0) / xs.length) : 0;
}

export function runEstimatorAudit(options: { input: string; outDir: string }): EstimatorAudit {
  const raw = JSON.parse(readFileSync(options.input, 'utf8')) as {
    generatedAt?: string;
    rows: readonly SamplerRow[];
    summary?: Record<string, number>;
  };
  const rows = raw.rows;
  const pairErrors: number[] = [];
  const signed: number[] = [];
  const taus: number[] = [];
  let informative = 0;
  let agree = 0;
  let informativePairs = 0;
  const levelErrors: number[] = [];
  const covered: boolean[] = [];
  const inflation: number[] = [];
  const samplerRegret: number[] = [];
  const engineRegret: number[] = [];
  const exactGaps: number[] = [];
  const sampledGaps: number[] = [];
  let exactRankings = 0;
  let top1 = 0;
  let topTwo = 0;

  for (const row of rows) {
    const actions = row.actions;
    if (actions.length < 2) continue;
    for (const a of actions) {
      levelErrors.push(a.sampled - a.exact);
      covered.push(Math.abs(a.sampled - a.exact) <= 1.96 * a.se);
    }
    const byExact = [...actions].sort((a, b) => b.exact - a.exact);
    const bySampled = [...actions].sort((a, b) => b.sampled - a.sampled);
    if (byExact[0]!.move === bySampled[0]!.move) top1++;
    const exactTop = new Set(byExact.slice(0, 2).map((a) => a.move));
    const sampledTop = new Set(bySampled.slice(0, 2).map((a) => a.move));
    topTwo += [...exactTop].filter((m) => sampledTop.has(m)).length;
    const sameOrder = byExact.length === bySampled.length && byExact.every((a, i) => a.move === bySampled[i]!.move);
    if (sameOrder) exactRankings++;

    exactGaps.push(byExact[0]!.exact - byExact[1]!.exact);
    sampledGaps.push(bySampled[0]!.sampled - bySampled[1]!.sampled);

    const exactBest = byExact[0]!;
    const sampledBest = bySampled[0]!;
    inflation.push(sampledBest.sampled - exactBest.sampled);
    samplerRegret.push(exactBest.exact - sampledBest.exact);
    const chosen = actions.find((a) => a.move === row.chosen);
    if (chosen) engineRegret.push(exactBest.exact - chosen.exact);

    let concordant = 0;
    let discordant = 0;
    for (let i = 0; i < actions.length; i++) {
      for (let j = i + 1; j < actions.length; j++) {
        const a = actions[i]!;
        const b = actions[j]!;
        const de = a.exact - b.exact;
        const ds = a.sampled - b.sampled;
        const error = ds - de;
        pairErrors.push(error);
        signed.push(error);
        if (de !== 0) {
          informative++;
          informativePairs++;
          if (ds === 0) agree += 0.5;
          else if (Math.sign(ds) === Math.sign(de)) agree += 1;
          if (ds === 0) continue; // a tie is not informative for tau
          if (Math.sign(ds) === Math.sign(de)) concordant += 1;
          else discordant += 1;
        }
      }
    }
    if (concordant + discordant > 0) taus.push((concordant - discordant) / (concordant + discordant));
  }

  const abs = pairErrors.map((x) => Math.abs(x));
  const dSamp = describe(samplerRegret);
  const result: EstimatorAudit = {
    kind: 'estimator-audit',
    generatedAt: new Date().toISOString(),
    source: { path: options.input, generatedAt: raw.generatedAt ?? 'unknown', decisions: rows.length },
    note:
      'Recomputes estimator error and ranking accuracy from a stored sampler-check artifact. ' +
      'Levels are policy values under the fixed continuation; only the paired best-vs-chosen interval ' +
      'has a stored covariance, so pair-level interval coverage is not reported.',
    counts: { decisions: rows.length, actionPairs: pairErrors.length, informativePairs: informative },
    level: {
      signedBias: mean(levelErrors),
      mae: mean(levelErrors.map(Math.abs)),
      rmse: rmse(levelErrors),
      intervalCoverage: covered.length ? covered.filter(Boolean).length / covered.length : 0,
    },
    pairedDifference: {
      signedBias: mean(signed),
      mae: mean(abs),
      rmse: rmse(pairErrors),
      p90Abs: quantile([...abs].sort((a, b) => a - b), 0.9),
      signAgreement: informativePairs ? agree / informativePairs : 0,
      kendallTauMean: mean(taus),
      exactRankingShare: rows.length ? exactRankings / rows.length : 0,
      regretsAbove100Share: dSamp.n ? samplerRegret.filter((x) => x > 100).length / dSamp.n : 0,
      regretsAbove300Share: dSamp.n ? samplerRegret.filter((x) => x > 300).length / dSamp.n : 0,
    },
    ranking: {
      top1Agreement: rows.length ? top1 / rows.length : 0,
      topTwoOverlap: rows.length ? topTwo / rows.length : 0,
      meanExactTopGap: mean(exactGaps),
      meanSampledTopGap: mean(sampledGaps),
      gapInflation: mean(sampledGaps) - mean(exactGaps),
    },
    selection: {
      meanInflation: mean(inflation),
      positiveInflationShare: inflation.length ? inflation.filter((x) => x > 0).length / inflation.length : 0,
      meanSamplerRegret: dSamp.mean,
      p90SamplerRegret: dSamp.p90,
      maxSamplerRegret: dSamp.max,
      meanEngineRegret: mean(engineRegret),
      pairedBestChosenCoverage: rows.filter((r) => r.regretIntervalCovers === true).length / Math.max(1, rows.length),
    },
    reading: [
      'A pair error is the sampled version of "A beats B by X" minus the exact version of the same quantity.',
      'Sign agreement above 0.5 means the sampler ranks actions better than chance; it does not make a single pair significant.',
      'Mean inflation > 0 is the winner\'s curse: the maximum of noisy action estimates is optimistic even when every action is unbiased.',
      'Regret is measured against the optimal value, so it includes continuation-policy error; it is an upper bound on what better ranking alone can recover.',
    ],
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'estimator-audit.json'), JSON.stringify(result, null, 2) + '\n');
  writeFileSync(join(options.outDir, 'estimator-audit.md'), markdown(result));
  return result;
}

function f(x: number, d = 1): string {
  return x.toFixed(d);
}

function markdown(r: EstimatorAudit): string {
  return [
    '# Replay estimator audit',
    '',
    `Source **${r.source.path}** (generated ${r.source.generatedAt}), ${r.counts.decisions} endgame decisions, ` +
      `${r.counts.actionPairs} action pairs (${r.counts.informativePairs} with a nonzero exact difference).`,
    '',
    '| Quantity | Value |',
    '|---|---:|',
    `| Level signed bias | ${f(r.level.signedBias)} |`,
    `| Level MAE / RMSE | ${f(r.level.mae)} / ${f(r.level.rmse)} |`,
    `| Per-action 95% interval coverage | ${f(r.level.intervalCoverage * 100)}% |`,
    `| **Paired action-difference signed bias** | **${f(r.pairedDifference.signedBias)}** |`,
    `| **Paired action-difference MAE / RMSE** | **${f(r.pairedDifference.mae)} / ${f(r.pairedDifference.rmse)}** |`,
    `| Paired action-difference p90 absolute error | ${f(r.pairedDifference.p90Abs)} |`,
    `| Pairwise sign agreement | ${f(r.pairedDifference.signAgreement * 100)}% |`,
    `| Mean Kendall tau per decision | ${f(r.pairedDifference.kendallTauMean, 3)} |`,
    `| Decisions ranked exactly | ${f(r.pairedDifference.exactRankingShare * 100)}% |`,
    `| Top-1 agreement | ${f(r.ranking.top1Agreement * 100)}% |`,
    `| Mean top-two overlap | ${f(r.ranking.topTwoOverlap, 2)} of 2 |`,
    `| Exact top gap / sampled top gap | ${f(r.ranking.meanExactTopGap)} / ${f(r.ranking.meanSampledTopGap)} |`,
    `| Gap inflation | ${f(r.ranking.gapInflation)} |`,
    `| **Selection inflation** | **${f(r.selection.meanInflation)}** |`,
    `| Decisions where the sampled best is not the exact best (inflation > 0) | ${f(r.selection.positiveInflationShare * 100)}% |`,
    `| Sampler-argmax regret mean / p90 / max | ${f(r.selection.meanSamplerRegret)} / ${f(r.selection.p90SamplerRegret)} / ${f(r.selection.maxSamplerRegret)} |`,
    `| Decisions with sampler regret > 100 / > 300 | ${f(r.pairedDifference.regretsAbove100Share * 100)}% / ${f(r.pairedDifference.regretsAbove300Share * 100)}% |`,
    `| Engine move regret (mean) | ${f(r.selection.meanEngineRegret)} |`,
    `| Paired best-vs-chosen interval coverage | ${f(r.selection.pairedBestChosenCoverage * 100)}% |`,
    '',
    '## Reading this',
    '',
    ...r.reading.map((line) => `- ${line}`),
    '',
  ].join('\n');
}
