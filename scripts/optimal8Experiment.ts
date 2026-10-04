/**
 * Resumable, paired optimal-8 ablation. Each arm sees the same deck indices.
 *
 * node --import tsx scripts/optimal8Experiment.ts --start 610000 --games 1000 \
 *   --batch 25 --threads 4 --out sim-results/optimal8-next
 *
 * Runs one complete batch before writing it. Re-running the same command skips
 * completed batches; source, rules, settings, deck range, and thread count must
 * match the manifest. Nothing here changes the live recommender.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RECORD_FIELDS, RECORD_SIZE, type SimAccumulator } from '../src/engine/simulator';
import { deckSetByName } from '../src/training/seeds';
import { rulesVersion } from '../src/config/gameRules';
import { arg, runParallel } from './simulate';
import { engineSpec, REAL_RULES } from './engines';

const arms = ['optimal', 'optimal@tbonus=0', 'optimal@nodes=32000'] as const;
const set = deckSetByName(arg('set', 'validation')!);
const start = Number(arg('start', '610000'));
const games = Number(arg('games', '1000'));
const batch = Number(arg('batch', '25'));
const threads = Number(arg('threads', String(Math.min(4, availableParallelism()))));
const out = resolve(arg('out', 'sim-results/optimal8-next')!);
if (![start, games, batch, threads].every(Number.isSafeInteger) || start < 0 || games < 1 || batch < 1 || threads < 1)
  throw new Error('start, games, batch and threads must be positive integers (start may be zero)');

function sourceFingerprint(): { sha256: string; files: number } {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const queue = ['scripts/optimal8Experiment.ts', 'scripts/simulate.ts', 'scripts/engines.ts', 'package.json'];
  const seen = new Set<string>();
  const hash = createHash('sha256');
  while (queue.length) {
    const relative = queue.pop()!;
    if (seen.has(relative)) continue;
    const path = resolve(root, relative);
    if (!path.startsWith(root + '/') || !existsSync(path)) throw new Error(`missing source dependency: ${relative}`);
    seen.add(relative);
    const content = readFileSync(path, 'utf8');
    hash.update(relative).update('\0').update(content).update('\0');
    if (!/\.[cm]?[jt]sx?$/.test(relative)) continue;
    for (const match of content.matchAll(/(?:from\s*|import\s*\(|require\s*\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const base = resolve(dirname(path), match[1]!);
      const target = extname(base) ? base : ['.ts', '.tsx', '.js', '.json'].map((ext) => base + ext).find(existsSync);
      if (!target || !target.startsWith(root + '/')) throw new Error(`unresolved import ${match[1]} in ${relative}`);
      queue.push(target.slice(root.length + 1));
    }
  }
  return { sha256: hash.digest('hex'), files: seen.size };
}

const specs = arms.map((name) => ({ name, spec: engineSpec(name) }));
const source = sourceFingerprint();
const settings = {
  schema: 1, source, set: set.name, seed: set.seed, start, games, batch, threads,
  rulesVersion: rulesVersion(REAL_RULES), recordFields: RECORD_FIELDS,
  arms: specs.map(({ name, spec }) => ({ name, policy: spec.policy, model: spec.model ? [spec.model.name, spec.model.version] : null, search: spec.search })),
};
const signature = createHash('sha256').update(JSON.stringify(settings)).digest('hex');
mkdirSync(out, { recursive: true });
const manifestPath = join(out, 'manifest.json');
if (existsSync(manifestPath)) {
  const old = JSON.parse(readFileSync(manifestPath, 'utf8')) as { signature?: string };
  if (old.signature !== signature) throw new Error(`resume refused: ${manifestPath} has different source, engine settings, deck range, rules, batch size or threads`);
} else {
  if (readdirSync(out).length) throw new Error(`new output directory is not empty: ${out}`);
  writeFileSync(manifestPath, JSON.stringify({ signature, settings }, null, 2) + '\n');
}

type Chunk = { signature: string; first: number; count: number; arms: { name: string; seconds: number; records: number[] }[] };
const chunks: Chunk[] = [];
for (let offset = 0; offset < games; offset += batch) {
  const first = start + offset;
  const count = Math.min(batch, games - offset);
  const file = join(out, `batch-${String(offset).padStart(6, '0')}.json`);
  let chunk: Chunk;
  if (existsSync(file)) {
    chunk = JSON.parse(readFileSync(file, 'utf8')) as Chunk;
    if (chunk.signature !== signature || chunk.first !== first || chunk.count !== count ||
      chunk.arms.length !== arms.length || chunk.arms.some((a, i) => a.name !== arms[i] || a.records.length !== count * RECORD_SIZE))
      throw new Error(`resume refused: incompatible or incomplete batch ${file}`);
    console.log(`resume: ${first}–${first + count - 1}`);
  } else {
    const results: Chunk['arms'] = [];
    for (const { name, spec } of specs) {
      const t0 = performance.now();
      const acc: SimAccumulator = await runParallel({ ...spec, games: count, seed: set.seed, startIndex: first, rules: REAL_RULES, keepRecords: true }, threads);
      if (!acc.records || acc.games !== count) throw new Error(`${name}: incomplete simulation at deck ${first}`);
      results.push({ name, seconds: (performance.now() - t0) / 1000, records: Array.from(acc.records.subarray(0, count * RECORD_SIZE)) });
    }
    chunk = { signature, first, count, arms: results };
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(chunk));
    renameSync(tmp, file);
    console.log(`saved ${first}–${first + count - 1}: ${results.map((a) => `${a.name} ${(a.records.filter((_, i) => i % RECORD_SIZE === 0).reduce((x, y) => x + y, 0) / count).toFixed(0)}`).join(' · ')}`);
  }
  chunks.push(chunk);
}

const field = (name: string) => RECORD_FIELDS.indexOf(name as typeof RECORD_FIELDS[number]);
const scoreAt = field('score'), perfectAt = field('perfect'), avoidAt = field('avoidableBusts');
const values = arms.map((name, armIndex) => {
  const rows = chunks.flatMap((c) => c.arms[armIndex]!.records);
  const scores = Array.from({ length: games }, (_, i) => rows[i * RECORD_SIZE + scoreAt]!);
  const avg = (col: number) => Array.from({ length: games }, (_, i) => rows[i * RECORD_SIZE + col]!).reduce((a, b) => a + b, 0) / games;
  return { name, scores, mean: avg(scoreAt), perfectRate: avg(perfectAt), avoidableBustsPerGame: avg(avoidAt), ge9000: scores.filter((s) => s >= 9000).length / games, under6000: scores.filter((s) => s < 6000).length, seconds: chunks.reduce((sum, c) => sum + c.arms[armIndex]!.seconds, 0) };
});
const paired = values.slice(1).map((candidate) => {
  const deltas = candidate.scores.map((s, i) => s - values[0]!.scores[i]!);
  const meanDiff = deltas.reduce((a, b) => a + b, 0) / games;
  const variance = games > 1 ? deltas.reduce((a, d) => a + (d - meanDiff) ** 2, 0) / (games - 1) : 0;
  const se = Math.sqrt(variance / games);
  return { name: candidate.name, meanDiff, ci95: [meanDiff - 1.96 * se, meanDiff + 1.96 * se], wins: deltas.filter((d) => d > 0).length, ties: deltas.filter((d) => d === 0).length, losses: deltas.filter((d) => d < 0).length,
    ge9000DiffPp: 100 * (candidate.ge9000 - values[0]!.ge9000), perfectDiffPp: 100 * (candidate.perfectRate - values[0]!.perfectRate) };
});
const report = { signature, settings, generatedAt: new Date().toISOString(), values, paired };
const tmp = join(out, 'report.json.tmp');
writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n');
renameSync(tmp, join(out, 'report.json'));
console.log(JSON.stringify({ games, values: values.map(({ scores: _scores, ...rest }) => rest), paired }, null, 2));
