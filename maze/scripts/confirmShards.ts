/**
 * RESUMABLE SHARDED paired run (the 5,000-deck confirmation, docs/REPORT.md Part 3, or any long paired run).
 * Runs scripts/pairedBenchmark.ts on consecutive deck shards, one result file per shard; a shard whose file exists is
 * skipped (the benchmark writes its file only at the end, so a killed shard is simply re-run). When every shard is
 * done it MERGES them into one result file that maze/scripts/compare.ts reads unchanged.
 *
 *   npx tsx maze/scripts/confirmShards.ts --engines "optimal,optimal@m=maze-lin-v1c" --decks maze/decks/final2-5000.json \
 *        --games 5000 --shard 250 --threads 3 --out maze/results/final2
 *   (stop: kill the process; resume: run the same command again)
 *
 * Both engines of a shard run in ONE invocation with the same partition, so every deck stays paired whatever the thread
 * count; shards may therefore come from different machines / thread counts (recorded per shard in the merged file).
 * The merge refuses shards that differ in engines, deck set or record layout, or leave a gap.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const engines = arg('engines')!;
const decksFile = arg('decks')!;
const games = Number(arg('games', '5000'));
const shard = Number(arg('shard', '250'));
const threads = Number(arg('threads', '3'));
const out = arg('out')!;
mkdirSync(`${out}/shards`, { recursive: true });
mkdirSync(`${out}/replays`, { recursive: true });

const files: string[] = [];
for (let start = 0; start < games; start += shard) {
  const n = Math.min(shard, games - start);
  const f = `${out}/shards/shard-${String(start).padStart(5, '0')}.json`;
  files.push(f);
  if (existsSync(f)) {
    console.log(`${new Date().toISOString()} shard ${start} done – skipped`);
    continue;
  }
  console.log(`${new Date().toISOString()} shard ${start} (${n} decks) START`);
  // node --import tsx (not npx): works the same on Windows, where spawning npx.cmd would need a shell
  const r = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/pairedBenchmark.ts', '--engines', engines, '--decks', decksFile, '--start', String(start), '--games', String(n), '--threads', String(threads), '--out', f, '--replays', `${out}/replays/shard-${String(start).padStart(5, '0')}`],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  if (r.status !== 0 || !existsSync(f)) throw new Error(`shard ${start} failed (exit ${r.status})`);
  console.log(`${new Date().toISOString()} shard ${start} END`);
}

const parts = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
const first = parts[0];
let next = 0;
for (const p of parts) {
  if (p.startIndex !== next) throw new Error(`shard gap at ${next}`);
  if (p.deckFile?.setHash !== first.deckFile?.setHash) throw new Error('shards from different deck sets');
  if (JSON.stringify(p.recordFields) !== JSON.stringify(first.recordFields)) throw new Error('record layouts differ');
  if (JSON.stringify(p.engines.map((e: { name: string }) => e.name)) !== JSON.stringify(first.engines.map((e: { name: string }) => e.name))) throw new Error('engines differ');
  next += p.games;
}
const merged = {
  ...first,
  generatedAt: new Date().toISOString(),
  games: next,
  startIndex: 0,
  threads: [...new Set(parts.map((p) => p.threads))].join('/'),
  shards: parts.map((p) => ({ startIndex: p.startIndex, games: p.games, threads: p.threads, machine: p.machine, commit: p.commit, generatedAt: p.generatedAt })),
  engines: first.engines.map((e: { name: string }, i: number) => ({
    ...e,
    stats: undefined,
    seconds: parts.reduce((a, p) => a + p.engines[i].seconds, 0),
    records: parts.flatMap((p) => p.engines[i].records),
  })),
  paired: undefined,
};
writeFileSync(`${out}/merged.json`, JSON.stringify(merged) + '\n');
console.log(`merged ${parts.length} shards · ${next} decks → ${out}/merged.json`);
