/**
 * COMBINED FOOTPRINT: all four engines (bust: Latest `optimal`, Experimental `optimal@m=maze-lin-v1c`, Last Gen
 * `optimal6`; undo: `blitz`) loaded in ONE process, as a single server process (or one pool worker) would hold them.
 * Reports memory after the imports, after each engine load, after one game per engine, the endgame solvers actually
 * allocated (Latest and Experimental share one: same rules, penalty, safe-only flag and target → endgameSolverFor key),
 * and peak RSS.
 *
 *   npx tsx product-audit/server/footprint.ts [--engines optimal,optimal@m=maze-lin-v1c,optimal6,blitz] [--games 1]
 *       [--deck-index 0] [--max-cards <n> (VALIDATION ONLY)] [--out product-audit/server/results/footprint.json]
 */
const SCRIPT_START_MS = performance.now();

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { arg, loadDecks, machine, memSnap, numArg, round3 } from './lib/util';

const engineList = (arg('engines', 'optimal,optimal@m=maze-lin-v1c,optimal6,blitz') ?? '').split(',').filter(Boolean);
const games = numArg('games', 1);
const deckIndex = numArg('deck-index', 0);
const maxCards = arg('max-cards') !== undefined ? numArg('max-cards', 52) : undefined;
const label = arg('label', '');
const out = arg('out', 'product-audit/server/results/footprint.json')!;
const bustDecks = loadDecks(arg('bust-decks', 'product-audit/decks/bust-smoke-25.json')!, 'bust');
const undoDecks = loadDecks(arg('undo-decks', 'product-audit/decks/undo-smoke-25.json')!, 'undo');

const t0 = performance.now();
const engines = await import('./lib/engines');
const { playDeck } = await import('./lib/play');
const memAfterImport = { atMs: round3(performance.now()), importMs: round3(performance.now() - t0), ...memSnap() };

const loaded: { name: string; ms: number; memAfter: ReturnType<typeof memSnap> }[] = [];
const built: ReturnType<typeof engines.createEngine>[] = [];
for (const name of engineList) {
  if (!engines.isEngineName(name)) throw new Error(`unknown engine ${name}`);
  const t = performance.now();
  const e = engines.createEngine(name);
  built.push(e);
  loaded.push({ name, ms: round3(performance.now() - t), memAfter: memSnap() });
}
const memAfterAllLoaded = memSnap();
const solvers = new Map<object, string[]>();
for (const e of built) {
  const s = engines.endgameSolverOf(e.searcher);
  if (s) solvers.set(s, [...(solvers.get(s) ?? []), e.name]);
}

const gameRows: Record<string, unknown>[] = [];
for (const e of built) {
  for (let g = 0; g < games; g++) {
    const file = e.mode === 'bust' ? bustDecks : undoDecks;
    const deck = file.decks[deckIndex + g]!;
    const t = performance.now();
    const p = playDeck(e, deck.ranks, { traceAudit: true, maxCards });
    gameRows.push({ engine: e.name, deck: deck.id, score: p.stats.score, cards: p.stats.cardsProcessed, wallMs: round3(performance.now() - t), memAfter: memSnap() });
    console.error(`[footprint] ${e.name} ${deck.id}: score ${p.stats.score}, ${p.stats.cardsProcessed} cards, ${((performance.now() - t) / 1000).toFixed(2)} s`);
  }
}
const final = memSnap();
const result = {
  generatedAt: new Date().toISOString(),
  tool: 'product-audit/server/footprint.ts',
  label: label || null,
  truncated: maxCards !== undefined ? `every game cut after ${maxCards} cards – VALIDATION ONLY (the endgame memo and the ponder are not exercised)` : null,
  machine: machine(),
  scriptStartMs: round3(SCRIPT_START_MS),
  engines: engineList,
  memory: {
    note: 'rss = whole process; heapUsed = JS heap; external/arrayBuffers = typed arrays (endgame memos: 32 MiB each, preallocated)',
    afterImport: memAfterImport,
    afterEachLoad: loaded,
    afterAllLoaded: memAfterAllLoaded,
    afterGames: gameRows,
    final,
    peakRssMB: final.maxRssMB,
    loadDeltaRssMB: round3(memAfterAllLoaded.rssMB - memAfterImport.rssMB),
    gamesDeltaRssMB: round3(final.rssMB - memAfterAllLoaded.rssMB),
  },
  endgameSolvers: [...solvers.entries()].map(([s, names]) => ({ sharedBy: names, memoBytes: (s as { memoBytes(): number }).memoBytes(), memoFilled: (s as { memoFilled(): number }).memoFilled() })),
};
mkdirSync(dirname(resolve(out)), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2));
console.log(`footprint ${engineList.join('+')}: RSS after import ${memAfterImport.rssMB} MB, after loading all ${memAfterAllLoaded.rssMB} MB, after ${games} game(s) each ${final.rssMB} MB, peak ${final.maxRssMB} MB, JS heap ${final.heapUsedMB} MB, ${solvers.size} endgame solver(s)${maxCards !== undefined ? ` [TRUNCATED to ${maxCards} cards: validation only]` : ''} → ${out}`);
