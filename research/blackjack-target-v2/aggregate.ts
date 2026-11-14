import { readFileSync } from 'node:fs';
import type { GameRecord, Scenario } from './sim';

type Row = { index: number; results: Record<string, GameRecord> };
interface Checkpoint {
  config: { names: string[]; scenario: Scenario; seedBase: number; target: number; model: string; rules: string; implementation: string };
  rows: Row[];
}
const paths = process.argv.slice(2);
if (!paths.length) throw new Error('Pass benchmark checkpoints or chunk files');
const seen = new Set<number>();
const counts = new Map<string, { hits: number; ever: number; bankrupt: number; score: number; bankroll: number; drawdown: number; min: number }>();
const paired = new Map<string, [number, number]>();
let config: Checkpoint['config'] | undefined;
for (const path of paths) {
  const data = JSON.parse(readFileSync(path, 'utf8')) as Checkpoint;
  config ??= data.config;
  const keys = ['names', 'scenario', 'seedBase', 'target', 'model', 'rules', 'implementation'] as const;
  if (keys.some(k => JSON.stringify(config![k]) !== JSON.stringify(data.config[k]))) throw new Error(`Config mismatch in ${path}`);
  for (const row of data.rows) {
    if (seen.has(row.index)) throw new Error(`Seed index repeated: ${row.index}`);
    seen.add(row.index);
    const results = config.names.map(n => row.results[n]!);
    for (const [i, r] of results.entries()) {
      if (r.index !== row.index) throw new Error('Seed index mismatch');
      const name = config.names[i]!;
      if (!counts.has(name)) counts.set(name, { hits: 0, ever: 0, bankrupt: 0, score: 0, bankroll: 0, drawdown: 0, min: Infinity });
      const c = counts.get(name)!;
      const hit = Number(r.score >= config.target);
      c.hits += hit;
      c.ever += Number(r.peak >= config.target);
      c.bankrupt += Number(r.bankrupt);
      c.score += r.score;
      c.bankroll += r.bankroll;
      c.drawdown += r.drawdown;
      c.min = Math.min(c.min, r.score);
      for (let j = 0; j < i; j++) {
        const key = `${name} vs ${config.names[j]!}`;
        if (!paired.has(key)) paired.set(key, [0, 0]);
        const signs = paired.get(key)!;
        const d = hit - Number(results[j]!.score >= config.target);
        if (d !== 0) signs[d === 1 ? 0 : 1]++;
      }
    }
  }
}
const n = seen.size;
if (!n) throw new Error('No scored shoes');
const indices = [...seen].sort((a, b) => a - b);
const ranges: [number, number][] = [];
for (const index of indices) {
  if (!ranges.length || index !== ranges.at(-1)![1] + 1) ranges.push([index, index]);
  else ranges.at(-1)![1] = index;
}
const summaries = Object.fromEntries([...counts].map(([name, c]) => [name, { hits: c.hits, rate: c.hits / n, hitEver: c.ever, bankrupt: c.bankrupt, meanScore: c.score / n, meanBankroll: c.bankroll / n, meanDrawdown: c.drawdown / n, worst: c.min }]));
const differences = Object.fromEntries([...paired].map(([name, [candidateOnly, baselineOnly]]) => {
  const mean = (candidateOnly - baselineOnly) / n;
  const se = Math.sqrt(Math.max(0, (candidateOnly + baselineOnly) / n - mean ** 2) / Math.max(1, n - 1));
  return [name, { mean, ci95: [mean - 1.96 * se, mean + 1.96 * se], candidateOnly, baselineOnly }];
}));
console.log(JSON.stringify({ config, games: n, seedRanges: ranges, summaries, paired: differences }, null, 2));
