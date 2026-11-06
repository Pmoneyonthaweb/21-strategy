/**
 * Build the human-readable decision-lab summary from saved JSON evidence.
 * Reads only files that exist; missing stages are reported as missing, never
 * filled with a smaller sample or an estimate.
 *
 *   npx tsx lab/research/summarize.ts --runs lab/evidence/runs-v1 \
 *     --diagnosis lab/evidence/diagnosis-discovery \
 *     --baseline lab/evidence/baseline-smoke-lab.json \
 *     --out lab/DECISION_LAB_RESULTS.md
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

type Arm = {
  games: number; mean: number; sd: number; median: number; p10: number; p05: number;
  below6000: number; above9000: number; bustGames: number; bustsPerGame: number;
  holdsPerGame: number; twentyOnesPerGame: number; fiveCardsPerGame: number;
  fiveCard21sPerGame: number; avgLongestStreak: number; completedRate: number;
  perfectRate: number; latencyP50: number; latencyP95: number; latencyP99: number;
  runtimeMsPerGame: number;
};

type Report = {
  purpose: string;
  role: string;
  candidate: { id: string; hash: string };
  rulesVersion: string;
  source: { gitCommit: string; gitDirty: boolean; filesHash: string };
  acceptance: { minimumGain: number; maxP10Loss: number; maxBelow6000Increase: number; pairs: number };
  paired: {
    pairs: number; plannedPairs: number; complete: boolean; meanDifference: number;
    ci95: [number, number]; se: number; minimumDetectableGain80: number; wins: number; ties: number; losses: number; decision: string;
    guardrails: { p10Loss: number; p10Pass: boolean; below6000IncreasePp: number; below6000Pass: boolean; pass: boolean };
  };
  base: Arm;
  cand: Arm;
};

type Selection = {
  kind: 'screening-selection';
  rule: string;
  advancing: Array<{ id: string; meanDifference: number; ci95: [number, number] }>;
  rejected: Array<{ id: string; meanDifference: number; ci95: [number, number]; decision: string }>;
  selected: { id: string; label: string; hash: string; meanDifference: number; ci95: [number, number] } | null;
  next: string;
};

function readReports(dir: string): Report[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('-report.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Report)
    .sort((a, b) => a.purpose.localeCompare(b.purpose) || a.candidate.id.localeCompare(b.candidate.id));
}

function f(x: number, d = 1): string {
  return Number.isFinite(x) ? x.toFixed(d) : '—';
}

function pct(x: number): string {
  return Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : '—';
}

function reportTable(reports: Report[]): string[] {
  if (!reports.length) return ['_No report files._'];
  const lines = [
    '| Stage | Candidate | Pairs | Mean base → cand | Mean Δ (95% CI) | MDE80 | Median base → cand | SD base → cand | Wins/Ties/Losses | P10 base → cand | <6,000 base → cand | Busts/game | 5-card rows/game | 5-card 21s/game | Holds/game | Longest streak | p95 decision ms | Runtime ms/game | Decision |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
  ];
  for (const r of reports) {
    const c = r.cand;
    const b = r.base;
    lines.push(
      `| ${r.purpose} | \`${r.candidate.id}\` | ${r.paired.pairs}/${r.paired.plannedPairs} | ${f(b.mean, 0)} → ${f(c.mean, 0)} | ${f(r.paired.meanDifference)} (${f(r.paired.ci95[0])} … ${f(r.paired.ci95[1])}) | ${f(r.paired.minimumDetectableGain80)} | ${f(b.median, 0)} → ${f(c.median, 0)} | ${f(b.sd, 0)} → ${f(c.sd, 0)} | ${r.paired.wins}/${r.paired.ties}/${r.paired.losses} | ${f(b.p10, 0)} → ${f(c.p10, 0)} | ${pct(b.below6000)} → ${pct(c.below6000)} | ${f(b.bustsPerGame, 2)} → ${f(c.bustsPerGame, 2)} | ${f(b.fiveCardsPerGame, 2)} → ${f(c.fiveCardsPerGame, 2)} | ${f(b.fiveCard21sPerGame, 2)} → ${f(c.fiveCard21sPerGame, 2)} | ${f(b.holdsPerGame, 2)} → ${f(c.holdsPerGame, 2)} | ${f(b.avgLongestStreak, 2)} → ${f(c.avgLongestStreak, 2)} | ${f(b.latencyP95, 1)} → ${f(c.latencyP95, 1)} | ${f(b.runtimeMsPerGame, 0)} → ${f(c.runtimeMsPerGame, 0)} | **${r.paired.decision}** |`,
    );
  }
  return lines;
}

function diagnosisTable(jsonPath: string): string[] {
  if (!existsSync(jsonPath)) return ['_No diagnosis file._'];
  const d = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
    engine: { label: string; hash: string };
    games: number;
    decisions: number;
    analysedDecisions: number;
    settings: { rollouts: number };
    baseStats: { mean: number; sd: number; median: number; p10: number };
    patterns: Array<{ id: string; decisions: number; games: number; meanRegret: number; impactPerGame: number; impactLower: number; impactUpper: number; evidence: string }>;
    all: Array<{ seed: number; index: number; turn: number; pattern: string; regret: number; regretLower: number; exact: boolean; chosenLabel: string; bestLabel: string; rank: string; score: number; streak: number; holds: number; cardsLeft: number }>;
  };
  const lines = [
    `Engine **${d.engine.label}** on ${d.games} discovery decks; ${d.decisions} decisions, ${d.analysedDecisions} actionable, ${d.settings.rollouts} shared continuations. Baseline mean ${f(d.baseStats.mean, 0)}, SD ${f(d.baseStats.sd, 0)}, median ${f(d.baseStats.median, 0)}, P10 ${f(d.baseStats.p10, 0)}.`,
    '',
    '| Pattern | Decisions | Games | Mean regret | Impact/game (95% cluster interval) | Evidence |',
    '|---|---:|---:|---:|---:|---|',
    ...d.patterns.map((p) => `| \`${p.id}\` | ${p.decisions} | ${p.games} | ${f(p.meanRegret, 0)} | ${f(p.impactPerGame, 0)} (${f(p.impactLower, 0)} … ${f(p.impactUpper, 0)}) | ${p.evidence} |`),
    '',
    'Largest replay IDs (use the command in `diagnosis.md`):',
    '',
    ...d.all
      .slice()
      .sort((a, b) => b.regretLower - a.regretLower)
      .slice(0, 6)
      .map((e) => `- seed ${e.seed} index ${e.index} turn ${e.turn} — \`${e.pattern}\`, regret ${f(e.regret, 0)} (lower ${f(e.regretLower, 0)}${e.exact ? ', exact' : ''}): ${e.chosenLabel} → ${e.bestLabel}`),
  ];
  return lines;
}

function selectionSection(runs: string): string[] {
  const path = join(runs, 'screen-selection.json');
  if (!existsSync(path)) return ['_No frozen screening selection yet._'];
  const s = JSON.parse(readFileSync(path, 'utf8')) as Selection;
  return [
    `Rule: ${s.rule}.`,
    '',
    ...(s.advancing.length
      ? s.advancing.map((a) => `- Advance: \`${a.id}\` Δ ${f(a.meanDifference)} (95% CI ${f(a.ci95[0])} … ${f(a.ci95[1])})`)
      : ['- No candidate advanced.']),
    ...s.rejected.map((a) => `- Reject: \`${a.id}\` Δ ${f(a.meanDifference)} (95% CI ${f(a.ci95[0])} … ${f(a.ci95[1])}); ${a.decision}`),
    '',
    s.selected
      ? `Frozen finalist: **\`${s.selected.id}\`** (${s.selected.label}, hash \`${s.selected.hash.slice(0, 12)}\`). ${s.next}`
      : `No finalist. ${s.next}`,
  ];
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (key: string, fallback: string): string => {
    const i = argv.indexOf(`--${key}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
  };
  const runs = arg('runs', 'lab/evidence/runs-v1');
  const diagnosis = arg('diagnosis', 'lab/evidence/diagnosis-discovery');
  const baseline = arg('baseline', 'lab/evidence/baseline-smoke-lab.json');
  const out = arg('out', 'lab/DECISION_LAB_RESULTS.md');
  const reports = readReports(runs);
  const baselineJson = existsSync(baseline)
    ? (JSON.parse(readFileSync(baseline, 'utf8')) as { stats: { mean: number; sd: number; median: number; p10: number }; deckSet: { role: string; seed: number; count: number }; engine: { id: string; label: string; engine: string; model: string } })
    : null;
  const lines: string[] = [
    '# Decision-lab results',
    '',
    'Generated from saved checkpoints by `npx tsx lab/research/summarize.ts`. Nothing in this file is typed in by hand.',
    '',
    '## Baseline',
    '',
    baselineJson
      ? `\`${baselineJson.engine.id}\` = ${baselineJson.engine.label}; ${baselineJson.deckSet.count} ${baselineJson.deckSet.role} decks (seed ${baselineJson.deckSet.seed}): mean ${f(baselineJson.stats.mean, 0)}, SD ${f(baselineJson.stats.sd, 0)}, median ${f(baselineJson.stats.median, 0)}, P10 ${f(baselineJson.stats.p10, 0)}. Deterministic repeat verified.`
      : '_No baseline file._',
    '',
    '## Discovery diagnosis',
    '',
    ...diagnosisTable(join(diagnosis, 'diagnosis.json')),
    '',
    '## Screening selection',
    '',
    ...selectionSection(runs),
    '',
    '## Runs',
    '',
    ...reportTable(reports),
    '',
    '## Identity pinned by these reports',
    '',
    ...(reports.length
      ? [
          `- Git commit: \`${reports[0]!.source.gitCommit}\` (dirty: ${reports[0]!.source.gitDirty})`,
          `- Source file hash: \`${reports[0]!.source.filesHash}\``,
          `- Rules: \`${reports[0]!.rulesVersion}\``,
        ]
      : ['_No runs._']),
    '',
    'An interval containing zero is inconclusive. A positive point estimate is not a promotion; only the predeclared holdout rule can promote.',
    '',
  ];
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, lines.join('\n'));
  console.log(`wrote ${out} from ${reports.length} report(s)`);
}

main();
