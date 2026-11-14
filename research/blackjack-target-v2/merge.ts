import { readFileSync } from 'node:fs';
import { deriveSeed } from '../../src/engine/cards';
import type { GameRecord } from './sim';

type Row = { index: number; results: Record<string, GameRecord> };
type LegacyRow = { seed: number; score: number; bankroll: number; bankrupt: boolean; hands: number; beat: boolean };
interface Legacy {
  seedBase: number;
  start: number;
  games: number;
  cut: number;
  rules: unknown;
  timeModel: { secondsPerCard: number; secondsPerDecision: number; duration: number };
  records: LegacyRow[];
  latenciesRaw: { bet: number[]; decision: number[] };
}
const [paths, ...pathsToCompare] = process.argv.slice(2);
if (!paths || !pathsToCompare.length) throw new Error('Pass a legacy shard glob expanded as one comma-separated argument, followed by research checkpoints');
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const legacy = paths.split(',').map(path => read(path) as Legacy);
const seedBase = legacy[0]!.seedBase;
const base = new Map<number, LegacyRow>();
for (const doc of legacy) {
  if (doc.seedBase !== seedBase || doc.records.length !== doc.games || doc.cut !== legacy[0]!.cut || JSON.stringify(doc.rules) !== JSON.stringify(legacy[0]!.rules) || JSON.stringify(doc.timeModel) !== JSON.stringify(legacy[0]!.timeModel)) throw new Error('Legacy shard configuration mismatch');
  for (const [i, record] of doc.records.entries()) {
    const index = doc.start + i;
    if (base.has(index) || deriveSeed(seedBase, index) !== record.seed || record.beat !== (record.score >= 5000)) throw new Error('Invalid legacy seed or threshold');
    base.set(index, record);
  }
}
function stats(values: number[]) {
  const n = values.length;
  const mean = values.reduce((sum, x) => sum + x, 0) / n;
  const sd = Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / Math.max(1, n - 1));
  const margin = 1.96 * sd / Math.sqrt(n);
  const sorted = values.slice().sort((a, b) => a - b);
  return { mean, ci95: [mean - margin, mean + margin], median: (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2, p10: sorted[Math.floor((n - 1) * 0.1)], min: sorted[0], max: sorted.at(-1) };
}
const latency = legacy.flatMap(doc => [...doc.latenciesRaw.bet, ...doc.latenciesRaw.decision]);
const baseline = [...base.values()];
const comparisons = pathsToCompare.map(path => {
  const { config, rows } = read(path) as { config: { names: string[]; seedBase: number; target: number; scenario: { cut: number; rules: unknown; clock: number; cardSeconds: number; decisionSeconds: number } }; rows: Row[] };
  const { scenario } = config;
  const legacyTime = legacy[0]!.timeModel;
  if (config.seedBase !== seedBase || config.target !== 5000 || scenario.cut !== legacy[0]!.cut || JSON.stringify(scenario.rules) !== JSON.stringify(legacy[0]!.rules) || scenario.clock !== legacyTime.duration || scenario.cardSeconds !== legacyTime.secondsPerCard || scenario.decisionSeconds !== legacyTime.secondsPerDecision) throw new Error('Research settings do not match the baseline');
  const matched = rows.filter(r => base.has(r.index));
  if (!matched.length) throw new Error(`No paired seeds in ${path}`);
  const baselineHits = matched.filter(r => base.get(r.index)!.score >= 5000).length;
  const policies = Object.fromEntries(config.names.map(name => {
    const games = matched.map(r => r.results[name]!);
    const wins = games.map(r => Number(r.score >= 5000) - Number(base.get(r.index)!.score >= 5000));
    const scores = games.map(r => r.score - base.get(r.index)!.score);
    return [name, { hits: games.filter(r => r.score >= 5000).length, hitEver: games.filter(r => r.peak >= 5000).length, bankrupt: games.filter(r => r.bankrupt).length, score: stats(games.map(r => r.score)), bankroll: stats(games.map(r => r.bankroll)), drawdown: stats(games.map(r => r.drawdown)), latency: stats(games.flatMap(r => [...r.latency.bets, ...r.latency.actions])), pairedHit: stats(wins), candidateOnly: wins.filter(x => x > 0).length, baselineOnly: wins.filter(x => x < 0).length, pairedScore: stats(scores) }];
  }));
  return { checkpoint: path, games: matched.length, baselineHits, baselineScore: stats(matched.map(r => base.get(r.index)!.score)), policies };
});
console.log(JSON.stringify({ seedBase, seedIndices: [...base.keys()].sort((a, b) => a - b), baseline: { games: baseline.length, hits: baseline.filter(r => r.score >= 5000).length, bankroll: stats(baseline.map(r => r.bankroll)), score: stats(baseline.map(r => r.score)), bankrupt: baseline.filter(r => r.bankrupt).length, latency: stats(latency) }, comparisons }, null, 2));
