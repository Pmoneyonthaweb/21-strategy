/**
 * PHASE 15, line 3 – how expensive is a COLD exact solve of a real 12- / 13-card position, and what do the solver's
 * reductions do to it?
 *
 *   1. positions from PRODUCTION self-play on TRAIN decks (never a validation deck):
 *        npx tsx scripts/p15EndgameStates.ts --make sim-results/opponent/p15-eg13-positions.json --cards 13,12 --count 20 --start 300000
 *      One position per game and card count: the state with `cards` cards still in the deck, BEFORE the next card is
 *      revealed – exactly the position the worker / the simulation's idle pre-solve solves (stateValue).
 *
 *   2. cold solves of those positions under a solver variant (fresh memo per position; partitions warm = as in the app):
 *        npx tsx scripts/p15EndgameStates.ts --load <positions.json> --cards 13 --memo 20 --low 5 --out <file.jsonl> [--from 0 --to 20] [--cap-ms 180000]
 *      Shardable (--from/--to, one process per range) and resumable (positions already in --out are skipped). Every
 *      row carries the command line, the variant and the position's provenance (deck set, index, cards).
 *
 * Variant knobs = EndgameSolver constructor options: --memo <log2>, --low <lowLevels>, --small <smallLevels>,
 * --smalllog2 <log2>, --multiset 0|1 (phase-15 multiset-aware lane partitions), --streak 0|1 (phase-15 streak → 0 when
 * no card left can score on the board). Both research options are exact (scripts/p15VerifyReduction.ts).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { compactApply, createCompactState, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';

export interface P15Position {
  set: 'TRAIN';
  deckIndex: number;
  /** cards still in the deck (before the next card is revealed) */
  cards: number;
  cols: number[];
  deck: number[];
  holds: number;
  busts: number;
  streak: number;
  score: number;
  engine: string;
}

const make = arg('make');
const load = arg('load');
const commandLine = process.argv.slice(1).join(' ');

if (make) {
  const cardCounts = (arg('cards', '13,12') ?? '13,12').split(',').map(Number);
  const count = Number(arg('count', '20'));
  const start = Number(arg('start', '300000'));
  const engineName = arg('engine', 'optimal')!;
  const { choose, ctx } = chooserFor(engineSpec(engineName));
  const s = createCompactState(REAL_RULES.columnCount);
  const out: P15Position[] = [];
  const stopAt = Math.min(...cardCounts);
  let games = 0;
  for (let g = 0; out.filter((p) => p.cards === stopAt).length < count; g++) {
    const deckIndex = start + g;
    const order = deckOf(DECK_SETS.TRAIN.seed, deckIndex);
    resetCompactForNewGame(s, REAL_RULES);
    games++;
    let over = false;
    for (let i = 0; i < order.length && !over; i++) {
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      const m = choose(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), ctx.cr);
      over = STEP.gameOver;
      if (!over && cardCounts.includes(s.n)) out.push({ set: 'TRAIN', deckIndex, cards: s.n, cols: Array.from(s.cols), deck: Array.from(s.deck), holds: s.holds, busts: s.busts, streak: s.streak, score: s.score, engine: engineName });
      if (s.n <= stopAt) break;
    }
  }
  mkdirSync(dirname(make), { recursive: true });
  writeFileSync(make, JSON.stringify({ commandLine, engine: engineName, set: 'TRAIN', startIndex: start, games, cards: cardCounts, positions: out }, null, 1));
  console.log(`saved ${out.length} positions (${cardCounts.map((c) => `${out.filter((p) => p.cards === c).length} with ${c} cards`).join(', ')}) from ${games} TRAIN games ${start}…${start + games - 1} → ${make}`);
} else {
  if (!load) throw new Error('--make <file> or --load <file>');
  const file = JSON.parse(readFileSync(load, 'utf8')) as { positions: P15Position[] };
  const cards = Number(arg('cards', '13'));
  const all = file.positions.filter((p) => p.cards === cards);
  const from = Number(arg('from', '0'));
  const to = Number(arg('to', String(all.length)));
  const capMs = Number(arg('cap-ms', '180000'));
  const outPath = arg('out');
  const variant = {
    memoSizeLog2: Number(arg('memo', '20')),
    lowLevels: Number(arg('low', '5')),
    smallLevels: Number(arg('small', '3')),
    smallMemoLog2: Number(arg('smalllog2', '18')),
    multisetPartition: Number(arg('multiset', '0')) > 0,
    streakByBoard: Number(arg('streak', '0')) > 0,
  };
  const label = arg('label', `memo${variant.memoSizeLog2}-low${variant.lowLevels}-small${variant.smallLevels}@${variant.smallMemoLog2}${variant.multisetPartition ? '-ms' : ''}${variant.streakByBoard ? '-sb' : ''}`)!;
  const done = new Set<string>();
  if (outPath && existsSync(outPath)) for (const line of readFileSync(outPath, 'utf8').split('\n')) if (line.trim()) { const row = JSON.parse(line) as { key: string }; done.add(row.key); }
  const cr = chooserFor(engineSpec('optimal')).ctx.cr;
  const solver = new EndgameSolver(cr, variant as ConstructorParameters<typeof EndgameSolver>[1]);
  console.log(`cold solves · ${cards} cards · positions ${from}…${to - 1} of ${all.length} · variant ${label} · memo ${(solver.memoBytes() / 1048576).toFixed(0)} MB · cap ${capMs} ms`);
  const s = createCompactState(REAL_RULES.columnCount);
  const setPos = (p: P15Position, st: CompactState) => {
    st.cols.set(p.cols);
    st.deck.set(p.deck);
    st.n = p.deck.reduce((a, b) => a + b, 0);
    st.holds = p.holds;
    st.holdsUsed = REAL_RULES.maxHolds - p.holds;
    st.busts = p.busts;
    st.streak = p.streak;
    st.score = p.score;
  };
  for (let i = from; i < to && i < all.length; i++) {
    const p = all[i]!;
    const key = `${p.set}:${p.deckIndex}:${p.cards}`;
    if (done.has(key)) { console.log(`  #${i} ${key} already measured`); continue; }
    setPos(p, s);
    if (s.n !== cards) throw new Error(`position ${key}: deck holds ${s.n} cards, expected ${cards}`);
    // pass 1: cold memo, partitions possibly cold too (the app's partitions are warm after the first game)
    solver.clearMemo();
    const before = Float64Array.from(solver.expandedByLevel);
    const t0 = performance.now();
    const v1 = solver.stateValue(s, t0 + capMs, Infinity);
    const ms1 = performance.now() - t0;
    const priv = solver as unknown as { expanded: number; lookups: number; hits: number };
    const expanded1 = priv.expanded;
    const levels: Record<number, number> = {};
    for (let n = 0; n < solver.expandedByLevel.length; n++) { const d = solver.expandedByLevel[n]! - before[n]!; if (d > 0) levels[n] = d; }
    const complete1 = v1 === v1;
    // pass 2: cold memo again, partitions warm – the steady state of the worker / the simulation
    let ms2 = NaN;
    let expanded2 = NaN;
    let v2 = NaN;
    let filled = NaN;
    if (complete1) {
      solver.clearMemo();
      const t1 = performance.now();
      v2 = solver.stateValue(s, t1 + capMs, Infinity);
      ms2 = performance.now() - t1;
      expanded2 = priv.expanded;
      filled = solver.memoFilled();
      if (v2 === v2 && v2 !== v1) throw new Error(`position ${key}: pass 1 value ${v1} != pass 2 value ${v2}`);
    }
    const row = {
      key, set: p.set, deckIndex: p.deckIndex, cards, variant: label, options: variant, commandLine,
      cols: p.cols, deck: p.deck, holds: p.holds, busts: p.busts, streak: p.streak,
      complete: complete1, value: complete1 ? v1 : null,
      pass1: { ms: Math.round(ms1), expanded: expanded1, lookups: priv.lookups, hits: priv.hits, byLevel: levels },
      pass2: complete1 ? { ms: Math.round(ms2), expanded: expanded2, memoFilled: filled } : null,
      memoBytes: solver.memoBytes(),
    };
    if (outPath) { mkdirSync(dirname(outPath), { recursive: true }); appendFileSync(outPath, JSON.stringify(row) + '\n'); }
    console.log(`  #${i} deck ${p.deckIndex} cols [${p.cols.join(',')}] deck [${p.deck.join(',')}] h${p.holds} b${p.busts} s${p.streak} → ${complete1 ? `value ${v1.toFixed(1)} · ${expanded1.toLocaleString('en-US')} states · ${ms1.toFixed(0)} ms (warm partitions: ${expanded2.toLocaleString('en-US')} states · ${ms2.toFixed(0)} ms, memo filled ${filled.toLocaleString('en-US')})` : `NOT SOLVED within ${capMs} ms (${expanded1.toLocaleString('en-US')} states)`}`);
    console.log(`      by level: ${Object.entries(levels).sort((a, b) => Number(b[0]) - Number(a[0])).map(([n, c]) => `${n}:${Math.round(c).toLocaleString('en-US')}`).join(' ')}`);
  }
}
