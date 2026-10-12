/**
 * LOAD TEST of the API prototype with simulated users, escalating the number of users until the STOP RULE fires.
 *
 *   npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence interactive --workers 2 \
 *       --mix bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3 --games-per-user 1 --name interactive-w2
 *
 * Every level starts a FRESH server process (api.ts, same Node/tsx flags as this process) on a free 127.0.0.1 port,
 * plays, samples the server's /metrics, checks session isolation, stops the server, then escalates.
 *
 * Users: each plays whole games from the smoke deck files (distinct decks per user while a mode's 25 decks last;
 * reuse is flagged), one card per request, waiting --think-ms between receiving a response and sending the next
 * request (cadence interactive) or not at all (burst). In undo mode a user presses Undo after the placements listed in
 * --undo-points and, when the Undo is accepted, re-sends the undone card (it is still in the hand).
 * A request slower than --timeout-ms is a TIMEOUT (the game is then abandoned); a 5xx / unexpected 4xx / network failure
 * is an ERROR; an Undo refused with 409 is an expected answer, not an error.
 *
 * STOP RULE (evaluated per level): stop escalating and report saturation when card-request p95 latency > --stop-p95-ms
 * (10,000), (errors + timeouts) / requests > --stop-error-rate (0.01), or sampled server RSS > --stop-rss-frac (0.75) of
 * physical memory (the RSS breach also aborts the running level).
 *
 * SESSION ISOLATION (after each level, --reference on):
 *  (a) game-state contamination: the server's history for the session must contain exactly this user's requests (same
 *      cards, same undo outcomes, in order), a rules-only replay of that history (no engine) must reproduce every state
 *      the user received and the server's final state. Must be zero.
 *  (b) decision differences from shared search caches: the same request script replayed SOLO in a fresh worker thread
 *      (fresh searchers, empty endgame memo; the engine per card = the one that answered on the server) must give the
 *      same moves. The first differing decision of a session is counted (later decisions are on different positions);
 *      share = differing / decisions compared (up to and including the first difference).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { ENGINE_META, compactRulesFor, isEngineName, type EngineName, type Mode } from './lib/engines';
import { applyDecision, gameUndo, newGame, rankLabel, stateKey, summary, type GameState, type HistoryEvent } from './lib/game';
import { arg, loadDecks, machine, numArg, round3, sleep, summarize, type DeckFile } from './lib/util';
import { bootWorker, type ReplayOut, type ScriptStep } from './worker';

// ---------------------------------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------------------------------
const levels = (arg('users', '1') ?? '1').split(',').map(Number);
const cadence = (arg('cadence', 'interactive') ?? 'interactive') as 'interactive' | 'burst';
if (cadence !== 'interactive' && cadence !== 'burst') throw new Error('--cadence interactive|burst');
const thinkGiven = arg('think-ms') !== undefined;
const thinkMs = numArg('think-ms', 2000);
const thinkLabel = thinkGiven ? 'set on the command line' : "ASSUMED from the repo's Blitz time model 2.0 s/card (src/config/blitzEngine.ts BLITZ_TIME_MODEL.secondsPerCard), not measured human speed";
const mixArg = arg('mix', 'bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3')!;
const gamesPerUser = numArg('games-per-user', 1);
const workerCount = numArg('workers', 2);
const timeoutMs = numArg('timeout-ms', 10_000);
const maxCards = arg('max-cards') !== undefined ? numArg('max-cards', 52) : undefined;
const undoPoints = (arg('undo-points', '6,18,30') ?? '').split(',').filter(Boolean).map(Number);
const rampMs = numArg('ramp-ms', 0);
const sampleMs = numArg('sample-ms', 1000);
const stopP95 = numArg('stop-p95-ms', 10_000);
const stopErr = numArg('stop-error-rate', 0.01);
const stopRssFrac = numArg('stop-rss-frac', 0.75);
const reference = (arg('reference', 'on') ?? 'on') !== 'off';
const refConcurrency = Math.max(1, numArg('ref-concurrency', 2));
const blitzAudit = (arg('blitz-audit', 'on') ?? 'on') !== 'off';
const serverArgs = ['fallback-ms', 'fallback-basis', 'dispatch', 'preload'].flatMap((k) => (arg(k) !== undefined ? [`--${k}`, arg(k)!] : []));
const externalUrl = arg('url');
const label = arg('label', '');
const name = arg('name', `loadtest-${cadence}-w${workerCount}`)!;
const out = resolve(arg('out', `product-audit/server/results/${name}.json`)!);
const decks: Record<Mode, DeckFile> = {
  bust: loadDecks(arg('bust-decks', 'product-audit/decks/bust-smoke-25.json')!, 'bust'),
  undo: loadDecks(arg('undo-decks', 'product-audit/decks/undo-smoke-25.json')!, 'undo'),
};

type SessionEngine = EngineName | 'experimental-with-fallback';
interface MixEntry {
  mode: Mode;
  engine: SessionEngine;
  weight: number;
}
const mix: MixEntry[] = mixArg.split(',').map((part) => {
  const [me, w] = part.split(':');
  const slash = me!.indexOf('/');
  const mode = me!.slice(0, slash) as Mode;
  const engine = me!.slice(slash + 1);
  if (!(isEngineName(engine) || engine === 'experimental-with-fallback')) throw new Error(`--mix: unknown engine "${engine}"`);
  const real: Mode = engine === 'experimental-with-fallback' ? 'bust' : ENGINE_META[engine].mode;
  if (mode !== real) throw new Error(`--mix: engine ${engine} plays mode ${real}, not ${mode}`);
  return { mode, engine, weight: Number(w ?? 1) };
});
const tierFor = (e: SessionEngine): string => (e === 'optimal6' ? 'lastgen' : e === 'optimal@m=maze-lin-v1c' || e === 'experimental-with-fallback' ? 'experimental' : 'latest');

// ---------------------------------------------------------------------------------------------------------------------
// Server process
// ---------------------------------------------------------------------------------------------------------------------
interface Server {
  url: string;
  child: ChildProcess | null;
  ready: Record<string, unknown> | null;
  log: string[];
}
async function startServer(): Promise<Server> {
  if (externalUrl) return { url: externalUrl, child: null, ready: null, log: [] };
  const api = resolve(dirname(new URL(import.meta.url).pathname), 'api.ts');
  const child = spawn(process.execPath, [...process.execArgv, api, '--port', '0', '--workers', String(workerCount), '--blitz-audit', blitzAudit ? 'on' : 'off', ...serverArgs], { stdio: ['ignore', 'pipe', 'pipe'] });
  const log: string[] = [];
  return new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error(`server did not become ready in 180 s:\n${log.join('')}`)), 180_000);
    child.stderr!.on('data', (d: Buffer) => log.push(d.toString()));
    let buf = '';
    child.stdout!.on('data', (d: Buffer) => {
      buf += d.toString();
      const m = /READY (\{.*\})/.exec(buf);
      if (m) {
        clearTimeout(to);
        const ready = JSON.parse(m[1]!) as Record<string, unknown>;
        res({ url: String(ready.url), child, ready, log });
      }
    });
    child.once('exit', (code) => rej(new Error(`server exited (${code}) before READY:\n${log.join('')}`)));
  });
}
async function stopServer(s: Server): Promise<void> {
  if (!s.child || s.child.exitCode !== null) return;
  const done = new Promise<void>((r) => s.child!.once('exit', () => r()));
  s.child.kill('SIGTERM');
  await Promise.race([done, sleep(5000)]);
  if (s.child.exitCode === null) s.child.kill('SIGKILL');
}

// ---------------------------------------------------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------------------------------------------------
interface Resp {
  status: number; // 0 = network error, -1 = timeout
  body: Record<string, unknown> | null;
  ms: number;
  err?: string;
}
async function call(url: string, method: 'GET' | 'POST', tier: string, body?: unknown): Promise<Resp> {
  const t0 = performance.now();
  try {
    const r = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-tier': tier }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const j = (await r.json()) as Record<string, unknown>;
    return { status: r.status, body: j, ms: performance.now() - t0 };
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { status: timeout ? -1 : 0, body: null, ms: performance.now() - t0, err: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------------------------------------------------
interface Step {
  t: 'card' | 'undo';
  card?: number;
  status: number;
  ms: number;
  ok?: boolean;
  timing?: Record<string, unknown>;
  state?: unknown;
}
interface GameLog {
  user: number;
  game: number;
  mode: Mode;
  engine: SessionEngine;
  tier: string;
  deck: string;
  deckReused: boolean;
  sessionId: string | null;
  steps: Step[];
  script: ScriptStep[];
  abandoned: string | null;
  sessionCreateMs: number | null;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Largest-remainder apportionment of the games over the mix, then a seeded shuffle (deterministic per level). */
function assign(users: number): { mode: Mode; engine: SessionEngine; deckIndex: number; reused: boolean }[] {
  const total = users * gamesPerUser;
  const wsum = mix.reduce((a, m) => a + m.weight, 0);
  const quotas = mix.map((m) => (m.weight / wsum) * total);
  const counts = quotas.map(Math.floor);
  const order = quotas.map((q, i) => [q - Math.floor(q), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; counts.reduce((a, b) => a + b, 0) < total; k++) counts[order[k % order.length]![1]]!++;
  const list: MixEntry[] = mix.flatMap((m, i) => Array.from({ length: counts[i]! }, () => m));
  const rnd = mulberry32(20_261_007 + users);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  const next: Record<Mode, number> = { bust: 0, undo: 0 };
  return list.map((m) => {
    const k = next[m.mode]++;
    return { mode: m.mode, engine: m.engine, deckIndex: k % decks[m.mode].decks.length, reused: k >= decks[m.mode].decks.length };
  });
}

interface LevelCtx {
  url: string;
  aborted: string | null;
  logs: GameLog[];
}
async function playGame(ctx: LevelCtx, user: number, game: number, a: ReturnType<typeof assign>[number]): Promise<void> {
  const deck = decks[a.mode].decks[a.deckIndex]!;
  const tier = tierFor(a.engine);
  const log: GameLog = { user, game, mode: a.mode, engine: a.engine, tier, deck: deck.id, deckReused: a.reused, sessionId: null, steps: [], script: [], abandoned: null, sessionCreateMs: null };
  ctx.logs.push(log);
  const s = await call(`${ctx.url}/session`, 'POST', tier, { mode: a.mode, engine: a.engine });
  log.sessionCreateMs = s.ms;
  if (s.status !== 201) {
    log.abandoned = `session create ${s.status} ${s.err ?? JSON.stringify(s.body)}`;
    return;
  }
  const id = String(s.body!.sessionId);
  log.sessionId = id;
  const limit = Math.min(deck.ranks.length, maxCards ?? deck.ranks.length);
  const usedUndo = new Set<number>();
  let placements = 0;
  let first = true;
  const think = async () => {
    if (cadence === 'interactive' && !first) await sleep(thinkMs);
    first = false;
  };
  for (let i = 0; i < limit; ) {
    if (ctx.aborted) {
      log.abandoned = `level aborted: ${ctx.aborted}`;
      return;
    }
    const card = deck.ranks[i]!;
    await think();
    const r = await call(`${ctx.url}/session/${id}/card`, 'POST', tier, { card });
    log.steps.push({ t: 'card', card, status: r.status, ms: r.ms, timing: r.body?.timing as Record<string, unknown> | undefined, state: r.body?.state });
    if (r.status !== 200) {
      log.abandoned = r.status === -1 ? 'timeout' : `card ${r.status} ${r.err ?? JSON.stringify(r.body)}`;
      return;
    }
    log.script.push({ t: 'card', card, engine: (r.body!.timing as { answeredBy: EngineName }).answeredBy });
    const st = r.body!.state as { over: boolean };
    if (st.over) return;
    placements++;
    if (a.mode === 'undo' && undoPoints.includes(placements) && !usedUndo.has(placements)) {
      usedUndo.add(placements);
      await think();
      const u = await call(`${ctx.url}/session/${id}/undo`, 'POST', tier);
      log.steps.push({ t: 'undo', status: u.status, ms: u.ms, ok: u.status === 200, state: u.body?.state });
      if (u.status !== 200 && u.status !== 409) {
        log.abandoned = u.status === -1 ? 'timeout' : `undo ${u.status} ${u.err ?? ''}`;
        return;
      }
      log.script.push({ t: 'undo' });
      if (u.status === 200) {
        if (u.body!.cardInHandIndex !== card) {
          log.abandoned = `undo returned card in hand ${String(u.body!.cardInHand)}, expected ${rankLabel(card)}`;
          return;
        }
        placements--;
        continue; // the undone card is still in the hand: send it again
      }
    }
    i++;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Isolation check
// ---------------------------------------------------------------------------------------------------------------------
interface ServerSession {
  history: HistoryEvent[];
  game: GameState;
  mode: Mode;
}
function contamination(log: GameLog, srv: ServerSession): string[] {
  const problems: string[] = [];
  const cr = compactRulesFor(log.mode);
  // 1. the server's history = exactly this user's successful requests, in order
  const sent = log.steps.filter((s) => (s.t === 'card' ? s.status === 200 : s.status === 200 || s.status === 409));
  if (sent.length !== srv.history.length) problems.push(`history has ${srv.history.length} events, the user made ${sent.length} answered requests`);
  // 2. rules-only replay reproduces every state the user received and the final state
  const g = newGame(log.mode, cr);
  for (let i = 0; i < Math.min(sent.length, srv.history.length); i++) {
    const e = srv.history[i]!;
    const s = sent[i]!;
    if (e.t !== s.t) {
      problems.push(`event ${i}: server ${e.t}, user ${s.t}`);
      break;
    }
    if (e.t === 'card') {
      if (e.card !== s.card) problems.push(`event ${i}: server card ${e.card}, user sent ${s.card}`);
      applyDecision(g, e.card, { move: e.move, recovery: e.recovery, recoveryConsidered: false, allBust: false }, cr);
    } else {
      const u = gameUndo(g);
      if (u.ok !== e.ok || u.ok !== (s.status === 200)) problems.push(`event ${i}: undo outcome replay ${u.ok}, server ${e.ok}, user status ${s.status}`);
    }
    if (g.s.score !== e.score) problems.push(`event ${i}: score replay ${g.s.score}, server history ${e.score}`);
    if (JSON.stringify(summary(g, cr)) !== JSON.stringify(s.state)) problems.push(`event ${i}: the state the user received differs from the rules replay`);
  }
  if (stateKey(g) !== stateKey(srv.game)) problems.push('final state differs from the rules replay of the history');
  return problems;
}

function runReference(mode: Mode, script: ScriptStep[]): Promise<ReplayOut> {
  return new Promise((res, rej) => {
    const w = bootWorker({ role: 'replay', mode, script, blitzAudit });
    w.once('message', (m: ReplayOut) => res(m));
    w.once('error', rej);
  });
}
async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const outR: R[] = new Array(items.length);
  let k = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (k < items.length) {
      const i = k++;
      outR[i] = await fn(items[i]!, i);
    }
  }));
  return outR;
}
function compareToReference(srv: HistoryEvent[], ref: ReplayOut): { compared: number; firstDiff: number | null; what: string | null; historyEqual: boolean } {
  let compared = 0;
  const n = Math.max(srv.length, ref.events.length);
  for (let i = 0; i < n; i++) {
    const a = srv[i];
    const b = ref.events[i];
    if (!a || !b) return { compared, firstDiff: i, what: `history length ${srv.length} vs reference ${ref.events.length}`, historyEqual: false };
    if (a.t === 'card') {
      compared++;
      if (b.t !== 'card') return { compared, firstDiff: i, what: `reference ${b.t}${b.t === 'skip' ? ` (${b.reason})` : ''}`, historyEqual: false };
      if (a.move !== b.move || JSON.stringify(a.recovery) !== JSON.stringify(b.recovery)) return { compared, firstDiff: i, what: `move ${a.move}${a.recovery ? `+rec ${a.recovery.replaceMove}` : ''} vs reference ${b.move}${b.recovery ? `+rec ${b.recovery.replaceMove}` : ''} at card ${rankLabel(a.card)}`, historyEqual: false };
    } else if (b.t !== 'undo' || a.ok !== b.ok) return { compared, firstDiff: i, what: `undo ${a.ok} vs reference ${b.t === 'undo' ? b.ok : b.t}`, historyEqual: false };
  }
  return { compared, firstDiff: null, what: null, historyEqual: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------------------------------------------------
const totalMemMB = totalmem() / 2 ** 20;
const results: Record<string, unknown>[] = [];
let saturated: { users: number; reasons: string[] } | null = null;
const startedAt = new Date().toISOString();
const machineAtStart = machine();

for (const users of levels) {
  const server = await startServer();
  const ctx: LevelCtx = { url: server.url, aborted: null, logs: [] };
  // tier enforcement probes (expected 403; not counted as errors)
  const probes = [
    ['lastgen', 'optimal'],
    ['latest', 'optimal@m=maze-lin-v1c'],
    ['', 'blitz'],
  ].map(async ([tier, engine]) => ({ tier, engine, status: (await call(`${server.url}/session`, 'POST', tier!, { engine })).status }));
  const tierProbes = (await Promise.all(probes)).map((p) => ({ ...p, pass: p.status === 403 }));
  const samples: { t: number; rssMB: number; heapUsedMB: number; queue: number; inFlight: number }[] = [];
  const t0 = performance.now();
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      const m = await call(`${server.url}/metrics?lite=1`, 'GET', '');
      if (m.body) {
        const b = m.body as { rssMB: number; heapUsedMB: number; queue: number; inFlight: number };
        samples.push({ t: round3((performance.now() - t0) / 1000), rssMB: b.rssMB, heapUsedMB: b.heapUsedMB, queue: b.queue, inFlight: b.inFlight });
        if (b.rssMB > stopRssFrac * totalMemMB && !ctx.aborted) ctx.aborted = `server RSS ${b.rssMB} MB > ${stopRssFrac} × ${Math.round(totalMemMB)} MB`;
      }
      await sleep(sampleMs);
    }
  })();
  const plan = assign(users);
  await Promise.all(
    Array.from({ length: users }, async (_, u) => {
      if (rampMs > 0) await sleep((u * rampMs) / users);
      for (let g = 0; g < gamesPerUser; g++) await playGame(ctx, u, g, plan[u * gamesPerUser + g]!);
    }),
  );
  const wallS = (performance.now() - t0) / 1000;
  sampling = false;
  await sampler;
  const serverMetrics = (await call(`${server.url}/metrics`, 'GET', '')).body;
  // collect every session's server-side history before stopping the server
  const srvSessions = new Map<string, ServerSession>();
  for (const l of ctx.logs) {
    if (!l.sessionId) continue;
    const r = await call(`${server.url}/session/${l.sessionId}`, 'GET', l.tier);
    if (r.status === 200) srvSessions.set(l.sessionId, r.body as unknown as ServerSession);
  }
  await stopServer(server);

  // ---- request statistics ----
  const cardSteps = ctx.logs.flatMap((l) => l.steps.filter((s) => s.t === 'card').map((s) => ({ ...s, mode: l.mode, engine: l.engine })));
  const undoSteps = ctx.logs.flatMap((l) => l.steps.filter((s) => s.t === 'undo'));
  const okCards = cardSteps.filter((s) => s.status === 200);
  const requests = cardSteps.length + undoSteps.length + ctx.logs.length;
  const timeouts = cardSteps.filter((s) => s.status === -1).length + undoSteps.filter((s) => s.status === -1).length;
  const errors = cardSteps.filter((s) => s.status !== 200 && s.status !== -1).length + undoSteps.filter((s) => s.status !== 200 && s.status !== 409 && s.status !== -1).length + ctx.logs.filter((l) => l.sessionCreateMs !== null && !l.sessionId).length;
  const tnum = (s: Step, k: string) => Number((s.timing as Record<string, unknown> | undefined)?.[k] ?? NaN);
  const lat = (ss: typeof okCards) => ({ n: ss.length, latencyMs: summarize(ss.map((s) => s.ms)), queueMs: summarize(ss.map((s) => tnum(s, 'queueMs'))), computeMs: summarize(ss.map((s) => tnum(s, 'computeMs'))), ponderMs: summarize(ss.map((s) => tnum(s, 'ponderMs'))) });
  const byKey = (k: 'mode' | 'engine') => Object.fromEntries([...new Set(okCards.map((s) => s[k]))].map((v) => [v, lat(okCards.filter((s) => s[k] === v))]));
  const errorRate = requests ? (errors + timeouts) / requests : 0;
  const all = lat(okCards);
  const peakRss = samples.reduce((a, s) => Math.max(a, s.rssMB), 0);

  // ---- isolation ----
  const finished = ctx.logs.filter((l) => l.sessionId && srvSessions.has(l.sessionId));
  const contaminationRows = finished.map((l) => ({ sessionId: l.sessionId, user: l.user, engine: l.engine, abandoned: l.abandoned, problems: contamination(l, srvSessions.get(l.sessionId!)!) }));
  const strict = contaminationRows.filter((r) => !r.abandoned);
  let referenceBlock: Record<string, unknown> = { skipped: true };
  if (reference) {
    const comparable = finished.filter((l) => !l.abandoned);
    const refs = await pool(comparable, refConcurrency, (l) => runReference(l.mode, l.script));
    const rows = comparable.map((l, i) => {
      const c = compareToReference(srvSessions.get(l.sessionId!)!.history, refs[i]!);
      return { sessionId: l.sessionId, user: l.user, mode: l.mode, engine: l.engine, deck: l.deck, workersUsed: [...new Set(srvSessions.get(l.sessionId!)!.history.flatMap((e) => (e.t === 'card' && e.worker !== undefined ? [e.worker] : [])))], decisionsCompared: c.compared, firstDiff: c.firstDiff, what: c.what, historyEqual: c.historyEqual, finalScoreServer: srvSessions.get(l.sessionId!)!.game.s.score, finalScoreReference: refs[i]!.game.s.score, referenceError: refs[i]!.error, referenceMs: round3(refs[i]!.ms) };
    });
    // determinism control: the first session's reference again in another fresh worker
    let deterministic: boolean | null = null;
    if (comparable[0]) {
      const again = await runReference(comparable[0].mode, comparable[0].script);
      deterministic = JSON.stringify(again.events) === JSON.stringify(refs[0]!.events);
    }
    const compared = rows.reduce((a, r) => a + r.decisionsCompared, 0);
    const differing = rows.filter((r) => r.firstDiff !== null).length;
    referenceBlock = {
      sessions: rows.length,
      sessionsDiverged: differing,
      decisionsCompared: compared,
      decisionsDiffering: differing,
      shareOfDecisions: compared ? round3(differing / compared) : null,
      referenceDeterministic: deterministic,
      note: 'differences here come from searcher caches (endgame memo contents / eviction epochs, shared by every session on a worker and by Latest+Experimental), not from game state – (a) checks the game state',
      rows,
    };
  }

  const reasons: string[] = [];
  if (all.latencyMs.p95 > stopP95) reasons.push(`p95 latency ${all.latencyMs.p95} ms > ${stopP95} ms`);
  if (errorRate > stopErr) reasons.push(`error rate ${(errorRate * 100).toFixed(2)} % > ${stopErr * 100} %`);
  if (peakRss > stopRssFrac * totalMemMB) reasons.push(`server RSS ${peakRss} MB > ${stopRssFrac} × physical ${Math.round(totalMemMB)} MB`);
  if (ctx.aborted && !reasons.length) reasons.push(`aborted: ${ctx.aborted}`);
  const level = {
    users,
    cadence,
    workers: workerCount,
    wallS: round3(wallS),
    games: ctx.logs.length,
    gamesAbandoned: ctx.logs.filter((l) => l.abandoned).map((l) => ({ user: l.user, engine: l.engine, reason: l.abandoned })),
    decksReused: ctx.logs.some((l) => l.deckReused),
    serverReady: server.ready,
    tierProbes,
    requests,
    decisions: okCards.length,
    throughputDecisionsPerS: round3(okCards.length / wallS),
    errors,
    timeouts,
    errorRate: round3(errorRate),
    cardLatency: all,
    byMode: byKey('mode'),
    byEngine: byKey('engine'),
    undo: { pressed: undoSteps.length, accepted: undoSteps.filter((s) => s.status === 200).length, refused409: undoSteps.filter((s) => s.status === 409).length, latencyMs: summarize(undoSteps.map((s) => s.ms)) },
    fallbacks: (serverMetrics as { counters?: unknown } | null)?.counters ?? null,
    serverRss: { peakMB: peakRss, samples },
    serverMetrics,
    isolation: {
      contamination: { sessionsChecked: strict.length, sessionsContaminated: strict.filter((r) => r.problems.length).length, abandonedSessions: contaminationRows.length - strict.length, problems: contaminationRows.filter((r) => r.problems.length) },
      cacheDecisionDifferences: referenceBlock,
    },
    stop: { saturated: reasons.length > 0, reasons, thresholds: { p95Ms: stopP95, errorRate: stopErr, rssMB: Math.round(stopRssFrac * totalMemMB) } },
  };
  results.push(level);
  const iso = level.isolation;
  console.error(`[loadtest] ${users} user(s): ${okCards.length} decisions in ${wallS.toFixed(1)} s, p95 ${all.latencyMs.p95} ms, errors ${errors}, timeouts ${timeouts}, peak RSS ${peakRss} MB, contaminated ${iso.contamination.sessionsContaminated}, cache-diverged ${(referenceBlock as { sessionsDiverged?: number }).sessionsDiverged ?? 'n/a'}${reasons.length ? ` · STOP: ${reasons.join('; ')}` : ''}`);
  if (reasons.length) {
    saturated = { users, reasons };
    break;
  }
}

const result = {
  generatedAt: startedAt,
  tool: 'product-audit/server/loadtest.ts',
  label: label || null,
  truncated: maxCards !== undefined ? `games cut after ${maxCards} cards – VALIDATION ONLY` : null,
  machine: { atStart: machineAtStart, atEnd: machine() },
  config: { levels, cadence, thinkMs: cadence === 'interactive' ? thinkMs : 0, thinkLabel: cadence === 'interactive' ? thinkLabel : 'burst: no wait', mix, gamesPerUser, workers: workerCount, timeoutMs, undoPoints, rampMs, blitzAudit, serverArgs, decks: { bust: decks.bust.name, undo: decks.undo.name }, stopRule: { p95Ms: stopP95, errorRate: stopErr, rssFraction: stopRssFrac } },
  saturatedAt: saturated,
  levels: results,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2));
const last = results[results.length - 1] as { users: number; throughputDecisionsPerS: number; cardLatency: { latencyMs: { p50: number; p95: number; p99: number; max: number } }; errorRate: number; serverRss: { peakMB: number } } | undefined;
const isoSum = results.map((r) => {
  const i = (r as { isolation: { contamination: { sessionsContaminated: number }; cacheDecisionDifferences: { decisionsDiffering?: number; decisionsCompared?: number } } }).isolation;
  return `${i.contamination.sessionsContaminated} contaminated, ${i.cacheDecisionDifferences.decisionsDiffering ?? 'n/a'}/${i.cacheDecisionDifferences.decisionsCompared ?? 'n/a'} cache-diverged`;
});
console.log(
  `loadtest ${name} (${cadence}, ${workerCount} workers): levels ${results.map((r) => (r as { users: number }).users).join(',')}${saturated ? ` · SATURATED at ${saturated.users} users (${saturated.reasons.join('; ')})` : ' · no saturation'} · last level: ${last ? `${last.throughputDecisionsPerS} decisions/s, latency p50 ${last.cardLatency.latencyMs.p50} p95 ${last.cardLatency.latencyMs.p95} p99 ${last.cardLatency.latencyMs.p99} max ${last.cardLatency.latencyMs.max} ms, errors ${(last.errorRate * 100).toFixed(2)} %, server RSS peak ${last.serverRss.peakMB} MB` : 'none'} · isolation: ${isoSum.join(' | ')} → ${out}`,
);
