/**
 * LOCAL HTTP API PROTOTYPE (node:http, no framework) with a worker_threads pool. Bound to 127.0.0.1 only.
 *
 *   npx tsx product-audit/server/api.ts --workers 2 [--port 8787 (0 = any free port)] [--fallback-ms 2000]
 *       [--fallback-basis compute|total] [--dispatch shared|sticky] [--preload all|none|<engine,…>] [--blitz-audit on|off]
 *
 * Sessions live in the MAIN thread (game state + history); workers hold the searchers and compute decisions; each
 * request carries the state to a worker (structured clone). One request per session at a time (409 otherwise).
 *
 *   POST /session              {mode:'bust'|'undo', engine}            → 201 {sessionId, …, state}
 *   POST /session/:id/card     {card: 'A'…'9'|'T'|'10'|'J'|'Q'|'K'|'W' or rank index}
 *                              → {move:{column, holdColumn|null}, recovery?, explanation, state, timing}
 *   POST /session/:id/undo     (undo mode) the game's one-step Undo     → 200 {ok, cardInHand, state} | 409 {ok:false, reason}
 *   GET  /session/:id          full history + final state (used by the load test's isolation check)
 *   GET  /health · GET /metrics[?lite=1]
 *
 * Columns in JSON are 0-based; the explanation sentence counts them from 1.
 * Tier check (header X-Tier): latest → optimal, blitz · experimental → optimal, optimal@m=maze-lin-v1c, blitz,
 * experimental-with-fallback · lastgen → optimal6. Anything else → 403.
 * experimental-with-fallback: asks Experimental; on an error, or when the decision has not come back within
 * --fallback-ms (basis 'compute': from the moment a worker STARTS it, 'total': from the request), asks Latest and
 * answers with that (the late Experimental answer is discarded and counted).
 * Per request: queue wait (enqueue → worker start), compute (worker), total latency (request in → response out).
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { freemem, loadavg, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import type { Worker } from 'node:worker_threads';
import { ENGINE_META, ENGINE_NAMES, compactRulesFor, isEngineName, type EngineName, type Mode } from './lib/engines';
import { applyDecision, cardAvailable, explain, gameUndo, moveJson, newGame, parseCard, rankLabel, summary, type Decision, type GameState, type HistoryEvent } from './lib/game';
import { absNow, arg, memSnap, numArg, round3, summarize } from './lib/util';
import { bootWorker, type PoolOut } from './worker';

const HOST = '127.0.0.1';
const port = numArg('port', 8787);
const workerCount = Math.max(1, numArg('workers', 2));
const fallbackMs = numArg('fallback-ms', 2000);
const fallbackBasis = (arg('fallback-basis', 'compute') ?? 'compute') as 'compute' | 'total';
const dispatch = (arg('dispatch', 'shared') ?? 'shared') as 'shared' | 'sticky';
const blitzAudit = (arg('blitz-audit', 'on') ?? 'on') !== 'off';
const preloadArg = arg('preload', 'all')!;
const preload: EngineName[] = preloadArg === 'none' ? [] : preloadArg === 'all' ? [...ENGINE_NAMES] : preloadArg.split(',').filter(isEngineName);
const MAX_BODY = 64 * 1024;

type Tier = 'lastgen' | 'latest' | 'experimental';
type SessionEngine = EngineName | 'experimental-with-fallback';
const FALLBACK_PRIMARY: EngineName = 'optimal@m=maze-lin-v1c';
const FALLBACK_SECONDARY: EngineName = 'optimal';
const TIER_ENGINES: Record<Tier, readonly SessionEngine[]> = {
  lastgen: ['optimal6'],
  latest: ['optimal', 'blitz'],
  experimental: ['optimal', 'optimal@m=maze-lin-v1c', 'blitz', 'experimental-with-fallback'],
};
const modeOf = (e: SessionEngine): Mode => (e === 'experimental-with-fallback' ? 'bust' : ENGINE_META[e].mode);
const CR = { bust: compactRulesFor('bust'), undo: compactRulesFor('undo') };

// ---------------------------------------------------------------------------------------------------------------------
// Worker pool
// ---------------------------------------------------------------------------------------------------------------------

interface JobResult {
  decision: Decision | null;
  error: string | null;
  queueMs: number;
  computeMs: number;
  cpuMs: number;
  ponderMs: number;
  worker: number;
  coldEngine: boolean;
}
interface Job {
  jobId: number;
  engine: EngineName;
  game: GameState;
  card: number;
  enqAbs: number;
  sticky: number;
  onStart?: () => void;
  resolve: (r: JobResult) => void;
}
interface PoolWorker {
  idx: number;
  w: Worker;
  ready: boolean;
  job: Job | null;
  jobsDone: number;
  busyMs: number;
  heapUsedMB: number;
  loadMs: number;
}
const workers: PoolWorker[] = [];
const queue: Job[] = [];
let jobSeq = 0;
let maxQueue = 0;
let workerCrashes = 0;
const startedAt = performance.now();

function spawnWorker(idx: number): PoolWorker {
  const w = bootWorker({ role: 'pool', id: idx, preload, blitzAudit });
  const pw: PoolWorker = { idx, w, ready: false, job: null, jobsDone: 0, busyMs: 0, heapUsedMB: 0, loadMs: 0 };
  w.on('message', (m: PoolOut) => {
    if (m.type === 'ready') {
      pw.ready = true;
      pw.loadMs = m.loadMs;
      pw.heapUsedMB = m.heapUsedMB;
      onWorkerReady();
      pump();
    } else if (m.type === 'start') {
      if (pw.job?.jobId === m.jobId) pw.job.onStart?.();
    } else if (m.type === 'result') {
      const job = pw.job;
      pw.job = null;
      pw.jobsDone++;
      pw.busyMs += m.computeMs;
      pw.heapUsedMB = m.heapUsedMB;
      if (job && job.jobId === m.jobId) {
        job.resolve({ decision: m.decision, error: m.error, queueMs: Math.max(0, m.startAbs - job.enqAbs), computeMs: m.computeMs, cpuMs: m.cpuMs, ponderMs: m.ponderMs, worker: idx, coldEngine: m.coldEngine });
      }
      pump();
    }
  });
  w.on('error', (e) => {
    workerCrashes++;
    console.error(`[api] worker ${idx} crashed: ${e instanceof Error ? e.message : e}`);
  });
  w.on('exit', (code) => {
    if (shuttingDown) return;
    const job = pw.job;
    pw.job = null;
    if (job) job.resolve({ decision: null, error: `worker ${idx} exited (${code})`, queueMs: 0, computeMs: 0, cpuMs: 0, ponderMs: 0, worker: idx, coldEngine: false });
    workers[idx] = spawnWorker(idx); // replacement (cold caches)
  });
  return pw;
}

function pump(): void {
  for (const pw of workers) {
    if (!pw.ready || pw.job || queue.length === 0) continue;
    const i = queue.findIndex((j) => j.sticky < 0 || j.sticky === pw.idx);
    if (i < 0) continue;
    const job = queue.splice(i, 1)[0]!;
    pw.job = job;
    pw.w.postMessage({ type: 'decide', jobId: job.jobId, engine: job.engine, game: job.game, card: job.card });
  }
}

function submit(engine: EngineName, game: GameState, card: number, sticky: number, onStart?: () => void): Promise<JobResult> {
  return new Promise((resolve) => {
    queue.push({ jobId: ++jobSeq, engine, game, card, enqAbs: absNow(), sticky, onStart, resolve });
    maxQueue = Math.max(maxQueue, queue.length);
    pump();
  });
}

const counters = { fallbackError: 0, fallbackTimeout: 0, fallbackLateDiscarded: 0, tierRejects: 0 };

interface Answer {
  decision: Decision;
  answeredBy: EngineName;
  fallback: 'error' | 'timeout' | null;
  job: JobResult;
}
async function decideFor(sess: Session, card: number): Promise<Answer> {
  if (sess.engine !== 'experimental-with-fallback') {
    const r = await submit(sess.engine, sess.game, card, sess.sticky);
    if (!r.decision) throw new Error(r.error ?? 'no decision');
    return { decision: r.decision, answeredBy: sess.engine, fallback: null, job: r };
  }
  return new Promise<Answer>((resolve, reject) => {
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const fallback = (reason: 'error' | 'timeout') => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (reason === 'error') counters.fallbackError++;
      else counters.fallbackTimeout++;
      // any free worker: under sticky dispatch the session's own worker is still busy with the Experimental search
      submit(FALLBACK_SECONDARY, sess.game, card, -1).then((r2) => (r2.decision ? resolve({ decision: r2.decision, answeredBy: FALLBACK_SECONDARY, fallback: reason, job: r2 }) : reject(new Error(r2.error ?? 'fallback failed'))));
    };
    const arm = () => {
      if (!done && !timer) timer = setTimeout(() => fallback('timeout'), fallbackMs);
    };
    if (fallbackBasis === 'total') arm();
    submit(FALLBACK_PRIMARY, sess.game, card, sess.sticky, fallbackBasis === 'compute' ? arm : undefined).then((r) => {
      if (done) {
        counters.fallbackLateDiscarded++;
        return;
      }
      if (!r.decision) return fallback('error');
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ decision: r.decision, answeredBy: FALLBACK_PRIMARY, fallback: null, job: r });
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Sessions, metrics
// ---------------------------------------------------------------------------------------------------------------------

interface Session {
  id: string;
  tier: Tier;
  mode: Mode;
  engine: SessionEngine;
  game: GameState;
  history: HistoryEvent[];
  busy: boolean;
  sticky: number;
}
const sessions = new Map<string, Session>();
let sessionSeq = 0;

interface Rec {
  kind: 'session' | 'card' | 'undo' | 'get' | 'other';
  status: number;
  mode?: Mode;
  engine?: string;
  answeredBy?: string;
  totalMs: number;
  queueMs?: number;
  computeMs?: number;
  cpuMs?: number;
  ponderMs?: number;
  fallback?: string | null;
}
const recs: Rec[] = [];
const MAX_RECS = 2_000_000;
const record = (r: Rec) => {
  if (recs.length < MAX_RECS) recs.push(r);
};

function latencyBlock(rs: Rec[]) {
  return {
    n: rs.length,
    totalMs: summarize(rs.map((r) => r.totalMs)),
    queueMs: summarize(rs.map((r) => r.queueMs ?? 0)),
    computeMs: summarize(rs.map((r) => r.computeMs ?? 0)),
    cpuMs: summarize(rs.map((r) => r.cpuMs ?? 0)),
    ponderMs: summarize(rs.map((r) => r.ponderMs ?? 0)),
  };
}

function metrics(lite: boolean): Record<string, unknown> {
  const mem = memSnap();
  const base = { t: absNow(), rssMB: mem.rssMB, heapUsedMB: mem.heapUsedMB, maxRssMB: mem.maxRssMB, queue: queue.length, inFlight: workers.filter((w) => w.job).length, totalMemMB: Math.round(totalmem() / 2 ** 20) };
  if (lite) return base;
  const cards = recs.filter((r) => r.kind === 'card' && r.status === 200);
  const by = (key: 'mode' | 'engine' | 'answeredBy') => Object.fromEntries([...new Set(cards.map((r) => r[key] ?? '?'))].map((k) => [k, latencyBlock(cards.filter((r) => (r[key] ?? '?') === k))]));
  const statusCounts: Record<string, number> = {};
  for (const r of recs) statusCounts[`${r.kind}:${r.status}`] = (statusCounts[`${r.kind}:${r.status}`] ?? 0) + 1;
  return {
    ...base,
    uptimeS: round3((performance.now() - startedAt) / 1000),
    config: { host: HOST, workers: workerCount, dispatch, fallbackMs, fallbackBasis, blitzAudit, preload },
    memory: { process: mem, note: 'rss covers the whole process incl. every worker thread; heap* is the main thread isolate; per-worker heaps below', freeMemMB: Math.round(freemem() / 2 ** 20), loadavg: loadavg().map(round3) },
    workers: workers.map((w) => ({ idx: w.idx, ready: w.ready, busy: !!w.job, jobsDone: w.jobsDone, busyMs: round3(w.busyMs), heapUsedMB: w.heapUsedMB, loadMs: round3(w.loadMs) })),
    queueMax: maxQueue,
    sessions: { total: sessions.size, active: [...sessions.values()].filter((s) => !s.game.over).length },
    counters: { ...counters, workerCrashes, requests: statusCounts },
    latency: { card: latencyBlock(cards), cardByMode: by('mode'), cardBySessionEngine: by('engine'), cardByAnsweredEngine: by('answeredBy'), undo: latencyBlock(recs.filter((r) => r.kind === 'undo')) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------------------------------

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'body is not JSON'));
      }
    });
    req.on('error', reject);
  });
}

function tierOf(req: http.IncomingMessage): Tier {
  const t = String(req.headers['x-tier'] ?? '').toLowerCase();
  if (t === 'lastgen' || t === 'latest' || t === 'experimental') return t;
  counters.tierRejects++;
  throw new HttpError(403, 'missing or unknown X-Tier (lastgen | latest | experimental)');
}
function requireTier(tier: Tier, engine: SessionEngine): void {
  if (!TIER_ENGINES[tier].includes(engine)) {
    counters.tierRejects++;
    throw new HttpError(403, `tier ${tier} may not use engine ${engine}`, { allowed: TIER_ENGINES[tier] });
  }
}
function sessionFor(id: string, tier: Tier): Session {
  const s = sessions.get(id);
  if (!s) throw new HttpError(404, 'no such session');
  requireTier(tier, s.engine);
  return s;
}

async function route(req: http.IncomingMessage, rec: Rec): Promise<[number, unknown]> {
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  const path = url.pathname;
  const method = req.method ?? 'GET';
  if (method === 'GET' && path === '/health') {
    const ready = workers.filter((w) => w.ready).length;
    return [200, { ok: ready === workerCount, workers: workerCount, ready, uptimeS: round3((performance.now() - startedAt) / 1000), sessions: sessions.size }];
  }
  if (method === 'GET' && path === '/metrics') return [200, metrics(url.searchParams.get('lite') === '1')];
  if (method === 'POST' && path === '/session') {
    rec.kind = 'session';
    const tier = tierOf(req);
    const body = (await readBody(req)) as { mode?: unknown; engine?: unknown };
    const engine = body.engine;
    if (typeof engine !== 'string' || !(isEngineName(engine) || engine === 'experimental-with-fallback')) throw new HttpError(400, `unknown engine (${[...ENGINE_NAMES, 'experimental-with-fallback'].join(', ')})`);
    requireTier(tier, engine);
    const mode = modeOf(engine);
    if (body.mode !== undefined && body.mode !== mode) throw new HttpError(400, `engine ${engine} plays mode ${mode}, not ${String(body.mode)}`);
    const id = randomUUID();
    const sess: Session = { id, tier, mode, engine, game: newGame(mode, CR[mode]), history: [], busy: false, sticky: dispatch === 'sticky' ? sessionSeq++ % workerCount : -1 };
    sessions.set(id, sess);
    rec.mode = mode;
    rec.engine = engine;
    return [201, { sessionId: id, mode, engine, tier, state: summary(sess.game, CR[mode]) }];
  }
  const m = /^\/session\/([0-9a-f-]{36})(?:\/(card|undo))?$/.exec(path);
  if (!m) throw new HttpError(404, 'no such route');
  const tier = tierOf(req);
  const sess = sessionFor(m[1]!, tier);
  const cr = CR[sess.mode];
  rec.mode = sess.mode;
  rec.engine = sess.engine;
  if (method === 'GET' && !m[2]) {
    rec.kind = 'get';
    return [200, { sessionId: sess.id, mode: sess.mode, engine: sess.engine, tier: sess.tier, history: sess.history, game: sess.game, state: summary(sess.game, cr) }];
  }
  if (method !== 'POST') throw new HttpError(405, 'method not allowed');
  if (sess.busy) throw new HttpError(409, 'a request for this session is still in flight');
  if (m[2] === 'undo') {
    rec.kind = 'undo';
    if (sess.mode !== 'undo') throw new HttpError(400, 'this mode has no in-game undo');
    const u = gameUndo(sess.game);
    sess.history.push(u.ok ? { t: 'undo', ok: true, score: sess.game.s.score } : { t: 'undo', ok: false, reason: u.reason, score: sess.game.s.score });
    if (!u.ok) return [409, { ok: false, reason: u.reason, state: summary(sess.game, cr) }];
    return [200, { ok: true, cardInHand: rankLabel(u.cardInHand!), cardInHandIndex: u.cardInHand, state: summary(sess.game, cr) }];
  }
  // ---- card ----
  rec.kind = 'card';
  const body = (await readBody(req)) as { card?: unknown };
  const card = parseCard(body.card, cr);
  if (card === null) throw new HttpError(400, 'bad card (A 2 … 9 T/10/J/Q/K, W = wild in undo mode, or a rank index)');
  if (sess.game.over) throw new HttpError(409, 'game over', { state: summary(sess.game, cr) });
  if (!cardAvailable(sess.game, card, cr)) throw new HttpError(409, `no ${rankLabel(card)} left in the deck`);
  sess.busy = true;
  try {
    const ans = await decideFor(sess, card);
    const applied = applyDecision(sess.game, card, ans.decision, cr);
    sess.history.push({ t: 'card', card, move: ans.decision.move, recovery: ans.decision.recovery, engine: ans.answeredBy, worker: ans.job.worker, score: sess.game.s.score });
    Object.assign(rec, { answeredBy: ans.answeredBy, queueMs: ans.job.queueMs, computeMs: ans.job.computeMs, cpuMs: ans.job.cpuMs, ponderMs: ans.job.ponderMs, fallback: ans.fallback });
    return [
      200,
      {
        move: moveJson(ans.decision.move),
        recovery: ans.decision.recovery ? { undoPrevious: true, undoneCard: rankLabel(applied.undoneCard), replaceMove: moveJson(ans.decision.recovery.replaceMove) } : null,
        explanation: explain(sess.game, card, ans.decision, applied, cr),
        state: summary(sess.game, cr),
        timing: { queueMs: round3(ans.job.queueMs), computeMs: round3(ans.job.computeMs), cpuMs: round3(ans.job.cpuMs), ponderMs: round3(ans.job.ponderMs), worker: ans.job.worker, answeredBy: ans.answeredBy, fallback: ans.fallback, coldEngine: ans.job.coldEngine },
      },
    ];
  } finally {
    sess.busy = false;
  }
}

const server = http.createServer((req, res) => {
  const t0 = performance.now();
  const rec: Rec = { kind: 'other', status: 0, totalMs: 0 };
  route(req, rec)
    .catch((e: unknown): [number, unknown] => (e instanceof HttpError ? [e.status, { error: e.message, ...e.extra }] : [500, { error: e instanceof Error ? e.message : String(e) }]))
    .then(([status, body]) => {
      const timing = (body as { timing?: Record<string, unknown> }).timing;
      if (timing) timing.serverTotalMs = round3(performance.now() - t0); // request in → response built
      const text = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
      res.end(text);
      rec.status = status;
      rec.totalMs = performance.now() - t0;
      if (rec.kind !== 'other') record(rec);
    });
});

let shuttingDown = false;
let listening = false;
function onWorkerReady(): void {
  if (listening && workers.every((w) => w.ready)) announce();
}
let announced = false;
function announce(): void {
  if (announced) return;
  announced = true;
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`READY ${JSON.stringify({ url: `http://${HOST}:${actualPort}`, workers: workerCount, dispatch, preload, startupMs: round3(performance.now()), workerLoadMs: workers.map((w) => round3(w.loadMs)), rssMB: memSnap().rssMB })}`);
}
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  Promise.all(workers.map((w) => w.w.terminate())).finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

for (let i = 0; i < workerCount; i++) workers.push(spawnWorker(i));
server.listen(port, HOST, () => {
  listening = true;
  if (workers.every((w) => w.ready)) announce();
});
