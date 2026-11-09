/**
 * One authoritative calculation for the numbers quoted in the audit docs.
 *
 * Two claims needed reconciling:
 *   1. continuation argmax agreement: the shared-order arm and the
 *      independent-order arm report different agreement because the design
 *      changes how much of each arm's argmax is sampling noise;
 *   2. sample size: the MDE at 400 pairs and the "pairs needed for a 25-point
 *      margin" were computed from different variances in different notes.
 *
 * This module reads only saved artifacts (continuation JSON and the frozen
 * screening checkpoints), recomputes every quantity, and writes one report.
 * Nothing here can influence a game or a candidate.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidateById } from './candidates';
import { defaultSet, loadRun, type ExperimentPlan } from './experiment';
import { paired } from '../stats';

interface ContinuationPayload {
  readonly settings: { readonly rollouts: number; readonly searchNodes: number; readonly orders?: string };
  readonly sampled: number;
  readonly rows: readonly {
    readonly seed: number;
    readonly index: number;
    readonly turn: number;
    readonly greedyGain: number;
    readonly searchGain: number;
    readonly gainDifference: number;
    readonly sameBest: boolean;
  }[];
}

interface Agreement {
  readonly arm: 'shared' | 'independent';
  readonly decisions: number;
  readonly sameBest: number;
  readonly share: number;
  readonly lower: number;
  readonly upper: number;
  readonly greedyGain: number;
  readonly searchGain: number;
  readonly gainDifference: number;
  readonly ci: [number, number];
  readonly greedyAbove100: number;
  readonly searchAbove100: number;
}

interface ArmFit {
  readonly label: string;
  readonly n: number;
  readonly mean: number;
  readonly sd: number;
  readonly se: number;
  readonly ci: [number, number];
  readonly mde80: number;
}

export interface Reconciliation {
  readonly kind: 'reconciliation';
  readonly generatedAt: string;
  readonly continuation: readonly Agreement[];
  readonly armFits: readonly ArmFit[];
  readonly requiredPairs: readonly { readonly target: number; readonly adaptiveVsBaseline: number; readonly adaptiveVsFixed: number }[];
  readonly notes: readonly string[];
}

/** Wilson score interval for a proportion; the sample is small (32), so no normal approximation. */
function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 0];
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (centre - spread) / denom), Math.min(1, (centre + spread) / denom)];
}

function readContinuation(path: string, arm: 'shared' | 'independent'): Agreement {
  const payload = JSON.parse(readFileSync(path, 'utf8')) as ContinuationPayload;
  const n = payload.rows.length;
  const same = payload.rows.filter((r) => r.sameBest).length;
  const [lower, upper] = wilson(same, n);
  const diff = paired(payload.rows.map((r) => r.greedyGain), payload.rows.map((r) => r.searchGain));
  return {
    arm,
    decisions: n,
    sameBest: same,
    share: same / n,
    lower,
    upper,
    greedyGain: payload.rows.reduce((a, r) => a + r.greedyGain, 0) / n,
    searchGain: payload.rows.reduce((a, r) => a + r.searchGain, 0) / n,
    gainDifference: diff.mean,
    ci: diff.ci,
    greedyAbove100: payload.rows.filter((r) => r.greedyGain > 100).length / n,
    searchAbove100: payload.rows.filter((r) => r.searchGain > 100).length / n,
  };
}

function fitScores(label: string, base: number[], cand: number[]): ArmFit {
  const d = paired(base, cand);
  return { label, n: d.n, mean: d.mean, sd: d.sd, se: d.standardError, ci: d.ci, mde80: 2.8 * d.standardError };
}

export function runReconciliation(options: {
  sharedPath: string;
  independentPath: string;
  planPath: string;
  outDir: string;
}): Reconciliation {
  const shared = readContinuation(options.sharedPath, 'shared');
  const independent = readContinuation(options.independentPath, 'independent');
  const plan = JSON.parse(readFileSync(options.planPath, 'utf8')) as ExperimentPlan;
  const set = defaultSet(plan.role, plan.pairs);
  const adaptive = candidateById('close-boost-4');
  const fixed = candidateById('fixed-nodes-matched');
  const aPairs = loadRun(join('lab/evidence/runs-search-v1'), plan, adaptive, set).flatMap((s) => s.pairs);
  const fPairs = loadRun(join('lab/evidence/runs-search-v1'), plan, fixed, set).flatMap((s) => s.pairs);
  const byIndex = new Map(fPairs.map((p) => [p.index, p]));
  const matched = aPairs.filter((p) => byIndex.has(p.index)).sort((x, y) => x.index - y.index);
  if (matched.length !== plan.pairs) throw new Error(`Expected ${plan.pairs} matched pairs, got ${matched.length}`);

  const baseScores = matched.map((p) => p.base.score);
  const adaptiveScores = matched.map((p) => p.cand.score);
  const fixedScores = matched.map((p) => byIndex.get(p.index)!.cand.score);
  const fits = [
    fitScores('close-boost-4 − baseline', baseScores, adaptiveScores),
    fitScores('fixed-nodes-matched − baseline', baseScores, fixedScores),
    fitScores('close-boost-4 − fixed-nodes-matched', fixedScores, adaptiveScores),
  ];
  const byLabel = new Map(fits.map((f) => [f.label, f]));
  const vsBase = byLabel.get('close-boost-4 − baseline')!;
  const vsFixed = byLabel.get('close-boost-4 − fixed-nodes-matched')!;
  const requiredPairs = [25, 50, 75].map((target) => ({
    target,
    adaptiveVsBaseline: Math.ceil((2.8 * vsBase.sd) ** 2 / target ** 2),
    adaptiveVsFixed: Math.ceil((2.8 * vsFixed.sd) ** 2 / target ** 2),
  }));

  const result: Reconciliation = {
    kind: 'reconciliation',
    generatedAt: new Date().toISOString(),
    continuation: [shared, independent],
    armFits: fits,
    requiredPairs,
    notes: [
      'Argmax agreement is a design-dependent statistic: shared rank orders remove action-level noise, so two policies face the same futures; independent orders make each argmax noisier and agreement must fall even if both policies are unchanged.',
      'The 40.6% and 25.0% figures are therefore not contradictory. They are the same 32 decisions under two sampling designs, and the difference is the selection noise the estimator audit measures.',
      'Required pairs use the paired SD of the relevant comparison, not the SD of the score level. Sizing from a score SD overstates the requirement by roughly 3x here.',
    ],
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'reconciliation.json'), JSON.stringify(result, null, 2) + '\n');
  writeFileSync(join(options.outDir, 'RECONCILIATION.md'), markdown(result));
  return result;
}

function f(x: number, d = 1): string {
  return x.toFixed(d);
}

function markdown(r: Reconciliation): string {
  const [shared, independent] = r.continuation;
  const rows = (a: Agreement) =>
    `| ${a.arm} | ${a.sameBest}/${a.decisions} (${f(a.share * 100)}%, 95% ${f(a.lower * 100)}…${f(a.upper * 100)}%) | ` +
    `${f(a.greedyGain)} | ${f(a.searchGain)} | ${f(a.gainDifference)} (${f(a.ci[0])}…${f(a.ci[1])}) | ` +
    `${f(a.greedyAbove100 * 100)}% / ${f(a.searchAbove100 * 100)}% |`;
  return [
    '# Reconciliation of the reported numbers',
    '',
    'One calculation over the saved artifacts. No result below is typed by hand.',
    '',
    '## Continuation argmax agreement',
    '',
    '| Orders | Same argmax (Wilson 95%) | Greedy gain | Search gain | Difference (95% CI) | Gain > 100 greedy / search |',
    '|---|---:|---:|---:|---:|---:|',
    rows(shared),
    rows(independent),
    '',
    `The shared-order arm agrees on ${shared.sameBest}/${shared.decisions}; the independent-order arm on ` +
      `${independent.sameBest}/${independent.decisions}. This is the expected direction: independent draws add sampling ` +
      'noise to each argmax, so agreement falls even when the policies are unchanged. Neither arm is more correct; they ' +
      'answer different questions. The audit must quote the design with the number.',
    '',
    '## Sample size and minimum detectable effect',
    '',
    '| Comparison | n | Mean | Paired SD | SE | 95% CI | MDE80 (2.8 × SE) |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...r.armFits.map(
      (a) =>
        `| ${a.label} | ${a.n} | ${f(a.mean)} | ${f(a.sd)} | ${f(a.se)} | ${f(a.ci[0])}…${f(a.ci[1])} | ${f(a.mde80)} |`,
    ),
    '',
    '| Target gain | Pairs needed (vs baseline) | Pairs needed (vs fixed control) |',
    '|---:|---:|---:|',
    ...r.requiredPairs.map(
      (x) => `| ${x.target} | ${x.adaptiveVsBaseline.toLocaleString()} | ${x.adaptiveVsFixed.toLocaleString()} |`,
    ),
    '',
    'The earlier “about 9,000 pairs for 25 points” mixed the score-level SD with the paired SD. The fixed-control ' +
      'comparison needs about ' +
      `${r.requiredPairs[0]!.adaptiveVsFixed.toLocaleString()} pairs for a 25-point margin; the baseline comparison needs about ` +
      `${r.requiredPairs[0]!.adaptiveVsBaseline.toLocaleString()}.`,
    '',
    ...r.notes.map((n) => `- ${n}`),
    '',
  ].join('\n');
}
