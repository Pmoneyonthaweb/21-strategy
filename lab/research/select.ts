/**
 * Apply the predeclared screening rule to saved screening reports.
 *
 * Rule (frozen in lab/experiments/decision-lab-v1-screening.json before the
 * run): a candidate advances only when all pairs are complete, both guardrails
 * pass and its paired mean difference is positive. If several advance, the
 * finalist is the highest paired mean. This script does not look at validation
 * or holdout data and cannot promote anything.
 *
 *   npx tsx lab/research/select.ts --runs lab/evidence/runs-v1 \
 *     --out lab/evidence/runs-v1/screen-selection.json
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface Report {
  purpose: string;
  candidate: { id: string; label: string; hash: string };
  paired: {
    pairs: number;
    plannedPairs: number;
    complete: boolean;
    meanDifference: number;
    ci95: [number, number];
    decision: string;
    screenAdvance: boolean;
    guardrails: { pass: boolean; p10Pass: boolean; below6000Pass: boolean };
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (key: string, fallback: string): string => {
    const i = argv.indexOf(`--${key}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
  };
  const runs = arg('runs', 'lab/evidence/runs-v1');
  const out = arg('out', join(runs, 'screen-selection.json'));
  if (!existsSync(runs)) throw new Error(`No runs directory ${runs}`);
  const reports = readdirSync(runs)
    .filter((f) => f.includes('-screen-') && f.endsWith('-report.json'))
    .map((f) => JSON.parse(readFileSync(join(runs, f), 'utf8')) as Report)
    .sort((a, b) => a.candidate.id.localeCompare(b.candidate.id));
  if (!reports.length) throw new Error('No screening reports found; run screening first');
  const incomplete = reports.filter((r) => !r.paired.complete);
  const inconsistent = reports.filter((r) => r.paired.pairs !== reports[0]!.paired.plannedPairs);
  if (incomplete.length || inconsistent.length) {
    throw new Error(
      `Screening is not complete: ${reports.map((r) => `${r.candidate.id}=${r.paired.pairs}/${r.paired.plannedPairs}`).join(', ')}. ` +
        'Resume the missing shards; do not select on partial data.',
    );
  }
  const advancing = reports.filter((r) => r.paired.screenAdvance);
  const rejected = reports.filter((r) => !r.paired.screenAdvance);
  const ranked = [...advancing].sort((a, b) => b.paired.meanDifference - a.paired.meanDifference);
  const selected = ranked[0] ?? null;
  const payload = {
    kind: 'screening-selection',
    generatedAt: new Date().toISOString(),
    rule: 'complete 400 pairs + both guardrails + paired mean > 0; finalist = highest paired mean among advancing',
    advancing: ranked.map((r) => ({ id: r.candidate.id, meanDifference: r.paired.meanDifference, ci95: r.paired.ci95 })),
    rejected: rejected.map((r) => ({ id: r.candidate.id, meanDifference: r.paired.meanDifference, ci95: r.paired.ci95, decision: r.paired.decision, guardrails: r.paired.guardrails })),
    selected: selected ? { id: selected.candidate.id, label: selected.candidate.label, hash: selected.candidate.hash, meanDifference: selected.paired.meanDifference, ci95: selected.paired.ci95 } : null,
    next: selected ? 'Freeze this candidate in lab/experiments/decision-lab-v1-validation.json and run validation.' : 'No candidate advances. Do not open validation or holdout; report the screening failure.',
  };
  writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
  console.log(JSON.stringify(payload, null, 2));
}

main();
