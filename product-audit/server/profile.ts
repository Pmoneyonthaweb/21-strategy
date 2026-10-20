/**
 * PER-ENGINE PROFILE: one engine per PROCESS, single thread, whole games from a deck file through the server's step
 * functions (= the benchmark's decision path, see lib/engines.ts and lib/game.ts).
 *
 *   npx tsx product-audit/server/profile.ts --mode bust --engine optimal --games 25 \
 *       --decks product-audit/decks/bust-smoke-25.json --out product-audit/server/results/profile-bust-optimal.json
 *
 * Options: --start <deck index> (0) · --max-cards <n> (truncate every game – VALIDATION ONLY) · --slowest <n> (10)
 *          --blitz-audit on|off (undo mode: reproduce the trace-only extra recovery evaluation of the audit's
 *          --replays runs; default on) · --check-replay auto|off|<jsonl> · --label "<text>"
 *
 * Measures: startup (process start → script, → engine modules imported, model load + searcher construction, → first
 * decision), cold first decision vs warm median, per-decision wall (performance.now) / process CPU (process.cpuUsage,
 * all threads incl. GC helpers) / JS-thread CPU (process.threadCpuUsage) / simulated between-card ponder share,
 * by phase (cards remaining > window vs ≤ window, window = the engine's exact-endgame threshold, 12), per game totals,
 * the slowest decisions with their full states, process memory (RSS) vs JS heap after load and after every game, peak
 * RSS (resourceUsage().maxRSS), endgame-memo fill, GC time, and artifact sizes (lib/artifacts.ts).
 */
const SCRIPT_START_MS = performance.now(); // ms since process start (performance.timeOrigin)
const CPU_AT_SCRIPT_START = process.cpuUsage();

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { arg, cpuMs, loadDecks, machine, memSnap, numArg, round3, summarize, type MemSnap } from './lib/util';

const GC = { ms: 0, count: 0 };
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) {
    GC.ms += e.duration;
    GC.count++;
  }
}).observe({ entryTypes: ['gc'] });
const flushObservers = () => new Promise<void>((r) => setTimeout(r, 10));

const mode = (arg('mode', 'bust') ?? 'bust') as 'bust' | 'undo';
if (mode !== 'bust' && mode !== 'undo') throw new Error('--mode bust|undo');
const engineName = arg('engine', mode === 'bust' ? 'optimal' : 'blitz')!;
const games = numArg('games', 1);
const start = numArg('start', 0);
const decksPath = arg('decks', `product-audit/decks/${mode}-smoke-25.json`)!;
const maxCards = arg('max-cards') !== undefined ? numArg('max-cards', 52) : undefined;
const slowestN = numArg('slowest', 10);
const blitzAudit = (arg('blitz-audit', 'on') ?? 'on') !== 'off';
const label = arg('label', '');
const checkReplay = arg('check-replay', 'auto')!;
const out = arg('out', `product-audit/server/results/profile-${mode}-${engineName.replace(/[^A-Za-z0-9.-]+/g, '_')}.json`)!;

const deckFile = loadDecks(decksPath, mode);
const machineAtStart = machine();

// ---- engine modules (dynamic, so their import time is measured on its own) ----
const tImport0 = performance.now();
const engines = await import('./lib/engines');
const { playDeck } = await import('./lib/play');
const tImport1 = performance.now();
const memAfterImport = memSnap();
if (!engines.isEngineName(engineName)) throw new Error(`unknown engine "${engineName}" (${engines.ENGINE_NAMES.join(', ')})`);
if (engines.ENGINE_META[engineName].mode !== mode) throw new Error(`engine ${engineName} is a ${engines.ENGINE_META[engineName].mode}-mode engine`);

const tLoad0 = performance.now();
const engine = engines.createEngine(engineName);
engines.instrumentPonder(engine.searcher);
const tLoad1 = performance.now();
const memAfterLoad = memSnap();
const solver = engines.endgameSolverOf(engine.searcher);
const window = engines.endgameWindow(engine);

// ---- games ----
const allRecords: ReturnType<typeof playDeck>['records'] = [];
const gameRows: Record<string, unknown>[] = [];
const memAfterGame: (MemSnap & { game: number; memoFilled: number | null })[] = [];
let firstDecisionDoneAtMs: number | null = null;
const played: { index: number; moves: number[] }[] = [];
for (let g = 0; g < games; g++) {
  const di = start + g;
  const deck = deckFile.decks[di];
  if (!deck) throw new Error(`deck index ${di} is outside ${decksPath} (${deckFile.decks.length} decks)`);
  const eg0 = { ...engine.searcher.endgameStats };
  const gc0 = { ...GC };
  const c0 = process.cpuUsage();
  const tc0 = process.threadCpuUsage();
  const t0 = performance.now();
  const p = playDeck(engine, deck.ranks, { traceAudit: blitzAudit, maxCards, measure: true, gameIndex: di });
  const wall = performance.now() - t0;
  const tc = cpuMs(process.threadCpuUsage(tc0));
  const c = cpuMs(process.cpuUsage(c0));
  if (firstDecisionDoneAtMs === null && p.records.length) firstDecisionDoneAtMs = t0 + p.records[0]!.wallMs;
  await flushObservers();
  allRecords.push(...p.records);
  played.push({ index: di, moves: p.moves });
  const eg1 = engine.searcher.endgameStats;
  gameRows.push({
    index: di,
    deck: deck.id,
    score: p.stats.score,
    cardsProcessed: p.stats.cardsProcessed,
    busts: p.stats.busts,
    recoveries: p.stats.recoveries,
    decisions: p.records.length,
    wallMs: round3(wall),
    cpuMs: round3(c),
    threadCpuMs: round3(tc),
    ponderMs: round3(p.records.reduce((a, r) => a + r.ponderMs, 0)),
    endgame: { decisions: eg1.decisions - eg0.decisions, solved: eg1.solved - eg0.solved, expandedStates: eg1.expanded - eg0.expanded, ms: round3(eg1.ms - eg0.ms) },
    gc: { count: GC.count - gc0.count, ms: round3(GC.ms - gc0.ms) },
    firstDecisionMs: round3(p.records[0]?.wallMs ?? NaN),
  });
  memAfterGame.push({ game: di, ...memSnap(), memoFilled: solver ? solver.memoFilled() : null });
  console.error(`[profile] game ${di} ${deck.id}: score ${p.stats.score}, ${p.records.length} decisions, ${(wall / 1000).toFixed(2)} s wall, ${(c / 1000).toFixed(2)} s CPU`);
}

// ---- summaries ----
const pick = (rs: typeof allRecords) => ({
  wallMs: summarize(rs.map((r) => r.wallMs)),
  cpuMs: summarize(rs.map((r) => r.cpuMs)),
  threadCpuMs: summarize(rs.map((r) => r.threadCpuMs)),
  ponderMs: summarize(rs.map((r) => r.ponderMs)),
  wallMinusPonderMs: summarize(rs.map((r) => r.wallMs - r.ponderMs)),
});
// cold / warm on SEARCHED decisions: the first card of a game lands on an empty board (one distinct move, no search)
const searched = allRecords.filter((r) => r.rootMoves > 1);
const warm = searched.slice(1);
const slowest = [...allRecords]
  .sort((a, b) => b.wallMs - a.wallMs)
  .slice(0, slowestN)
  .map((r) => ({ game: r.game, idx: r.idx, card: r.card, cardsRemaining: r.cardsRemaining, phase: r.phase, rootMoves: r.rootMoves, wallMs: round3(r.wallMs), cpuMs: round3(r.cpuMs), ponderMs: round3(r.ponderMs), move: r.move, recovered: r.recovered, key: r.key, state: r.before }));

// ---- replay check against the benchmark's smoke artifacts (decision equality with the benchmark) ----
let replayCheck: Record<string, unknown> = { skipped: true };
if (checkReplay !== 'off') {
  const fileForEngine = (e: string) => (mode === 'bust' ? `product-audit/replays/smoke/bust/${e.replace('@', '_')}.jsonl` : 'product-audit/replays/smoke/undo/blitz-optimal-8-v1__none.jsonl');
  const path = checkReplay === 'auto' ? (deckFile.name.endsWith('smoke-25') ? fileForEngine(engineName) : null) : checkReplay;
  if (path && existsSync(path)) {
    // benchmark layout (BENCHMARK_METHOD.md §3): 7 workers, contiguous blocks of ceil(25/7) = 4 decks, one searcher per
    // worker → decks 0–3 were played in this order from a fresh memo by worker 0, exactly like this process from deck 0
    const block = 4;
    const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { index?: number; deck?: string; moves?: string; steps?: { move: number }[] });
    const comparable = start === 0 ? played.filter((p) => p.index < block && (maxCards === undefined || p.index === 0)) : [];
    const rows = comparable.map((p) => {
      const line = mode === 'bust' ? lines.find((l) => l.index === p.index) : lines.find((l) => l.deck === deckFile.decks[p.index]!.id);
      const ref = line ? (mode === 'bust' ? line.moves!.split(',').map(Number) : line.steps!.map((s) => s.move)) : null;
      if (!ref) return { index: p.index, equal: null, note: 'no replay line' };
      const n = p.moves.length;
      const firstDiff = p.moves.findIndex((m, i) => m !== ref[i]);
      return { index: p.index, equal: firstDiff < 0 && (maxCards !== undefined || n === ref.length), compared: n, firstDiff: firstDiff < 0 ? null : firstDiff };
    });
    replayCheck = { replayFile: path, assumption: 'benchmark worker 0 played decks 0-3 sequentially from a fresh memo; only those games (and only game 0 when truncated) are comparable', blitzAudit, rows };
  } else replayCheck = { skipped: true, reason: path ? `${path} not found` : 'not a smoke deck file' };
}

const { artifactSizes } = await import('./lib/artifacts');
const artifacts = await artifactSizes(engine);
const peakRssMB = memSnap().maxRssMB;
const first = memAfterGame[0];
const last = memAfterGame[memAfterGame.length - 1];
const result = {
  generatedAt: new Date().toISOString(),
  tool: 'product-audit/server/profile.ts',
  label: label || null,
  truncated: maxCards !== undefined ? `every game cut after ${maxCards} cards – VALIDATION ONLY, not a measurement` : null,
  machine: { atStart: machineAtStart, atEnd: machine() },
  engine: { name: engine.name, mode, tier: engine.meta.tier, productId: engine.meta.productId, model: engine.modelName, modelVersion: engine.modelVersion, endgameWindowCards: window, blitzAudit: mode === 'undo' ? blitzAudit : null, search: engines.searchJson(engine) },
  deckFile: { path: decksPath, name: deckFile.name, setHash: deckFile.setHash },
  games,
  start,
  startup: {
    note: 'ms since process start (performance.timeOrigin). scriptStart includes Node boot, the tsx loader and transpiling the static imports; a precompiled server would not pay the transpile.',
    scriptStartMs: round3(SCRIPT_START_MS),
    cpuBeforeScriptMs: round3(cpuMs(CPU_AT_SCRIPT_START)),
    engineModulesImportMs: round3(tImport1 - tImport0),
    modulesImportedAtMs: round3(tImport1),
    engineBuild: Object.fromEntries(Object.entries(engine.timings).map(([k, v]) => [k, round3(v)])),
    engineLoadIncludingInstrumentationMs: round3(tLoad1 - tLoad0),
    engineReadyAtMs: round3(tLoad1),
    firstDecisionDoneAtMs: firstDecisionDoneAtMs === null ? null : round3(firstDecisionDoneAtMs),
    coldFirstDecisionMs: round3(allRecords[0]?.wallMs ?? NaN),
    coldFirstSearchedDecision: searched[0] ? { ms: round3(searched[0].wallMs), game: searched[0].game, idx: searched[0].idx, rootMoves: searched[0].rootMoves } : null,
    warmMedianSearchedDecisionMs: summarize(warm.map((r) => r.wallMs)).p50,
    warmMedianSearchedSamePhaseMs: summarize(warm.filter((r) => r.phase === searched[0]?.phase && r.cardsRemaining >= (searched[0]?.cardsRemaining ?? 0) - 5).map((r) => r.wallMs)).p50,
    coldWarmNote: 'cold = the first decision with more than one root move in this process (module JIT, column-table and memo pages first touched); warm = the median of later searched decisions (all, and within 5 cards of the cold one in the same phase)',
    firstDecisionPerGameMs: gameRows.map((g) => g.firstDecisionMs),
  },
  memory: {
    note: 'rss = whole process (code, V8 heap, typed-array backing stores such as the endgame memo, native); heap* = JS heap only; external/arrayBuffers = typed arrays outside the JS heap. maxRss = peak RSS (getrusage).',
    afterImport: memAfterImport,
    afterLoad: memAfterLoad,
    afterGame: memAfterGame,
    peakRssMB,
    growthFirstToLastGame: first && last ? { rssMB: round3(last.rssMB - first.rssMB), heapUsedMB: round3(last.heapUsedMB - first.heapUsedMB), externalMB: round3(last.externalMB - first.externalMB), memoFilled: first.memoFilled !== null && last.memoFilled !== null ? last.memoFilled - first.memoFilled : null } : null,
    endgameMemo: solver ? { bytes: solver.memoBytes(), capacity: solver.memoCapacity, note: 'preallocated (fixed size, filled with -1 at construction): occupancy grows, bytes do not' } : null,
  },
  decisions: {
    count: allRecords.length,
    phaseThreshold: `endgame = cards remaining incl. the decided card ≤ ${window}`,
    all: pick(allRecords),
    byPhase: { pre: pick(allRecords.filter((r) => r.phase === 'pre')), endgame: pick(allRecords.filter((r) => r.phase === 'endgame')) },
    ponderNote: mode === 'bust' ? 'bust: chooseForSimulation runs the simulated between-card ponder (≤ 2,000,000 endgame states) INLINE before it returns; wallMinusPonderMs is the latency a server would have if it answered first and pondered afterwards (decisions stay identical only if the ponder still runs before the next card).' : 'undo: simulateBlitzGame never ponders',
  },
  perGame: gameRows,
  slowest,
  replayCheck,
  artifacts,
};
mkdirSync(dirname(resolve(out)), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2));
const all = result.decisions.all.wallMs;
console.log(
  `profile ${mode}/${engineName}: ${games} game(s), ${all.n} decisions · decision ms p50 ${all.p50} p95 ${all.p95} p99 ${all.p99} max ${all.max} · cold searched ${result.startup.coldFirstSearchedDecision?.ms ?? 'n/a'} vs warm p50 ${result.startup.warmMedianSearchedDecisionMs} · load ${round3(tLoad1 - tLoad0)} ms · RSS after load ${memAfterLoad.rssMB} MB, peak ${peakRssMB} MB · replay check ${JSON.stringify((replayCheck as { rows?: unknown }).rows ?? replayCheck)} → ${out}`,
);
