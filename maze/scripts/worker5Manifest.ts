/**
 * WORKER 5 — build the artifact manifest (hashes, checkpoint digests, seed ledger, commands).
 *
 *   node --import tsx maze/scripts/worker5Manifest.ts
 *
 * Hashes the frozen inputs and every result file; for the 3,000+ per-decision search checkpoints it stores one digest
 * over the sorted `file:sha256` lines instead of 3,375 separate entries, plus the file count.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const OUT = 'maze/results/worker5';
const sha = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
const fileHash = (p: string) => sha(readFileSync(p));
const list = (dir: string, ext = '.json') =>
  readdirSync(dir)
    .filter((f) => f.endsWith(ext))
    .sort();

const keyFiles = [
  'maze/scripts/WORKER-5-PLAN.md',
  'maze/scripts/WORKER-5-ADDENDUM-1.md',
  'maze/scripts/worker5Probe.ts',
  'maze/scripts/worker5Decks.ts',
  'maze/scripts/worker5Stage1.ts',
  'maze/scripts/worker5Latency.ts',
  'maze/scripts/worker5Manifest.ts',
  'maze/decks/worker5-src-600.json',
  'maze/decks/worker5-dev-500.json',
  'maze/decks/worker5-select-1000.json',
  'maze/decks/worker5-conf-5000.json',
  'maze/decks/worker5-lat-40.json',
  'src/strategies/generated/maze-lin-v1c.ts',
  'src/engine/strategyEngineV2.ts',
  'src/engine/compactGame.ts',
  'src/engine/valueModel.ts',
  'src/engine/endgameSolver.ts',
  'maze/src/labels.ts',
  'src/config/gameRules.ts',
  'package-lock.json',
  `${OUT}/stage1/decisions.json`,
  `${OUT}/stage1/summary.json`,
  `${OUT}/stage1/verify.json`,
  `${OUT}/pr13-latency-audit.json`,
  `${OUT}/REPORT.md`,
  `${OUT}/latency/idle-0.json`,
  `${OUT}/latency/concurrent-0.json`,
  `${OUT}/latency/concurrent-10.json`,
  `${OUT}/latency/concurrent-20.json`,
  `${OUT}/latency/concurrent-30.json`,
];
const searchDir = `${OUT}/stage1/search`;
const searchNames = readdirSync(searchDir).filter((f) => f.endsWith('.json')).sort();
const searchIndex = searchNames.map((f) => `${f}:${fileHash(`${searchDir}/${f}`)}`).join('\n');
const valueNames = list(`${OUT}/stage1/value`);
const recheckNames = list(`${OUT}/stage1/value-recheck`);
const valueIndex = [...valueNames.map((f) => `value/${f}:${fileHash(`${OUT}/stage1/value/${f}`)}`), ...recheckNames.map((f) => `value-recheck/${f}:${fileHash(`${OUT}/stage1/value-recheck/${f}`)}`)].join('\n');
const decisions = JSON.parse(readFileSync(`${OUT}/stage1/decisions.json`, 'utf8')) as { rulesVersion: string; counts: Record<string, number> };
const summary = JSON.parse(readFileSync(`${OUT}/stage1/summary.json`, 'utf8')) as { counts: Record<string, number>; flags: unknown[] };
const concurrentWall = Math.max(...[0, 10, 20, 30].map((i) => (JSON.parse(readFileSync(`${OUT}/latency/concurrent-${i}.json`, 'utf8')) as { summary: { wallSeconds: number } }).summary.wallSeconds));

const manifest = {
  schema: 'maze-worker5-manifest/1',
  branch: 'research/freebuff-maze-worker-5',
  base: 'd57c3bb6078efe1b3ee48f0d48e01f31934a042f',
  planCommit: 'd05dd71',
  planAddendumCommit: 'ebb6c52',
  generatedAt: new Date().toISOString(),
  rulesVersion: decisions.rulesVersion,
  node: process.version,
  keyFileSha256: Object.fromEntries(keyFiles.map((p) => [p, fileHash(p)])),
  searchCheckpoints: { count: searchNames.length, indexSha256: sha(searchIndex) },
  rawReturns: { count: valueNames.length + recheckNames.length, indexSha256: sha(valueIndex) },
  counts: summary.counts,
  flags: summary.flags.length,
  seedLedger: {
    sourceStates: 9_200_001,
    valueStreamA: 9_210_001,
    valueStreamB: 9_220_001,
    dev: 9_300_001,
    selection: 9_400_001,
    confirmation: 9_500_001,
    latency: 9_600_001,
    bootstrap: 20_261_101,
    unused: { confirmation: true, dev: true, selection: true, pr10Range: true, pr13CandidateModels: true },
  },
  commands: [
    'node --import tsx maze/scripts/worker5Decks.ts',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase select',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase search --band main',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm B',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm E160',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm E2.5M',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase value --shard {0..3} --shards 4',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase summary',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase recheck',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase summary',
    'node --import tsx maze/scripts/worker5Stage1.ts --phase verify',
    'node --import tsx maze/scripts/worker5Latency.ts --tag idle --games 20 --start 0',
    'node --import tsx maze/scripts/worker5Latency.ts --tag concurrent --games 10 --start {0,10,20,30}',
    'node --import tsx maze/scripts/worker5Manifest.ts',
  ],
  resume:
    'Re-running any phase skips existing valid checkpoints; a state / seed / K / manifest mismatch aborts instead of regenerating. The three endgame arms must run in separate processes (shared solver memo). Nothing was interrupted in this run.',
  compute: {
    selectS: 564,
    searchMainS: 60,
    endgameArmS: { B: 8, E160: 23, 'E2.5M': 114 },
    valueWallS: 39,
    recheckS: 1,
    verifyS: 4,
    latencyIdleS: 11.2,
    concurrentWallS: concurrentWall,
    summariesS: 3,
    totalMeasuredS: 802.6,
    capMin: 530,
    maxSimulationProcesses: 4,
  },
  notes: [
    'No games were played: the predeclared Stage-1 binding test failed, so Stages 2-4 were not entered.',
    'The 5,000-deck confirmation set (seed 9500001) was generated and never played.',
    'The endgame arms are measured cold on the frozen state; B warm-policy agreement is recorded per arm.',
  ],
};
writeFileSync(`${OUT}/MANIFEST.json`, JSON.stringify(manifest, null, 1) + '\n');
console.log(`manifest: ${searchNames.length} search checkpoints, ${valueNames.length + recheckNames.length} raw-return files, ${Object.keys(manifest.keyFileSha256).length} key hashes, ${summary.flags.length} flags`);
