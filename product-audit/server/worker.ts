/**
 * WORKER THREAD for the API prototype (role 'pool') and for the solo reference replays of the session-isolation
 * check (role 'replay'). Booted by api.ts / loadtest.ts through tsx's register API (see bootWorker).
 *
 * pool:   holds the searchers (one per engine, created on first use or preloaded) and computes decisions. The game
 *         state arrives with every request (structured clone); nothing about a session is stored here – but the
 *         searchers' caches are (the exact-endgame memo is per thread and shared by every session and, for Latest and
 *         Experimental, by both engines; see README "Cache dependence").
 * replay: a FRESH thread (fresh module instances → empty memos) replays one session's request script with the same
 *         decide/apply/undo functions and posts the resulting history and final state.
 */
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import type { EngineName, Mode } from './lib/engines';
import type { Decision, GameState, HistoryEvent } from './lib/game';

export interface PoolInit {
  role: 'pool';
  id: number;
  preload: EngineName[];
  blitzAudit: boolean;
}
export interface DecideMsg {
  type: 'decide';
  jobId: number;
  engine: EngineName;
  game: GameState;
  card: number;
}
export type PoolOut =
  | { type: 'ready'; id: number; loadMs: number; engines: string[]; heapUsedMB: number }
  | { type: 'start'; jobId: number; startAbs: number }
  | { type: 'result'; jobId: number; decision: Decision | null; error: string | null; startAbs: number; endAbs: number; computeMs: number; cpuMs: number; ponderMs: number; coldEngine: boolean; heapUsedMB: number };

export type ScriptStep = { t: 'card'; card: number; engine: EngineName } | { t: 'undo' };
export interface ReplayInit {
  role: 'replay';
  mode: Mode;
  script: ScriptStep[];
  blitzAudit: boolean;
}
export type ReplayEvent = HistoryEvent | { t: 'skip'; step: number; reason: string };
export interface ReplayOut {
  type: 'replay';
  events: ReplayEvent[];
  game: GameState;
  ms: number;
  error: string | null;
}

const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
const SELF = import.meta.url;
/** Start this file as a worker thread with tsx registered (the form scripts/simulate.ts uses; works on Node 22+). */
export function bootWorker(data: PoolInit | ReplayInit): Worker {
  const boot = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(SELF)}); })`;
  return new Worker(boot, { eval: true, workerData: data });
}

async function pool(init: PoolInit): Promise<void> {
  const { createEngine, instrumentPonder, PONDER } = await import('./lib/engines');
  const { decide } = await import('./lib/game');
  const { absNow, cpuMs } = await import('./lib/util');
  type Eng = ReturnType<typeof createEngine>;
  const engines = new Map<EngineName, Eng>();
  const get = (name: EngineName): { e: Eng; cold: boolean } => {
    let e = engines.get(name);
    if (e) return { e, cold: false };
    e = createEngine(name);
    instrumentPonder(e.searcher);
    engines.set(name, e);
    return { e, cold: true };
  };
  const t0 = performance.now();
  for (const n of init.preload) get(n);
  const heap = () => Math.round((process.memoryUsage().heapUsed / 2 ** 20) * 10) / 10;
  parentPort!.postMessage({ type: 'ready', id: init.id, loadMs: performance.now() - t0, engines: [...engines.keys()], heapUsedMB: heap() } satisfies PoolOut);
  parentPort!.on('message', (m: DecideMsg) => {
    if (m.type !== 'decide') return;
    const startAbs = absNow();
    parentPort!.postMessage({ type: 'start', jobId: m.jobId, startAbs } satisfies PoolOut);
    const tc0 = process.threadCpuUsage();
    const p0 = PONDER.ms;
    const t = performance.now();
    let decision: Decision | null = null;
    let error: string | null = null;
    let cold = false;
    try {
      const g = get(m.engine);
      cold = g.cold;
      decision = decide(g.e, m.game, m.card, init.blitzAudit);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const computeMs = performance.now() - t;
    parentPort!.postMessage({ type: 'result', jobId: m.jobId, decision, error, startAbs, endAbs: absNow(), computeMs, cpuMs: cpuMs(process.threadCpuUsage(tc0)), ponderMs: PONDER.ms - p0, coldEngine: cold, heapUsedMB: heap() } satisfies PoolOut);
  });
}

async function replay(init: ReplayInit): Promise<void> {
  const t0 = performance.now();
  const { createEngine, compactRulesFor } = await import('./lib/engines');
  const { applyDecision, cardAvailable, decide, gameUndo, newGame } = await import('./lib/game');
  const cr = compactRulesFor(init.mode);
  const engines = new Map<EngineName, ReturnType<typeof createEngine>>();
  const g = newGame(init.mode, cr);
  const events: ReplayEvent[] = [];
  let error: string | null = null;
  try {
    init.script.forEach((step, i) => {
      if (step.t === 'undo') {
        const u = gameUndo(g);
        events.push(u.ok ? { t: 'undo', ok: true, score: g.s.score } : { t: 'undo', ok: false, reason: u.reason, score: g.s.score });
        return;
      }
      if (g.over) return void events.push({ t: 'skip', step: i, reason: 'game over' });
      if (!cardAvailable(g, step.card, cr)) return void events.push({ t: 'skip', step: i, reason: 'rank exhausted' });
      let e = engines.get(step.engine);
      if (!e) engines.set(step.engine, (e = createEngine(step.engine)));
      const d = decide(e, g, step.card, init.blitzAudit);
      applyDecision(g, step.card, d, cr);
      events.push({ t: 'card', card: step.card, move: d.move, recovery: d.recovery, engine: step.engine, score: g.s.score });
    });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  parentPort!.postMessage({ type: 'replay', events, game: g, ms: performance.now() - t0, error } satisfies ReplayOut);
}

if (!isMainThread && workerData && typeof workerData === 'object' && 'role' in (workerData as object)) {
  const d = workerData as PoolInit | ReplayInit;
  if (d.role === 'pool') void pool(d);
  else void replay(d);
}
