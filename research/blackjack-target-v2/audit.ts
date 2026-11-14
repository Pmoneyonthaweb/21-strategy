import { readFileSync } from 'node:fs';
import type { GameRecord } from './sim';

interface Checkpoint {
  config: { names: string[] };
  rows: { index: number; results: Record<string, GameRecord> }[];
}
const path = process.argv[2];
if (!path) throw new Error('Pass a benchmark checkpoint created with --audit N');
const checkpoint = JSON.parse(readFileSync(path, 'utf8')) as Checkpoint;
const findings: Record<string, unknown> = {};
for (const name of checkpoint.config.names) {
  const audited = checkpoint.rows.flatMap(row => (row.results[name]!.audit ?? []).map(entry => ({ ...entry, index: row.index })));
  const disagreements = audited.flatMap(({ alternatives, ...entry }) => {
    const rows = (alternatives ?? []).filter((a): a is { choice?: number | string; stake?: number; expectedChips: number; pTarget?: number } => typeof a === 'object' && a !== null && 'expectedChips' in a && typeof a.expectedChips === 'number');
    if (rows.length < 2) return [];
    const choice = (r: typeof rows[number]) => r.choice ?? r.stake;
    const chosen = rows.find(r => choice(r) === entry.choice);
    if (!chosen) return [];
    const evBest = rows.reduce((best, r) => r.expectedChips > best.expectedChips ? r : best);
    const targetBest = rows.reduce((best, r) => (r.pTarget ?? -1) > (best.pTarget ?? -1) ? r : best);
    const regret = chosen.pTarget === undefined || targetBest.pTarget === undefined ? null : targetBest.pTarget - chosen.pTarget;
    return [{ ...entry, chosen, evBest, targetBest, targetRegret: regret, evSacrificed: evBest.expectedChips - chosen.expectedChips }];
  });
  findings[name] = {
    positions: audited.length,
    slowest: [...audited].sort((a, b) => b.ms - a.ms).slice(0, 3),
    largestRealizedLosses: [...audited].sort((a, b) => (a.roundNet ?? 0) - (b.roundNet ?? 0)).slice(0, 3),
    largestEvTradeoffs: [...disagreements].filter(x => x.evSacrificed > 0.01).sort((a, b) => b.evSacrificed - a.evSacrificed).slice(0, 5),
    largestModeledTargetRegrets: [...disagreements].filter(x => (x.targetRegret ?? 0) > 1e-9).sort((a, b) => b.targetRegret! - a.targetRegret!).slice(0, 5),
  };
}
console.log(JSON.stringify(findings, null, 2));
