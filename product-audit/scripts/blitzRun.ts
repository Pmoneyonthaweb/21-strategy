/**
 * UNDO-MODE (21 Blitz) RUNNER on an explicit deck file – the audit's counterpart of scripts/blitzBenchmark.ts, which
 * only deals the VALIDATION stream. Same engine code (BLITZ_SIM_SEARCH + blitzEvaluator() + simulateBlitzGame), same
 * arms, same record fields; adds --decks, per-game traces with the deck id, and the run header (threads, machine,
 * commit) needed for reproduction. Engines see one card at a time: simulateBlitzGame reads the hidden order only for
 * the current card and – in the peek arms only – the next card (blitzPlanning.ts, "THE ONE READ").
 *
 *   npx tsx product-audit/scripts/blitzRun.ts --decks product-audit/decks/undo-final-1000.json --arms none,base \
 *       --threads 7 --out product-audit/results/undo-final-1000.json --replays product-audit/replays/undo-final
 */
import { Worker } from 'node:worker_threads';
import { availableParallelism, cpus, totalmem } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { workerData, parentPort, isMainThread } from 'node:worker_threads';
import { BLITZ_RULES, blitzRulesVersion } from '../../src/config/blitzRules';
import { BLITZ_ENGINE, BLITZ_SIM_SEARCH, BLITZ_TIME_MODEL, blitzEvaluator } from '../../src/config/blitzEngine';
import { getCompactRules } from '../../src/engine/compactGame';
import { createSearchV2 } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { BLITZ_RECORD_FIELDS, blitzRecord, DEFAULT_BLITZ_SIM, simulateBlitzGame, type BlitzSimConfig, type BlitzTraceStep } from '../../src/engine/blitzPlanning';

type ArmName = 'base' | 'none' | 'always' | 'selective';
const ARMS: Record<ArmName, BlitzSimConfig> = {
  base: { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: false },
  none: { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: true },
  always: { ...DEFAULT_BLITZ_SIM, peek: 'always', recovery: true },
  selective: { ...DEFAULT_BLITZ_SIM, peek: 'selective', recovery: true },
};
interface Job { arm: ArmName; decks: { id: string; ranks: number[] }[]; replays: boolean }
interface GameOut { id: string; record: number[]; cpuUs: number; trace?: BlitzTraceStep[]; error?: string }

const arg = (k: string, d?: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1] : d;
};

function runJob(job: Job): GameOut[] {
  const search = createSearchV2(loadValueModel(blitzEvaluator().model), getCompactRules(BLITZ_RULES), BLITZ_SIM_SEARCH);
  const out: GameOut[] = [];
  for (const d of job.decks) {
    const deck = Uint8Array.from(d.ranks);
    const trace: BlitzTraceStep[] | undefined = job.replays ? [] : undefined;
    const c0 = process.cpuUsage();
    try {
      const r = simulateBlitzGame(deck, search, ARMS[job.arm], trace);
      const c = process.cpuUsage(c0);
      out.push({ id: d.id, record: blitzRecord(r), cpuUs: c.user + c.system, trace });
    } catch (e) {
      const c = process.cpuUsage(c0);
      const failed = BLITZ_RECORD_FIELDS.map((f) => (f === 'failed' ? 1 : 0));
      out.push({ id: d.id, record: failed, cpuUs: c.user + c.system, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

if (!isMainThread) {
  parentPort!.postMessage(runJob(workerData as Job));
} else {
  const decksPath = arg('decks')!;
  const file = JSON.parse(readFileSync(decksPath, 'utf8')) as { name: string; setHash: string; decks: { id: string; ranks: number[] }[] };
  const arms = (arg('arms', 'none') ?? 'none').split(',') as ArmName[];
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const replayDir = arg('replays');
  const outPath = arg('out')!;
  const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
  const BOOT = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); })`;
  const commit = (() => {
    try {
      return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() + (execSync('git status --porcelain --untracked-files=no', { encoding: 'utf8' }).trim() ? '+dirty' : '');
    } catch {
      return 'unknown';
    }
  })();
  const results: { arm: ArmName; seconds: number; games: GameOut[] }[] = [];
  for (const arm of arms) {
    const t0 = performance.now();
    const per = Math.ceil(file.decks.length / threads);
    const parts = await Promise.all(
      Array.from({ length: threads }, (_, t) => file.decks.slice(t * per, (t + 1) * per))
        .filter((ds) => ds.length > 0)
        .map(
          (ds) =>
            new Promise<GameOut[]>((resolve, reject) => {
              const w = new Worker(BOOT, { eval: true, workerData: { arm, decks: ds, replays: !!replayDir } satisfies Job });
              w.once('message', (r: GameOut[]) => resolve(r));
              w.once('error', reject);
            }),
        ),
    );
    const games = parts.flat();
    const seconds = (performance.now() - t0) / 1000;
    results.push({ arm, seconds, games });
    if (replayDir) {
      mkdirSync(replayDir, { recursive: true });
      writeFileSync(
        join(replayDir, `blitz-optimal-8-v1__${arm}.jsonl`),
        games.map((g) => JSON.stringify({ deck: g.id, record: g.record, error: g.error ?? null, steps: g.trace ?? null })).join('\n') + '\n',
      );
    }
    console.log(`${arm}: ${games.length} games in ${seconds.toFixed(1)} s, failed ${games.filter((g) => g.error).length}`);
  }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(
    outPath,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      commit,
      mode: 'undo',
      engineId: BLITZ_ENGINE.id,
      evaluator: blitzEvaluator().note ?? null,
      rulesVersion: blitzRulesVersion(),
      timeModel: BLITZ_TIME_MODEL,
      search: BLITZ_SIM_SEARCH,
      deckFile: { path: decksPath, name: file.name, setHash: file.setHash },
      threads,
      layout: 'contiguous blocks of ceil(n/threads) decks, one searcher per worker (endgame memo carries across a block)',
      machine: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), node: process.version, platform: process.platform },
      recordFields: BLITZ_RECORD_FIELDS,
      arms: results.map((r) => ({ arm: r.arm, seconds: r.seconds, decks: r.games.map((g) => g.id), records: r.games.map((g) => g.record), cpuUs: r.games.map((g) => g.cpuUs), errors: r.games.filter((g) => g.error).map((g) => ({ deck: g.id, error: g.error })) })),
    }),
  );
  console.log(`saved ${outPath}`);
}
