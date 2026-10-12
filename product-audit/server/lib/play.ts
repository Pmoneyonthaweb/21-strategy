/**
 * Whole games through the SERVER step functions (decide → apply), with optional per-decision measurement.
 * Used by profile.ts / footprint.ts and by blitzEquivalence.ts, which compares the result with simulateBlitzGame.
 */
import { performance } from 'node:perf_hooks';
import { F_WILD } from '../../../src/engine/columnTable';
import { PONDER, endgameWindow, type Engine } from './engines';
import { applyDecision, decide, newGame, shortKey, unsnap, type GameState, type Snap } from './game';
import { cpuMs, threadCpu } from './util';

export interface DecisionRecord {
  game: number;
  /** 0-based card index in the deck. */
  idx: number;
  card: number;
  /** Cards remaining INCLUDING the card being decided (the exact endgame runs when this is ≤ the engine's window). */
  cardsRemaining: number;
  phase: 'pre' | 'endgame';
  /** Distinct root moves the engine considers (1 = forced / empty board: no search runs). */
  rootMoves: number;
  wallMs: number;
  /** process.cpuUsage delta (all threads of the process: JS thread + GC helpers). */
  cpuMs: number;
  /** process.threadCpuUsage delta (the JS thread only). */
  threadCpuMs: number;
  /** Part of wallMs spent in the simulated between-card ponder (bust engines; 0 for undo mode). */
  ponderMs: number;
  move: number;
  recovered: boolean;
  key: string;
  before: Snap;
}

export interface GameStats {
  score: number;
  cardsProcessed: number;
  busts: number;
  recoveries: number;
  recoveriesConsidered: number;
  forcedBusts: number;
  avoidableBusts: number;
  clears: number;
  wildClears: number;
  longestStreak: number;
  ptsHands: number;
  ptsStreak: number;
  ptsTerminal: number;
  timeSec: number;
  timeUp: boolean;
  completed: boolean;
  perfect: boolean;
  noBust: boolean;
}

export interface PlayedGame {
  game: GameState;
  moves: number[];
  recovered: boolean[];
  cards: number[];
  stats: GameStats;
  records: DecisionRecord[];
}

const ROOT_BUF = new Int32Array(64);
/** Root move count of the position (outside the timed region; rootMoveList is a pure enumeration). */
function rootMoveCount(engine: Engine, g: GameState, r: number): number {
  const s = unsnap(g.s);
  s.deck[r]!--;
  s.n--;
  return engine.searcher.rootMoveList(s, r, ROOT_BUF);
}

export function playDeck(engine: Engine, ranks: readonly number[], opts: { traceAudit: boolean; maxCards?: number; measure?: boolean; gameIndex?: number }): PlayedGame {
  const cr = engine.cr;
  const g = newGame(engine.mode, cr);
  const window = endgameWindow(engine);
  const moves: number[] = [];
  const recovered: boolean[] = [];
  const cards: number[] = [];
  const records: DecisionRecord[] = [];
  const st: GameStats = { score: 0, cardsProcessed: 0, busts: 0, recoveries: 0, recoveriesConsidered: 0, forcedBusts: 0, avoidableBusts: 0, clears: 0, wildClears: 0, longestStreak: 0, ptsHands: 0, ptsStreak: 0, ptsTerminal: 0, timeSec: 0, timeUp: false, completed: false, perfect: false, noBust: false };
  const limit = Math.min(ranks.length, opts.maxCards ?? ranks.length);
  for (let i = 0; i < limit && !g.over; i++) {
    const r = ranks[i]!;
    const before: Snap = opts.measure ? { ...g.s, cols: [...g.s.cols], deck: [...g.s.deck] } : g.s;
    const remaining = g.s.n;
    const key = opts.measure ? shortKey(g, r) : '';
    const rootMoves = opts.measure ? rootMoveCount(engine, g, r) : 0;
    const p0 = PONDER.ms;
    const c0 = process.cpuUsage();
    const tc0 = threadCpu();
    const t0 = performance.now();
    const d = decide(engine, g, r, opts.traceAudit);
    const wall = performance.now() - t0;
    const tc = cpuMs(process.threadCpuUsage(tc0));
    const c = cpuMs(process.cpuUsage(c0));
    const pm = PONDER.ms - p0;
    const a = applyDecision(g, r, d, cr);
    moves.push(d.move);
    recovered.push(d.recovery !== null);
    cards.push(r);
    if (d.recoveryConsidered) st.recoveriesConsidered++;
    if (a.outcome.bust) {
      if (a.avoidableBust) st.avoidableBusts++;
      else st.forcedBusts++;
    }
    for (const o of [a.recoveryOutcome, a.outcome]) {
      if (!o) continue;
      st.ptsHands += o.basePoints;
      st.ptsStreak += o.streakBonus;
      st.ptsTerminal += o.perfectBonus;
      if (o.scored) {
        st.clears++;
        if (o.flags & F_WILD) st.wildClears++;
      }
    }
    if (g.s.streak > st.longestStreak) st.longestStreak = g.s.streak;
    st.cardsProcessed = i + 1;
    if (opts.measure) {
      records.push({ game: opts.gameIndex ?? 0, idx: i, card: r, cardsRemaining: remaining, phase: remaining <= window ? 'endgame' : 'pre', rootMoves, wallMs: wall, cpuMs: c, threadCpuMs: tc, ponderMs: pm, move: d.move, recovered: d.recovery !== null, key, before });
    }
  }
  st.score = g.s.score;
  st.busts = g.s.busts;
  st.recoveries = g.recoveries;
  st.timeSec = g.timeSec;
  st.timeUp = g.timeUp;
  st.completed = st.cardsProcessed === ranks.length && g.s.busts < cr.maxLives && !g.timeUp;
  st.perfect = engine.mode === 'undo' ? st.completed && g.s.cols.every((c) => c === 0) : st.completed && g.s.busts === 0;
  st.noBust = st.completed && g.s.busts === 0;
  return { game: g, moves, recovered, cards, stats: st, records };
}

