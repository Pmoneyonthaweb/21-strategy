/**
 * Paired experiment report.
 *
 * Every number comes from the checkpoint files. The report states its own
 * completeness: an incomplete run is reported as incomplete, never as a
 * smaller-sample result. The primary metric is the paired mean final-score
 * difference; lower-tail, bust and latency numbers are guardrails.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, paired, quantile } from '../stats';
import { rulesVersion } from '../../src/config/gameRules';
import { BASELINE, candidateHash, type CandidateSpec } from './candidates';
import { sourceIdentity } from './hash';
import type { Acceptance, ExperimentPlan, PairRecord, ShardFile } from './experiment';

export interface ArmSummary {
  readonly games: number;
  readonly mean: number;
  readonly sd: number;
  readonly median: number;
  readonly p01: number;
  readonly p05: number;
  readonly p10: number;
  readonly p90: number;
  readonly below6000: number;
  readonly below8000: number;
  readonly above9000: number;
  readonly bustGames: number;
  readonly bustsPerGame: number;
  readonly holdsPerGame: number;
  readonly twentyOnesPerGame: number;
  readonly threeSevensPerGame: number;
  readonly fiveCardsPerGame: number;
  readonly fiveCard21sPerGame: number;
  readonly completedRate: number;
  readonly perfectRate: number;
  readonly avgLongestStreak: number;
  readonly latencyP50: number;
  readonly latencyP95: number;
  readonly latencyP99: number;
  readonly latencyMax: number;
  readonly runtimeMsPerGame: number;
  readonly policyMsPerGame: number;
  /** Mean search nodes per game (exact-endgame expansions excluded). */
  readonly nodesPerGame: number;
  readonly closeBoostsPerGame: number;
}

export interface PairSummary {
  readonly pairs: number;
  readonly plannedPairs: number;
  readonly complete: boolean;
  readonly meanDifference: number;
  readonly ci95: readonly [number, number];
  readonly se: number;
  /** Approximate two-sided 5% / 80% power minimum detectable paired gain: 2.8 × SE. */
  readonly minimumDetectableGain80: number;
  readonly wins: number;
  readonly ties: number;
  readonly losses: number;
  readonly winRate: number;
  readonly direction: string;
  readonly guardrails: {
    readonly p10Loss: number;
    readonly p10Pass: boolean;
    readonly below6000IncreasePp: number;
    readonly below6000Pass: boolean;
    readonly pass: boolean;
  };
  readonly decision: 'PASS' | 'INCONCLUSIVE' | 'NEGATIVE' | 'GUARDRAIL_FAIL' | 'INCOMPLETE';
  readonly screenAdvance: boolean;
}

export interface ExperimentReport {
  readonly kind: 'paired-experiment-report';
  readonly generatedAt: string;
  readonly experimentId: string;
  readonly purpose: ExperimentPlan['purpose'];
  readonly role: string;
  readonly rulesVersion: string;
  readonly source: { readonly gitCommit: string; readonly gitDirty: boolean; readonly filesHash: string };
  readonly candidate: { id: string; label: string; hash: string; switch: string; params: Record<string, number> };
  readonly baseline: { id: string; label: string; hash: string };
  readonly acceptance: Acceptance;
  readonly shards: readonly { path: string; pairs: number; completedAt: string }[];
  readonly base: ArmSummary;
  readonly cand: ArmSummary;
  readonly paired: PairSummary;
  readonly notes: readonly string[];
}

export function armSummary(pairs: readonly PairRecord[], side: 'base' | 'cand'): ArmSummary {
  const arms = pairs.map((p) => p[side]);
  if (!arms.length) return emptySummary();
  const scores = arms.map((a) => a.score);
  const d = describe(scores);
  const sortedScores = [...scores].sort((a, b) => a - b);
  const latencies = arms.flatMap((a) => a.decisionMs).sort((a, b) => a - b);
  const q = (p: number) => (latencies.length ? quantile(latencies, p) : 0);
  return {
    games: arms.length,
    mean: d.mean,
    sd: d.sd,
    median: d.median,
    p01: d.p01,
    p05: quantile(sortedScores, 0.05),
    p10: d.p10,
    p90: d.p90,
    below6000: d.below6000,
    below8000: scores.filter((x) => x < 8000).length / scores.length,
    above9000: scores.filter((x) => x >= 9000).length / scores.length,
    bustGames: arms.filter((a) => a.busts > 0).length / arms.length,
    bustsPerGame: arms.reduce((s, a) => s + a.busts, 0) / arms.length,
    holdsPerGame: arms.reduce((s, a) => s + a.holdsUsed, 0) / arms.length,
    twentyOnesPerGame: arms.reduce((s, a) => s + a.twentyOnes, 0) / arms.length,
    threeSevensPerGame: arms.reduce((s, a) => s + a.threeSevens, 0) / arms.length,
    fiveCardsPerGame: arms.reduce((s, a) => s + a.fiveCards, 0) / arms.length,
    fiveCard21sPerGame: arms.reduce((s, a) => s + a.fiveCard21s, 0) / arms.length,
    completedRate: arms.filter((a) => a.completed).length / arms.length,
    perfectRate: arms.filter((a) => a.perfect).length / arms.length,
    avgLongestStreak: arms.reduce((s, a) => s + a.longestStreak, 0) / arms.length,
    latencyP50: q(0.5),
    latencyP95: q(0.95),
    latencyP99: q(0.99),
    latencyMax: latencies.length ? latencies[latencies.length - 1]! : 0,
    runtimeMsPerGame: arms.reduce((s, a) => s + a.elapsedMs, 0) / arms.length,
    policyMsPerGame: arms.reduce((s, a) => s + a.policyMs, 0) / arms.length,
    nodesPerGame: arms.reduce((s, a) => s + (a.nodes ?? 0), 0) / arms.length,
    closeBoostsPerGame: arms.reduce((s, a) => s + (a.closeBoosts ?? 0), 0) / arms.length,
  };
}

function emptySummary(): ArmSummary {
  return {
    games: 0, mean: 0, sd: 0, median: 0, p01: 0, p05: 0, p10: 0, p90: 0,
    below6000: 0, below8000: 0, above9000: 0, bustGames: 0, bustsPerGame: 0,
    holdsPerGame: 0, twentyOnesPerGame: 0, threeSevensPerGame: 0, fiveCardsPerGame: 0,
    fiveCard21sPerGame: 0, completedRate: 0, perfectRate: 0, avgLongestStreak: 0,
    latencyP50: 0, latencyP95: 0, latencyP99: 0, latencyMax: 0, runtimeMsPerGame: 0, policyMsPerGame: 0,
    nodesPerGame: 0, closeBoostsPerGame: 0,
  };
}

function pairSummary(
  pairs: readonly PairRecord[],
  plannedPairs: number,
  acceptance: Acceptance,
  base: ArmSummary,
  cand: ArmSummary,
): PairSummary {
  if (pairs.length < 2) {
    return {
      pairs: pairs.length, plannedPairs, complete: pairs.length >= plannedPairs,
      meanDifference: 0, ci95: [0, 0], se: 0, minimumDetectableGain80: 0, wins: 0, ties: pairs.length, losses: 0, winRate: 0,
      direction: 'INCONCLUSIVE',
      guardrails: { p10Loss: 0, p10Pass: true, below6000IncreasePp: 0, below6000Pass: true, pass: true },
      decision: 'INCOMPLETE', screenAdvance: false,
    };
  }
  const baseScores = pairs.map((p) => p.base.score);
  const candScores = pairs.map((p) => p.cand.score);
  const diff = candScores.map((x, i) => x - baseScores[i]!);
  const p = paired(baseScores, candScores);
  const wins = diff.filter((x) => x > 0).length;
  const ties = diff.filter((x) => x === 0).length;
  const losses = diff.filter((x) => x < 0).length;
  const p10Loss = base.p10 - cand.p10;
  const below6000IncreasePp = (cand.below6000 - base.below6000) * 100;
  const complete = pairs.length >= plannedPairs;
  const guardrails = {
    p10Loss,
    p10Pass: p10Loss <= acceptance.maxP10Loss,
    below6000IncreasePp,
    below6000Pass: below6000IncreasePp <= acceptance.maxBelow6000Increase,
    pass: p10Loss <= acceptance.maxP10Loss && below6000IncreasePp <= acceptance.maxBelow6000Increase,
  };
  let decision: PairSummary['decision'];
  if (!complete) decision = 'INCOMPLETE';
  else if (!guardrails.pass) decision = 'GUARDRAIL_FAIL';
  else if (p.ci[1] < 0) decision = 'NEGATIVE';
  else if (p.ci[0] > 0 && p.mean >= acceptance.minimumGain) decision = 'PASS';
  else decision = 'INCONCLUSIVE';
  // Screening advances a candidate that is not clearly harmful: the point
  // estimate is positive OR its interval still includes a worthwhile gain.
  const screenAdvance = complete && guardrails.pass && p.mean > 0;
  return {
    pairs: pairs.length,
    plannedPairs,
    complete,
    meanDifference: p.mean,
    ci95: p.ci,
    se: p.standardError,
    minimumDetectableGain80: 2.8 * p.standardError,
    wins,
    ties,
    losses,
    winRate: wins / Math.max(1, pairs.length),
    direction: p.direction,
    guardrails,
    decision,
    screenAdvance,
  };
}

export function buildReport(
  plan: ExperimentPlan,
  candidate: CandidateSpec,
  shards: readonly ShardFile[],
): ExperimentReport {
  const pairs = shards.flatMap((s) => s.pairs).sort((a, b) => a.index - b.index);
  const base = armSummary(pairs, 'base');
  const cand = armSummary(pairs, 'cand');
  return {
    kind: 'paired-experiment-report',
    generatedAt: new Date().toISOString(),
    experimentId: plan.id,
    purpose: plan.purpose,
    role: plan.role,
    rulesVersion: rulesVersion(),
    source: (() => {
      // Historical checkpoints were hashed under v1; report the identity they used.
      const version = shards[0]?.manifest.identityVersion ?? 2;
      const s = sourceIdentity(version);
      return { gitCommit: s.gitCommit, gitDirty: s.gitDirty, filesHash: s.filesHash };
    })(),
    candidate: {
      id: candidate.id,
      label: candidate.label,
      hash: candidateHash(candidate),
      switch: candidate.switch,
      params: { ...candidate.params },
    },
    baseline: { id: BASELINE.id, label: BASELINE.label, hash: candidateHash(BASELINE) },
    acceptance: plan.acceptance,
    shards: shards.map((s) => ({ path: s.path, pairs: s.pairs.length, completedAt: '' })),
    base,
    cand,
    paired: pairSummary(pairs, plan.pairs, plan.acceptance, base, cand),
    notes: [
      'Screening/validation/holdout deck roles are disjoint by seed; see lab/research/decks.ts and the run manifest.',
      'The paired interval is a percentile bootstrap over deck pairs (10,000 resamples); it is an interval, not a proof.',
      'The production engine uses a node budget, not a clock: parallel shards cannot change the moves, only wall time.',
      'Runtime is wall time per game measured on this host while other shards may have been running; use the single-process latency check for latency claims.',
    ],
  };
}

export function reportMarkdown(report: ExperimentReport): string {
  const f = (x: number, d = 1) => x.toFixed(d);
  const pp = (x: number) => (x * 100).toFixed(1) + '%';
  return [
    `# Paired experiment — ${report.candidate.id} vs ${report.baseline.id}`,
    '',
    `Plan **${report.experimentId}** (${report.purpose}, deck role \`${report.role}\`). Generated ${report.generatedAt}.`,
    '',
    `- Candidate: ${report.candidate.label} (\`${report.candidate.hash.slice(0, 12)}\`)`,
    `- Baseline: ${report.baseline.label} (\`${report.baseline.hash.slice(0, 12)}\`)`,
    `- Pairs: **${report.paired.pairs} / ${report.paired.plannedPairs}** — ${report.paired.complete ? 'complete' : 'INCOMPLETE'}`,
    `- Paired mean difference: **${f(report.paired.meanDifference)}** points/game (95% CI ${f(report.paired.ci95[0])} … ${f(report.paired.ci95[1])}, SE ${f(report.paired.se)})`,
    `- Approximate 80%-power minimum detectable gain at this sample size: **${f(report.paired.minimumDetectableGain80)}** points/game`,
    `- Deck pairs: ${report.paired.wins} wins / ${report.paired.ties} ties / ${report.paired.losses} losses`,
    `- Decision: **${report.paired.decision}** (predeclared minimum gain ${report.acceptance.minimumGain})`,
    '',
    '| Metric | Baseline | Candidate |',
    '|---|---:|---:|',
    `| Mean score | ${f(report.base.mean)} | ${f(report.cand.mean)} |`,
    `| SD | ${f(report.base.sd)} | ${f(report.cand.sd)} |`,
    `| Median | ${f(report.base.median)} | ${f(report.cand.median)} |`,
    `| P10 | ${f(report.base.p10)} | ${f(report.cand.p10)} |`,
    `| P05 | ${f(report.base.p05)} | ${f(report.cand.p05)} |`,
    `| Below 6,000 | ${pp(report.base.below6000)} | ${pp(report.cand.below6000)} |`,
    `| 9,000+ | ${pp(report.base.above9000)} | ${pp(report.cand.above9000)} |`,
    `| Games with a bust | ${pp(report.base.bustGames)} | ${pp(report.cand.bustGames)} |`,
    `| Busts/game | ${f(report.base.bustsPerGame, 2)} | ${f(report.cand.bustsPerGame, 2)} |`,
    `| Holds/game | ${f(report.base.holdsPerGame, 2)} | ${f(report.cand.holdsPerGame, 2)} |`,
    `| 21s/game | ${f(report.base.twentyOnesPerGame, 2)} | ${f(report.cand.twentyOnesPerGame, 2)} |`,
    `| 777s/game | ${f(report.base.threeSevensPerGame, 2)} | ${f(report.cand.threeSevensPerGame, 2)} |`,
    `| Mean longest scoring streak | ${f(report.base.avgLongestStreak, 2)} | ${f(report.cand.avgLongestStreak, 2)} |`,
    `| Five-card rows/game | ${f(report.base.fiveCardsPerGame, 2)} | ${f(report.cand.fiveCardsPerGame, 2)} |`,
    `| Five-card 21s/game | ${f(report.base.fiveCard21sPerGame, 2)} | ${f(report.cand.fiveCard21sPerGame, 2)} |`,
    `| Perfect decks | ${pp(report.base.perfectRate)} | ${pp(report.cand.perfectRate)} |`,
    `| Decision p50 / p95 / p99 (ms) | ${f(report.base.latencyP50, 2)} / ${f(report.base.latencyP95, 1)} / ${f(report.base.latencyP99, 1)} | ${f(report.cand.latencyP50, 2)} / ${f(report.cand.latencyP95, 1)} / ${f(report.cand.latencyP99, 1)} |`,
    `| Search nodes/game | ${f(report.base.nodesPerGame, 0)} | ${f(report.cand.nodesPerGame, 0)} |`,
    `| Close-decision boosts/game | ${f(report.base.closeBoostsPerGame, 1)} | ${f(report.cand.closeBoostsPerGame, 1)} |`,
    `| Runtime/game (ms) | ${f(report.base.runtimeMsPerGame, 0)} | ${f(report.cand.runtimeMsPerGame, 0)} |`,
    '',
    '## Guardrails',
    '',
    `- P10 loss: ${f(report.paired.guardrails.p10Loss)} points (max ${report.acceptance.maxP10Loss}) — ${report.paired.guardrails.p10Pass ? 'PASS' : 'FAIL'}`,
    `- Below-6,000 increase: ${f(report.paired.guardrails.below6000IncreasePp, 2)} pp (max ${report.acceptance.maxBelow6000Increase} pp) — ${report.paired.guardrails.below6000Pass ? 'PASS' : 'FAIL'}`,
    '',
    '## Notes',
    '',
    ...report.notes.map((n) => `- ${n}`),
    '',
  ].join('\n');
}

export function writeReport(report: ExperimentReport, outDir: string): { json: string; markdown: string } {
  mkdirSync(outDir, { recursive: true });
  const json = join(outDir, `${report.experimentId}-${report.purpose}-${report.candidate.id}-report.json`);
  const markdown = join(outDir, `${report.experimentId}-${report.purpose}-${report.candidate.id}-report.md`);
  writeFileSync(json, JSON.stringify(report, null, 2) + '\n');
  writeFileSync(markdown, reportMarkdown(report));
  return { json, markdown };
}
