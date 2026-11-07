/**
 * Direct paired comparison of the two compute arms on identical decks.
 *
 * The per-candidate reports compare each arm with baseline-B. The predeclared
 * primary comparison is adaptive vs the equal-realized-node fixed control, so
 * this script computes it directly from the two checkpoint sets, including the
 * actual node spend that the match is supposed to equal.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidateById } from '../research/candidates';
import { defaultSet, loadRun, type ExperimentPlan } from '../research/experiment';
import { describe, paired } from '../stats';

const outDir = 'lab/evidence/runs-search-v1';
const plan = JSON.parse(
  readFileSync('lab/experiments/search-round-v1-screening.json', 'utf8'),
) as ExperimentPlan;
const set = defaultSet(plan.role, plan.pairs);
const adaptive = candidateById('close-boost-4');
const fixed = candidateById('fixed-nodes-matched');
const aPairs = loadRun(outDir, plan, adaptive, set).flatMap((s) => s.pairs);
const fPairs = loadRun(outDir, plan, fixed, set).flatMap((s) => s.pairs);
const fByIndex = new Map(fPairs.map((p) => [p.index, p]));
const rows = aPairs
  .filter((p) => fByIndex.has(p.index))
  .sort((x, y) => x.index - y.index)
  .map((p) => ({ index: p.index, adaptive: p.cand, fixed: fByIndex.get(p.index)!.cand }));

if (rows.length < 30) {
  console.log(`only ${rows.length} matched pairs; need >= 30 for a decision`);
}
const aScores = rows.map((r) => r.adaptive.score);
const fScores = rows.map((r) => r.fixed.score);
const stats = paired(fScores, aScores);
const mean = (xs: number[]) => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : 0);
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!;
};
const aNodes = mean(rows.map((r) => r.adaptive.nodes));
const fNodes = mean(rows.map((r) => r.fixed.nodes));
const payload = {
  kind: 'arm-comparison',
  generatedAt: new Date().toISOString(),
  plan: plan.id,
  role: plan.role,
  primary: 'close-boost-4 vs fixed-nodes-matched (equal realized search nodes)',
  adaptive: adaptive.id,
  fixed: fixed.id,
  pairs: rows.length,
  plannedPairs: plan.pairs,
  complete: rows.length >= plan.pairs,
  score: {
    fixedMean: mean(fScores),
    adaptiveMean: mean(aScores),
    meanDifference: stats.mean,
    ci95: stats.ci,
    se: stats.standardError,
    direction: stats.direction,
    wins: Math.round(stats.wins * rows.length),
    ties: Math.round(stats.ties * rows.length),
    losses: Math.round(stats.losses * rows.length),
    fixedMedian: q(fScores, 0.5),
    adaptiveMedian: q(aScores, 0.5),
    fixedP10: q(fScores, 0.1),
    adaptiveP10: q(aScores, 0.1),
  },
  work: {
    fixedNodesPerGame: fNodes,
    adaptiveNodesPerGame: aNodes,
    ratio: fNodes ? aNodes / fNodes : 0,
    fixedBoostsPerGame: mean(rows.map((r) => r.fixed.closeBoosts)),
    adaptiveBoostsPerGame: mean(rows.map((r) => r.adaptive.closeBoosts)),
    fixedPolicyMs: mean(rows.map((r) => r.fixed.policyMs)),
    adaptivePolicyMs: mean(rows.map((r) => r.adaptive.policyMs)),
  },
  guardrails: {
    fixedBustGames: mean(rows.map((r) => (r.fixed.busts > 0 ? 1 : 0))),
    adaptiveBustGames: mean(rows.map((r) => (r.adaptive.busts > 0 ? 1 : 0))),
    fixedPerfect: mean(rows.map((r) => (r.fixed.perfect ? 1 : 0))),
    adaptivePerfect: mean(rows.map((r) => (r.adaptive.perfect ? 1 : 0))),
    fixedCompleted: mean(rows.map((r) => (r.fixed.completed ? 1 : 0))),
    adaptiveCompleted: mean(rows.map((r) => (r.adaptive.completed ? 1 : 0))),
    fixedLatency: describe(rows.flatMap((r) => r.fixed.decisionMs)),
    adaptiveLatency: describe(rows.flatMap((r) => r.adaptive.decisionMs)),
  },
};
writeFileSync(join(outDir, 'comparison-adaptive-vs-fixed.json'), JSON.stringify(payload, null, 2) + '\n');
const f = (x: number, d = 1) => x.toFixed(d);
const md = [
  '# Adaptive vs fixed compute — paired comparison',
  '',
  `Plan **${plan.id}**, ${rows.length}/${plan.pairs} matched pairs${payload.complete ? '' : ' (INCOMPLETE)'}.`,
  '',
  `- Adaptive: \`${adaptive.id}\` — production 2× close-decision boost raised to 4×.`,
  `- Fixed: \`${fixed.id}\` — uniform ${fixed.params.nodeBudget} node cap, no close boost.`,
  '',
  `**Paired mean difference (adaptive − fixed): ${f(stats.mean)} points/game** ` +
    `(95% CI ${f(stats.ci[0])} … ${f(stats.ci[1])}, SE ${f(stats.standardError)}).`,
  `Deck pairs: ${payload.score.wins} wins / ${payload.score.ties} ties / ${payload.score.losses} losses. ` +
    `Direction: **${stats.direction}**.`,
  '',
  '| Metric | Fixed | Adaptive |',
  '|---|---:|---:|',
  `| Mean score | ${f(payload.score.fixedMean)} | ${f(payload.score.adaptiveMean)} |`,
  `| Median | ${f(payload.score.fixedMedian)} | ${f(payload.score.adaptiveMedian)} |`,
  `| P10 | ${f(payload.score.fixedP10)} | ${f(payload.score.adaptiveP10)} |`,
  `| Search nodes/game | ${f(payload.work.fixedNodesPerGame, 0)} | ${f(payload.work.adaptiveNodesPerGame, 0)} |`,
  `| Node ratio (adaptive/fixed) | | ${f(payload.work.ratio, 3)} |`,
  `| Close boosts/game | ${f(payload.work.fixedBoostsPerGame, 1)} | ${f(payload.work.adaptiveBoostsPerGame, 1)} |`,
  `| Policy ms/game | ${f(payload.work.fixedPolicyMs, 0)} | ${f(payload.work.adaptivePolicyMs, 0)} |`,
  `| Games with a bust | ${f(payload.guardrails.fixedBustGames * 100, 1)}% | ${f(payload.guardrails.adaptiveBustGames * 100, 1)}% |`,
  `| Perfect decks | ${f(payload.guardrails.fixedPerfect * 100, 1)}% | ${f(payload.guardrails.adaptivePerfect * 100, 1)}% |`,
  `| Completed | ${f(payload.guardrails.fixedCompleted * 100, 1)}% | ${f(payload.guardrails.adaptiveCompleted * 100, 1)}% |`,
  '',
  '## Reading this',
  '',
  '- This is the predeclared primary test. If adaptive does not beat the equal-node fixed control, the gain is from ' +
    'doing more work, not from allocating it to close decisions.',
  '- The node ratio is measured, not assumed. A ratio far from 1 means the match failed and the comparison is ' +
    'not equal-compute.',
  '- These are screening decks (search-tuning); the confirmation set is untouched.',
  '',
].join('\n');
writeFileSync(join(outDir, 'comparison-adaptive-vs-fixed.md'), md + '\n');
console.log(md);
