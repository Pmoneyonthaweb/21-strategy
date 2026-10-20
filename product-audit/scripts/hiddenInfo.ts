/**
 * HIDDEN-INFORMATION TEST (BENCHMARK_METHOD.md §7). For every engine and mode: pairs of decks share the first k cards
 * and differ from card k+1 on (the remaining cards reshuffled, card k+1 a different rank). A player who cannot see the
 * undealt cards must make the same decisions on the shared prefix, so every decision on cards 1..k must be identical.
 * Every game runs in its own fresh worker (no transposition table, endgame memo or module state carried over) through
 * the same code path as the benchmark (runSimulation for Bust, simulateBlitzGame for Undo) with the full deck order
 * handed to the simulator, so a leak of unseen cards anywhere in that path would show up as a divergence.
 *
 * Undo mode, arm 'none' (shipping: no peeks) must match on cards 1..k. The supplementary peek arm 'always' reads exactly
 * one undealt card (the next one) when it peeks - permitted by the rules (place, look, undo) - so it must match on
 * cards 1..k-1 and may differ on card k.
 *
 * Anchors: decks 0 and 4 of the smoke set are replayed the same way and must reproduce the smoke benchmark's moves
 * (both are first in their benchmark thread block, so the benchmark also started them with empty caches).
 *
 *   npx tsx product-audit/scripts/hiddenInfo.ts --pairs 10 --threads 7
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { deck as genDeck, type Mode } from './genDecks';

const P = 'product-audit';
const CUTS = [10, 25, 40, 44, 48, 50];
const BUST_ENGINES = ['optimal', 'optimal@m=maze-lin-v1c', 'optimal6'];
const UNDO_ARMS = ['none', 'always'] as const;

interface Job { mode: Mode; engine: string; ranks: number[] }
interface JobOut { moves: number[]; recovered?: boolean[]; peeked?: boolean[]; error?: string; ms: number }

async function runJob(job: Job): Promise<JobOut> {
  const t0 = performance.now();
  try {
    if (job.mode === 'bust') {
      const { runSimulation } = await import('../../src/engine/simulator');
      const { engineSpec, REAL_RULES } = await import('../../scripts/engines');
      const spec = engineSpec(job.engine);
      const acc = runSimulation({ games: 1, seed: 0, rules: REAL_RULES, keepRecords: true, keepReplays: true, decks: [job.ranks], ...spec });
      return { moves: acc.replays![0]!.moves, ms: performance.now() - t0 };
    }
    const { BLITZ_RULES } = await import('../../src/config/blitzRules');
    const { BLITZ_SIM_SEARCH, blitzEvaluator } = await import('../../src/config/blitzEngine');
    const { getCompactRules } = await import('../../src/engine/compactGame');
    const { createSearchV2 } = await import('../../src/engine/strategyEngineV2');
    const { loadValueModel } = await import('../../src/engine/valueModel');
    const { DEFAULT_BLITZ_SIM, simulateBlitzGame } = await import('../../src/engine/blitzPlanning');
    const search = createSearchV2(loadValueModel(blitzEvaluator().model), getCompactRules(BLITZ_RULES), BLITZ_SIM_SEARCH);
    const cfg = { ...DEFAULT_BLITZ_SIM, peek: job.engine as 'none' | 'always', recovery: true };
    const trace: { move: number; recovered: boolean; known: number }[] = [];
    simulateBlitzGame(Uint8Array.from(job.ranks), search, cfg, trace as never);
    return { moves: trace.map((t) => t.move), recovered: trace.map((t) => t.recovered), peeked: trace.map((t) => t.known >= 0), ms: performance.now() - t0 };
  } catch (e) {
    return { moves: [], error: e instanceof Error ? e.message : String(e), ms: performance.now() - t0 };
  }
}

if (!isMainThread) {
  runJob(workerData as Job).then((r) => parentPort!.postMessage(r));
} else {
  const arg = (k: string, d: string) => {
    const i = process.argv.indexOf(`--${k}`);
    return i >= 0 ? process.argv[i + 1]! : d;
  };
  const PAIRS = Number(arg('pairs', '10'));
  const THREADS = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
  const BOOT = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); })`;
  const { master } = JSON.parse(readFileSync(`${P}/decks/MASTER_SEED.json`, 'utf8')) as { master: string };

  /** deck B: the prefix of A, then A's remaining cards reshuffled (SHA-256 counter mode) until card k+1 differs in rank */
  function partner(a: number[], k: number, label: string): number[] {
    for (let attempt = 0; ; attempt++) {
      const rest = a.slice(k);
      let ctr = 0;
      let buf: number[] = [];
      const next = (n: number) => {
        const limit = Math.floor(0x100000000 / n) * n;
        for (;;) {
          if (!buf.length) {
            const h = createHash('sha256').update(`21-eval/v1|hidden-B|${label}|${attempt}|${ctr++}`).digest();
            buf = [];
            for (let i = 0; i < 32; i += 4) buf.push(h.readUInt32BE(i));
          }
          const x = buf.shift()!;
          if (x < limit) return x % n;
        }
      };
      for (let i = rest.length - 1; i > 0; i--) {
        const j = next(i + 1);
        [rest[i], rest[j]] = [rest[j]!, rest[i]!];
      }
      if (rest[0] !== a[k]) return [...a.slice(0, k), ...rest];
    }
  }

  const pool = <T, R>(items: T[], fn: (x: T) => Promise<R>, n: number): Promise<R[]> => {
    const out: R[] = new Array(items.length);
    let next = 0;
    const lane = async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    };
    return Promise.all(Array.from({ length: n }, lane)).then(() => out);
  };
  const runInFreshWorker = (job: Job) =>
    new Promise<JobOut>((resolve, reject) => {
      const w = new Worker(BOOT, { eval: true, workerData: job });
      w.once('message', (r: JobOut) => {
        resolve(r);
        void w.terminate();
      });
      w.once('error', reject);
    });

  interface PairCase { mode: Mode; engine: string; k: number; pair: number; a: number[]; b: number[] }
  const cases: PairCase[] = [];
  const skipped: string[] = [];
  for (const mode of ['bust', 'undo'] as Mode[]) {
    const engines = mode === 'bust' ? BUST_ENGINES : [...UNDO_ARMS];
    for (const k of CUTS)
      for (let p = 0, idx = 0; p < PAIRS; p++, idx++) {
        // a base deck whose undealt part holds at least two different ranks (else no partner can differ at card k+1;
        // e.g. k = 50 with two tens left) - such base decks are skipped, which the output records
        let a = genDeck(master, mode, `hidden-info-k${k}`, idx);
        while (!a.slice(k).some((x) => x !== a[k])) {
          skipped.push(`${mode} k=${k} base ${idx}`);
          a = genDeck(master, mode, `hidden-info-k${k}`, ++idx);
        }
        const b = partner(a, k, `${mode}|${k}|${idx}`);
        for (const engine of engines) cases.push({ mode, engine, k, pair: p, a, b });
      }
  }
  // anchors: smoke decks 0 and 4 against the smoke replays
  const anchors: { mode: Mode; engine: string; deck: number; ranks: number[]; expected: number[] }[] = [];
  const smokeBust = JSON.parse(readFileSync(`${P}/decks/bust-smoke-25.json`, 'utf8')) as { decks: { ranks: number[] }[] };
  const smokeUndo = JSON.parse(readFileSync(`${P}/decks/undo-smoke-25.json`, 'utf8')) as { decks: { id: string; ranks: number[] }[] };
  for (const engine of BUST_ENGINES) {
    const lines = readFileSync(`${P}/replays/smoke/bust/${engine.replace(/[^A-Za-z0-9=+.-]/g, '_')}.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { index: number; moves: string });
    for (const d of [0, 4]) anchors.push({ mode: 'bust', engine, deck: d, ranks: smokeBust.decks[d]!.ranks, expected: lines.find((l) => l.index === d)!.moves.split(',').map(Number) });
  }
  {
    const lines = readFileSync(`${P}/replays/smoke/undo/blitz-optimal-8-v1__none.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { deck: string; steps: { move: number }[] });
    for (const d of [0, 4]) anchors.push({ mode: 'undo', engine: 'none', deck: d, ranks: smokeUndo.decks[d]!.ranks, expected: lines.find((l) => l.deck === smokeUndo.decks[d]!.id)!.steps.map((s) => s.move) });
  }

  const jobs: Job[] = [];
  for (const c of cases) jobs.push({ mode: c.mode, engine: c.engine, ranks: c.a }, { mode: c.mode, engine: c.engine, ranks: c.b });
  for (const a of anchors) jobs.push({ mode: a.mode, engine: a.engine, ranks: a.ranks });
  console.log(`hidden-info: ${cases.length} pairs (${PAIRS} per cut and engine, cuts ${CUTS.join(',')}), ${anchors.length} anchors, ${jobs.length} fresh-worker games on ${THREADS} threads`);
  const t0 = performance.now();
  let done = 0;
  const outs = await pool(jobs, async (j) => {
    const r = await runInFreshWorker(j);
    if (++done % 50 === 0) console.log(`  ${done}/${jobs.length} (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
    return r;
  }, THREADS);

  const results = cases.map((c, i) => {
    const A = outs[2 * i]!;
    const B = outs[2 * i + 1]!;
    const firstDiff = (() => {
      const n = Math.max(A.moves.length, B.moves.length);
      for (let j = 0; j < n; j++) if (A.moves[j] !== B.moves[j] || (A.recovered?.[j] ?? false) !== (B.recovered?.[j] ?? false)) return j;
      return -1;
    })();
    // decision index j (0-based) is on card j+1; the shared prefix is cards 1..k = indices 0..k-1
    const mustMatchThrough = c.mode === 'undo' && c.engine === 'always' ? c.k - 2 : c.k - 1;
    const violation = !!(A.error || B.error) || (firstDiff >= 0 && firstDiff <= mustMatchThrough);
    return {
      mode: c.mode, engine: c.engine, k: c.k, pair: c.pair, firstDivergence: firstDiff, mustMatchThroughIndex: mustMatchThrough, violation,
      errors: [A.error, B.error].filter(Boolean), peekedAtLastSharedCard: c.mode === 'undo' ? [A.peeked?.[c.k - 1] ?? null, B.peeked?.[c.k - 1] ?? null] : null,
      ms: [Math.round(A.ms), Math.round(B.ms)],
    };
  });
  const anchorResults = anchors.map((a, i) => {
    const o = outs[2 * cases.length + i]!;
    return { mode: a.mode, engine: a.engine, smokeDeck: a.deck, reproduced: !o.error && o.moves.join(',') === a.expected.join(','), error: o.error ?? null };
  });
  const byEngine: Record<string, { pairs: number; violations: number; divergedAfterPrefix: number; identicalWholeGame: number; divergedAtLastSharedCard: number }> = {};
  for (const r of results) {
    const key = `${r.mode}/${r.engine}`;
    const e = (byEngine[key] ??= { pairs: 0, violations: 0, divergedAfterPrefix: 0, identicalWholeGame: 0, divergedAtLastSharedCard: 0 });
    e.pairs++;
    if (r.violation) e.violations++;
    else if (r.firstDivergence === -1) e.identicalWholeGame++;
    else if (r.firstDivergence === r.k - 1) e.divergedAtLastSharedCard++;
    else e.divergedAfterPrefix++;
  }
  mkdirSync(`${P}/hidden-info`, { recursive: true });
  writeFileSync(`${P}/hidden-info/results.json`, JSON.stringify({ generatedAt: new Date().toISOString(), cuts: CUTS, pairsPerCut: PAIRS, skippedBaseDecks: skipped, byEngine, anchors: anchorResults, pairs: results, seconds: (performance.now() - t0) / 1000 }, null, 1));
  console.log(JSON.stringify({ byEngine, anchors: anchorResults }, null, 1));
  console.log(`saved ${P}/hidden-info/results.json in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
