/**
 * SERVER-SIDE GAME CORE: plain (JSON / structured-clone safe) game state, the per-card DECISION functions that run in
 * the workers, and the APPLY / UNDO functions the main thread (and the solo reference replay) run on the state.
 *
 * bust  – decideBust = searcher.chooseForSimulation(s, r) on the position with the card removed, exactly as
 *         simulator.simulateGame calls the benchmark chooser; applyBust = simulateGame's compactApply step.
 * undo  – decideBlitz mirrors ONE iteration of blitzPlanning.simulateBlitzGame's loop for the shipping arm
 *         (peek 'none', recovery on): rootMoveList, the all-bust check, planUndoRecovery against the previous
 *         reversible position, rootValuesForSimulation, decidePeek (a no-op for peek 'none'), pickBest.
 *         `traceAudit` reproduces the extra planUndoRecovery call simulateBlitzGame makes ONLY when it records a trace
 *         (blitzRun.ts --replays, i.e. the audit's final and smoke runs) – it adds search work that fills the shared
 *         endgame memo, so it can change later decisions. applyBlitz is the loop's apply half (recovery rewrite, time
 *         model, placementReversible bookkeeping, compactApply, game-over / time-up).
 *         Equivalence with simulateBlitzGame is checked by product-audit/server/blitzEquivalence.ts.
 *
 * The in-game UNDO (undo mode) follows src/engine/session.ts gameUndo / gameUndoTarget: only the latest action, only a
 * plain placement (not a clear, not a bust, not the game-ending card). Deliberate difference, as specified for this
 * API: a second Undo directly after an Undo is REFUSED (session.ts would rewind one more plain placement – it only
 * checks `undo.depth >= 1`, not that the latest action was itself an undo). See README "Undo semantics".
 */
import { RANKS } from '../../../src/types/game';
import { F_BUST, F_CLEARS, F_T21, F_T5, F_T521, F_T777, F_WILD, RANK_STRIDE, unpackCode } from '../../../src/engine/columnTable';
import { STEP, compactApply, copyCompact, createCompactState, moveHold, moveTarget, type CompactRules, type CompactState } from '../../../src/engine/compactGame';
import { resetCompactForNewGame } from '../../../src/engine/simulator';
import { decidePeek, placementReversible, planUndoRecovery, type BlitzSimConfig } from '../../../src/engine/blitzPlanning';
import { BLITZ_TIME_MODEL, undoReplaceCostPoints } from '../../../src/config/blitzEngine';
import type { BlitzEngine, BustEngine, Engine, Mode } from './engines';

// ---------------------------------------------------------------------------------------------------------------------
// Plain state
// ---------------------------------------------------------------------------------------------------------------------

export interface Snap {
  cols: number[];
  deck: number[];
  n: number;
  holds: number;
  holdsUsed: number;
  busts: number;
  streak: number;
  score: number;
}
export function snap(s: CompactState): Snap {
  return { cols: Array.from(s.cols), deck: Array.from(s.deck), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score };
}
export function unsnap(x: Snap): CompactState {
  const s = createCompactState(x.cols.length);
  s.cols.set(x.cols);
  s.deck.fill(0);
  s.deck.set(x.deck);
  s.n = x.n;
  s.holds = x.holds;
  s.holdsUsed = x.holdsUsed;
  s.busts = x.busts;
  s.streak = x.streak;
  s.score = x.score;
  return s;
}

export type PlacementKind = 'plain' | 'clear' | 'bust' | 'terminal';

export interface GameState {
  mode: Mode;
  /** The position BEFORE the next card: the card in hand is still in `deck`. */
  s: Snap;
  over: boolean;
  /** Placements on the board now (an undone placement is subtracted, a recovery re-placement is not counted). */
  cardsPlayed: number;
  // ---- undo mode (simulateBlitzGame's bookkeeping) ----
  /** The position the last REVERSIBLE placement was decided on (its card removed from the deck). */
  prev: Snap | null;
  prevRank: number;
  prevMove: number;
  prevReversible: boolean;
  /** ASSUMED time model (BLITZ_TIME_MODEL): seconds charged so far. Not the real clock. */
  timeSec: number;
  timeUp: boolean;
  lastAction: 'none' | 'card' | 'undo';
  lastPlacement: PlacementKind | null;
  /** After an in-game Undo: the undone card, still in the player's hand (−1 otherwise). */
  cardInHand: number;
  recoveries: number;
  userUndos: number;
}

export function newGame(mode: Mode, cr: CompactRules): GameState {
  const s = createCompactState(cr.rules.columnCount);
  resetCompactForNewGame(s, cr.rules);
  return { mode, s: snap(s), over: false, cardsPlayed: 0, prev: null, prevRank: -1, prevMove: -1, prevReversible: false, timeSec: 0, timeUp: false, lastAction: 'none', lastPlacement: null, cardInHand: -1, recoveries: 0, userUndos: 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Decisions (worker side)
// ---------------------------------------------------------------------------------------------------------------------

export interface Decision {
  move: number;
  /** Undo mode: the previous card is undone and re-placed with `replaceMove` before this card is placed. */
  recovery: { replaceMove: number } | null;
  /** Undo mode: every placement busted and the previous placement was reversible (simulateBlitzGame's recoveriesConsidered). */
  recoveryConsidered: boolean;
  /** Undo mode: every move of the final move list busts (simulateBlitzGame's forced-bust classification). */
  allBust: boolean;
}

export function decide(engine: Engine, g: GameState, r: number, traceAudit: boolean): Decision {
  return engine.mode === 'bust' ? decideBust(engine, g, r) : decideBlitz(engine, g, r, traceAudit);
}

export function decideBust(engine: BustEngine, g: GameState, r: number): Decision {
  const s = unsnap(g.s);
  s.deck[r]!--;
  s.n--;
  return { move: engine.searcher.chooseForSimulation(s, r), recovery: null, recoveryConsidered: false, allBust: false };
}

/** blitzPlanning.ts's private allBust, verbatim. */
function allBust(cr: CompactRules, s: CompactState, r: number, moves: ArrayLike<number>): boolean {
  const T = cr.table;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) return false;
  }
  return true;
}

/** One iteration of simulateBlitzGame's loop body (decision half) for `cfg` = the engine's arm. */
export function decideBlitz(engine: BlitzEngine, g: GameState, r: number, traceAudit: boolean): Decision {
  const search = engine.searcher;
  const cr = search.cr;
  const cfg: BlitzSimConfig = engine.cfg;
  if (cfg.peek !== 'none') throw new Error('peek arms are not served: the server is never told the next card');
  const s = unsnap(g.s);
  s.deck[r]!--;
  s.n--;
  const buf = new Int32Array(64);
  const costPts = undoReplaceCostPoints(cfg.time);
  let k = search.rootMoveList(s, r, buf);
  let moves: Int32Array = buf.subarray(0, k);
  let recovery: Decision['recovery'] = null;
  let considered = false;
  // ---- forced bust: can undoing the previous placement avoid it? ----
  if (cfg.recovery && g.prevReversible && allBust(cr, s, r, moves)) {
    considered = true;
    const prev = unsnap(g.prev!);
    const accept = search.rootValuesForSimulation(s, r, moves);
    let acceptValue = -Infinity;
    if (accept) for (let j = 0; j < k; j++) if (accept[j]! > acceptValue) acceptValue = accept[j]!;
    const plan = acceptValue > -Infinity ? planUndoRecovery(search, prev, g.prevRank, g.prevMove, r, acceptValue, costPts) : null;
    // simulateBlitzGame with a trace: the best alternative is evaluated even when it does not pay (audit record)
    if (traceAudit && !plan) planUndoRecovery(search, prev, g.prevRank, g.prevMove, r, -Infinity, costPts);
    if (plan) {
      copyCompact(prev, s);
      compactApply(s, g.prevRank, moveHold(plan.replaceMove), moveTarget(plan.replaceMove), cr);
      s.deck[r]!--;
      s.n--;
      k = search.rootMoveList(s, r, buf);
      moves = buf.subarray(0, k);
      recovery = { replaceMove: plan.replaceMove };
    }
  }
  // ---- decide ----
  let m: number;
  if (k === 1) m = moves[0]!;
  else {
    const plain = search.rootValuesForSimulation(s, r, moves);
    if (!plain) {
      m = search.chooseForSimulation(s, r); // depth-0 fallback path (never with the production budgets)
    } else {
      // simulateBlitzGame calls decidePeek while a next card exists; for peek 'none' it returns at once
      const pd = s.n > 0 ? decidePeek(search, cr, s, r, moves, plain, cfg, search.cfg.nodeBudget) : null;
      if (pd?.peek) throw new Error('decidePeek asked for a peek under the shipping arm');
      m = moves[search.pickBest(s, r, moves, plain)]!;
    }
  }
  return { move: m, recovery, recoveryConsidered: considered, allBust: allBust(cr, s, r, moves) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Apply / undo (main thread and reference replay)
// ---------------------------------------------------------------------------------------------------------------------

export interface Outcome {
  points: number;
  basePoints: number;
  streakBonus: number;
  perfectBonus: number;
  flags: number;
  bust: boolean;
  scored: boolean;
  gameOver: boolean;
}
function captureStep(): Outcome {
  return { points: STEP.points, basePoints: STEP.basePoints, streakBonus: STEP.streakBonus, perfectBonus: STEP.perfectBonus, flags: STEP.flags, bust: STEP.bust, scored: STEP.scored, gameOver: STEP.gameOver };
}

export interface Applied {
  outcome: Outcome;
  /** Undo mode with a recovery: the re-placement of the previous card. */
  recoveryOutcome: Outcome | null;
  undoneCard: number;
  /** The card busted although a non-busting move existed in the engine's final move list. */
  avoidableBust: boolean;
}

function checkMove(m: number, nc: number): void {
  const h = moveHold(m);
  const t = moveTarget(m);
  if (!Number.isInteger(m) || t < 0 || t >= nc || h < -1 || h >= nc) throw new Error(`illegal move code ${m}`);
}

export function cardAvailable(g: GameState, r: number, cr: CompactRules): boolean {
  return Number.isInteger(r) && r >= 0 && r < cr.nr && (g.s.deck[r] ?? 0) > 0;
}

/** Apply decision `d` for card `r` to `g` (mutates g). Throws on an illegal card / move. */
export function applyDecision(g: GameState, r: number, d: Decision, cr: CompactRules): Applied {
  if (g.over) throw new Error('game over');
  if (!cardAvailable(g, r, cr)) throw new Error(`rank ${r} is not in the remaining deck`);
  const nc = cr.rules.columnCount;
  checkMove(d.move, nc);
  const s = unsnap(g.s);
  s.deck[r]!--;
  s.n--;
  if (g.mode === 'bust') {
    if (d.recovery) throw new Error('bust mode has no undo recovery');
    const hold = moveHold(d.move);
    if (hold >= 0 && (s.holds <= 0 || s.cols[hold] === 0)) throw new Error('illegal STAY');
    const tgt = moveTarget(d.move);
    const avoidable = !!(cr.table.flags[(hold === tgt ? 0 : s.cols[tgt]!) * RANK_STRIDE + r]! & F_BUST) && !allPlaysAndStaysBust(cr, s, r);
    compactApply(s, r, hold, tgt, cr);
    const outcome = captureStep();
    g.s = snap(s);
    g.cardsPlayed++;
    g.lastAction = 'card';
    g.lastPlacement = outcome.gameOver ? 'terminal' : outcome.bust ? 'bust' : outcome.scored ? 'clear' : 'plain';
    if (outcome.gameOver) g.over = true;
    return { outcome, recoveryOutcome: null, undoneCard: -1, avoidableBust: avoidable };
  }
  // ---- undo mode: simulateBlitzGame's apply half ----
  const t = BLITZ_TIME;
  let recoveryOutcome: Outcome | null = null;
  let undoneCard = -1;
  if (d.recovery) {
    if (!g.prevReversible || !g.prev) throw new Error('recovery without a reversible previous placement');
    checkMove(d.recovery.replaceMove, nc);
    copyCompact(unsnap(g.prev), s);
    compactApply(s, g.prevRank, moveHold(d.recovery.replaceMove), moveTarget(d.recovery.replaceMove), cr);
    recoveryOutcome = captureStep();
    undoneCard = g.prevRank;
    g.timeSec += t.secondsPerUndo + t.secondsPerReplace;
    g.recoveries++;
    s.deck[r]!--;
    s.n--;
  }
  g.timeSec += t.secondsPerCard;
  const hold = moveHold(d.move);
  const tgt = moveTarget(d.move);
  if (hold >= 0) throw new Error('21 Blitz has no STAY');
  const busts = s.busts;
  const willBust = (cr.table.flags[(hold === tgt ? 0 : s.cols[tgt]!) * RANK_STRIDE + r]! & F_BUST) !== 0;
  const reversible = placementReversible(cr, s.cols, r, tgt, s.n, busts) && hold < 0;
  if (reversible) {
    g.prev = snap(s);
    g.prevRank = r;
    g.prevMove = d.move;
  }
  g.prevReversible = reversible;
  compactApply(s, r, hold, tgt, cr);
  const outcome = captureStep();
  g.s = snap(s);
  g.cardsPlayed++;
  g.lastAction = 'card';
  g.cardInHand = -1;
  g.lastPlacement = outcome.gameOver ? 'terminal' : outcome.bust ? 'bust' : outcome.scored ? 'clear' : 'plain';
  if (outcome.gameOver) g.over = true;
  else if (g.timeSec >= t.limitSec) {
    g.timeUp = true;
    g.over = true;
  }
  return { outcome, recoveryOutcome, undoneCard, avoidableBust: willBust && !d.allBust };
}

function allPlaysAndStaysBust(cr: CompactRules, s: CompactState, r: number): boolean {
  const T = cr.table;
  for (let c = 0; c < s.cols.length; c++) if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) return false;
  if (s.holds <= 0) return true;
  for (let c = 0; c < s.cols.length; c++) if (s.cols[c] !== 0) return false;
  return true;
}

/** The time model the undo-mode bookkeeping charges (= BLITZ_SHIPPING_ARM.time; ASSUMED, see config/blitzEngine.ts). */
const BLITZ_TIME = BLITZ_TIME_MODEL;

export interface UndoResult {
  ok: boolean;
  reason?: string;
  cardInHand?: number;
}

/** The game's one-step Undo of the latest placement (undo mode only). Mutates g on success. */
export function gameUndo(g: GameState): UndoResult {
  if (g.mode !== 'undo') return { ok: false, reason: 'this mode has no in-game undo' };
  if (g.lastAction === 'none') return { ok: false, reason: 'nothing to undo' };
  if (g.lastAction === 'undo') return { ok: false, reason: 'refused: the game undoes one step only (the latest action was an undo)' };
  if (!g.prevReversible || !g.prev) {
    const why = g.lastPlacement === 'clear' ? 'it cleared a column' : g.lastPlacement === 'bust' ? 'it busted' : g.lastPlacement === 'terminal' ? 'it ended the game' : 'it is not a plain placement';
    return { ok: false, reason: `refused: the latest placement cannot be undone (${why})` };
  }
  const s = unsnap(g.prev);
  s.deck[g.prevRank]!++; // the undone card goes back to the player's hand
  s.n++;
  g.s = snap(s);
  g.cardInHand = g.prevRank;
  g.cardsPlayed--;
  g.lastAction = 'undo';
  g.lastPlacement = null;
  g.prevReversible = false;
  g.userUndos++;
  g.timeSec += BLITZ_TIME.secondsPerUndo;
  return { ok: true, cardInHand: g.prevRank };
}

// ---------------------------------------------------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------------------------------------------------

export function rankLabel(r: number): string {
  return RANKS[r] ?? `#${r}`;
}

/** Card from a request: rank index, or a label (A 2…9 T, 10/J/Q/K = ten-value; W = the Blitz wild black Jack). */
export function parseCard(x: unknown, cr: CompactRules): number | null {
  if (typeof x === 'number') return Number.isInteger(x) && x >= 0 && x < cr.nr ? x : null;
  if (typeof x !== 'string') return null;
  const u = x.trim().toUpperCase();
  const alias: Record<string, string> = { '10': 'T', J: 'T', Q: 'T', K: 'T', '1': 'A', WILD: 'W' };
  const label = alias[u] ?? u;
  const i = (RANKS as readonly string[]).indexOf(label);
  return i >= 0 && i < cr.nr ? i : null;
}

export function moveJson(m: number): { column: number; holdColumn: number | null } {
  const h = moveHold(m);
  return { column: moveTarget(m), holdColumn: h >= 0 ? h : null };
}

function columnView(code: number): { cards: number; total: number; soft: boolean } {
  const u = unpackCode(code);
  const soft = u.hasAce && u.hardTotal + 10 <= 21;
  return { cards: u.cardCount, total: soft ? u.hardTotal + 10 : u.hardTotal, soft };
}

export function summary(g: GameState, cr: CompactRules): Record<string, unknown> {
  const base: Record<string, unknown> = {
    columns: g.s.cols.map(columnView),
    score: g.s.score,
    busts: g.s.busts,
    livesLeft: cr.maxLives - g.s.busts,
    streak: g.s.streak,
    cardsLeft: g.s.n,
    cardsPlayed: g.cardsPlayed,
    over: g.over,
  };
  if (g.mode === 'bust') base.holdsLeft = g.s.holds;
  else {
    base.undoAvailable = !g.over && g.lastAction === 'card' && g.prevReversible;
    base.cardInHand = g.cardInHand >= 0 ? rankLabel(g.cardInHand) : null;
    base.timeSecAssumed = Math.round(g.timeSec * 10) / 10;
    base.timeUp = g.timeUp;
  }
  return base;
}

function handName(f: number): string {
  if (f & F_WILD) return 'a wild clear';
  if (f & F_T521) return 'a five-card 21';
  if (f & F_T5) return 'a five-card hand';
  if (f & F_T777) return '7-7-7';
  if (f & F_T21) return '21';
  return f & F_CLEARS ? 'a clear' : 'a hand';
}

/** One short sentence from the move's OUTCOME (never from search values of alternatives). */
export function explain(g: GameState, card: number, d: Decision, a: Applied, cr: CompactRules): string {
  const parts: string[] = [];
  if (d.recovery && a.recoveryOutcome) {
    parts.push(`Undo the previous ${rankLabel(a.undoneCard)} and put it on column ${moveTarget(d.recovery.replaceMove) + 1} instead${a.recoveryOutcome.scored ? ` (${handName(a.recoveryOutcome.flags)}, +${a.recoveryOutcome.points})` : ''}, then`);
  }
  const col = moveTarget(d.move) + 1;
  const hold = moveHold(d.move);
  if (hold >= 0) parts.push(`STAY column ${hold + 1} and`);
  const o = a.outcome;
  let main: string;
  if (o.bust) main = `${parts.length ? 'play' : 'Play'} the ${rankLabel(card)} on column ${col}: it busts${a.avoidableBust ? '' : ' (every placement busts)'}, ${Math.max(0, cr.maxLives - g.s.busts)} ${cr.maxLives - g.s.busts === 1 ? 'life' : 'lives'} left`;
  else if (o.scored) main = `${parts.length ? 'column' : 'Column'} ${col} makes ${handName(o.flags)} (+${o.basePoints + o.streakBonus})${g.s.streak >= 2 ? `, streak ${g.s.streak}` : ''}`;
  else {
    const v = columnView(g.s.cols[col - 1]!);
    main = `${parts.length ? 'play' : 'Play'} the ${rankLabel(card)} on column ${col} (now ${v.total}${v.soft ? ' soft' : ''})`;
  }
  parts.push(main);
  let sentence = parts.join(' ');
  if (o.perfectBonus > 0) sentence += `; end-of-deck award +${o.perfectBonus}`;
  if (o.gameOver) sentence += `; game over, final score ${g.s.score}`;
  else if (g.timeUp) sentence += '; time up under the assumed time model';
  return sentence.charAt(0).toUpperCase() + sentence.slice(1) + '.';
}

// ---------------------------------------------------------------------------------------------------------------------
// History, rules-only replay (session-isolation check), whole games (profiles, equivalence)
// ---------------------------------------------------------------------------------------------------------------------

export type HistoryEvent =
  | { t: 'card'; card: number; move: number; recovery: { replaceMove: number } | null; engine: string; worker?: number; score: number }
  | { t: 'undo'; ok: boolean; reason?: string; score: number };

/** Re-apply a session's recorded history from a fresh game WITHOUT any engine (rules only). */
export function replayHistory(mode: Mode, cr: CompactRules, events: readonly HistoryEvent[]): { game: GameState; scores: number[] } {
  const g = newGame(mode, cr);
  const scores: number[] = [];
  for (const e of events) {
    if (e.t === 'card') applyDecision(g, e.card, { move: e.move, recovery: e.recovery, recoveryConsidered: false, allBust: false }, cr);
    else {
      const u = gameUndo(g);
      if (u.ok !== e.ok) throw new Error(`undo outcome differs on replay (${u.ok} vs recorded ${e.ok})`);
    }
    scores.push(g.s.score);
  }
  return { game: g, scores };
}

/** Comparable fingerprint of a game state (board, deck, counters, flags). */
export function stateKey(g: GameState): string {
  const s = g.s;
  return `${s.cols.join('.')}|${s.deck.join('.')}|n${s.n}|h${s.holds}|b${s.busts}|st${s.streak}|sc${s.score}|over${g.over ? 1 : 0}|cp${g.cardsPlayed}`;
}

/** Short human state key for slow-decision listings: lanes as total/cards (s = soft), counters and the card. */
export function shortKey(g: GameState, card: number): string {
  const lanes = g.s.cols.map((c) => (c === 0 ? '-' : (() => { const v = columnView(c); return `${v.total}${v.soft ? 's' : ''}/${v.cards}`; })())).join(',');
  return `[${lanes}] card ${rankLabel(card)} n${g.s.n} b${g.s.busts} st${g.s.streak}${g.mode === 'bust' ? ` h${g.s.holds}` : ''} sc${g.s.score}`;
}
