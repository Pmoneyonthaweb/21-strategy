import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { policies } from './policies';
import { fingerprint, train, type Model } from './model';
import { DEFAULT_SCENARIO, play, SEED_BASE, TARGET, type GameRecord, type Scenario } from './sim';

function arg(key: string, fallback: string): string {
  const index = process.argv.indexOf(`--${key}`);
  return index < 0 ? fallback : process.argv[index + 1] ?? '';
}
function num(key: string, fallback: number): number {
  const value = Number(arg(key, String(fallback)));
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid --${key}`);
  return value;
}
function save(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(data)}\n`);
  renameSync(`${path}.tmp`, path);
}
const probability = (score: number) => Number(score >= TARGET);
const latencyStats = (xs: number[]) => xs.length ? stats(xs) : null;
function stats(xs: number[]) {
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const se = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1) / n);
  const sorted = [...xs].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.floor((n - 1) * p)]!;
  const mid = n % 2 ? q(0.5) : (q(0.5) + sorted[n / 2]!) / 2;
  return { n, mean, median: mid, p10: q(0.1), p95: q(0.95), min: sorted[0], max: sorted.at(-1), ci95: [mean - 1.96 * se, mean + 1.96 * se] };
}
function wilson(hits: number, n: number) {
  const p = hits / n;
  const z2 = 1.96 ** 2;
  const center = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = 1.96 * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n) / (1 + z2 / n);
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

type Row = { index: number; results: Record<string, GameRecord> };
function summarize(rows: Row[], names: string[]) {
  const summaries = Object.fromEntries(names.map(name => {
    const runs = rows.map(r => r.results[name]!);
    const hits = runs.filter(r => r.score >= TARGET).length;
    const hitEver = runs.filter(r => r.peak >= TARGET).length;
    return [name, { hits, hitEver, rate: hits / runs.length, ci95: wilson(hits, runs.length), score: stats(runs.map(r => r.score)), bankroll: stats(runs.map(r => r.bankroll)), drawdown: stats(runs.map(r => r.drawdown)), penalty: stats(runs.map(r => r.penalty)), bankrupt: runs.filter(r => r.bankrupt).length, meanHands: stats(runs.map(r => r.hands)).mean, latency: { bet: latencyStats(runs.flatMap(r => r.latency.bets)), action: latencyStats(runs.flatMap(r => r.latency.actions)), combined: latencyStats(runs.flatMap(r => [...r.latency.bets, ...r.latency.actions])) } }];
  }));
  const paired = Object.fromEntries(names.filter(n => n !== names[0]).map(name => {
    const hit = rows.map(r => probability(r.results[name]!.score) - probability(r.results[names[0]!]!.score));
    const score = rows.map(r => r.results[name]!.score - r.results[names[0]!]!.score);
    return [name, { vs: names[0], hit: stats(hit), candidateOnly: hit.filter(x => x > 0).length, baselineOnly: hit.filter(x => x < 0).length, score: stats(score) }];
  }));
  return { summaries, paired };
}

const sc: Scenario = {
  ...DEFAULT_SCENARIO,
  cut: num('cut', DEFAULT_SCENARIO.cut),
  clock: num('clock', 0),
  cardSeconds: num('card-seconds', DEFAULT_SCENARIO.cardSeconds),
  decisionSeconds: num('decision-seconds', DEFAULT_SCENARIO.decisionSeconds),
  rules: { ...DEFAULT_SCENARIO.rules, dealerPeek: process.argv.includes('--no-peek') ? 'none' : 'peek', naturalPayout: num('natural', DEFAULT_SCENARIO.rules.naturalPayout), penaltyPerCard: num('penalty', DEFAULT_SCENARIO.rules.penaltyPerCard) },
};
const start = num('start', 8_420_000);
const games = num('games', 1_000);
const trainStart = num('train-start', 8_400_000);
const trainGames = num('train-games', 10_000);
const auditCount = num('audit', 0);
const stride = num('checkpoint', 100);
const names = arg('policies', 'lock,dp,hybrid,targetActions').split(',');
const file = arg('out', '');
const modelPath = arg('model', '');
if (![start, games, trainStart, trainGames, auditCount, stride, sc.cut].every(Number.isSafeInteger) || !games || !trainGames || !stride || (start < trainStart + trainGames && trainStart < start + games)) throw new Error('Seed ranges must be non-overlapping positive integer ranges');
const model: Model = modelPath && existsSync(modelPath) ? JSON.parse(readFileSync(modelPath, 'utf8')) as Model : train(sc, trainStart, trainGames);
if (model.start !== trainStart || model.games !== trainGames) throw new Error('Model seed range differs from requested range');
if (modelPath && !existsSync(modelPath)) save(modelPath, model);
const engines = policies(sc, model);
if (new Set(names).size !== names.length || names.some(n => !(n in engines))) throw new Error('Invalid policy list');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const code = ['bench.ts', 'endgame.ts', 'model.ts', 'policies.ts', 'sim.ts', 'rollout.ts', 'shoeRollout.ts'].concat(['../../src/blackjack/engine.ts', '../../src/blackjack/match.ts', '../../src/blackjack/recommend.ts', '../../src/blackjack/cards.ts', '../../src/blackjack/count.ts', '../../src/blackjack/hand.ts', '../../src/blackjack/rules.ts', '../../src/engine/cards.ts']).map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
const config = { start, games, names, auditCount, scenario: sc, seedBase: SEED_BASE, target: TARGET, model: sha(JSON.stringify(model)), rules: sha(fingerprint(sc)), implementation: sha(code) };
const checkpoints = file ? `${file}.checkpoint.json` : '';
const chunked = process.argv.includes('--chunked');
if (chunked && !file) throw new Error('--chunked requires --out');
let rows: Row[] = [];
if (chunked && existsSync(dirname(file))) {
  const prefix = `${basename(file)}.chunk-`;
  const parts = readdirSync(dirname(file)).filter(name => name.startsWith(prefix) && /\.json$/.test(name));
  parts.sort((a, b) => Number(a.slice(prefix.length, -5)) - Number(b.slice(prefix.length, -5)));
  for (const part of parts) {
    const previous = JSON.parse(readFileSync(join(dirname(file), part), 'utf8')) as { config: typeof config; rows: Row[] };
    if (JSON.stringify(previous.config) !== JSON.stringify(config)) throw new Error('Chunk configuration mismatch');
    rows.push(...previous.rows);
  }
} else if (checkpoints && existsSync(checkpoints)) {
  const previous = JSON.parse(readFileSync(checkpoints, 'utf8')) as { config: typeof config; rows: Row[] };
  if (JSON.stringify(previous.config) !== JSON.stringify(config)) throw new Error('Checkpoint configuration mismatch');
  rows = previous.rows;
}
if (rows.length > games || rows.some((r, i) => r.index !== start + i || names.some(n => r.results[n]?.index !== r.index))) throw new Error('Invalid checkpoint records');
const t0 = performance.now();
const newRows: Row[] = [];
for (let i = start + rows.length; i < start + games; i++) {
  rows.push({ index: i, results: Object.fromEntries(names.map(n => [n, play(i, sc, engines[n]!, { audit: i < start + auditCount })])) });
  if (chunked) newRows.push(rows.at(-1)!);
  if (checkpoints && (rows.length % stride === 0 || rows.length === games)) {
    if (chunked) {
      save(`${file}.chunk-${rows.length - newRows.length}.json`, { config, rows: newRows });
      newRows.length = 0;
    } else save(checkpoints, { config, rows });
  }
}
const report = { config, training: { first: trainStart, games: trainGames }, runtime: { elapsedMsThisProcess: performance.now() - t0, maxRssKiBThisProcess: process.resourceUsage().maxRSS, node: process.version }, ...summarize(rows, names) };
if (file) save(file, report);
console.log(JSON.stringify(report, null, 2));
