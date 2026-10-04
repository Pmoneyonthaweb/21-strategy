/**
 * OPPONENT vs OUR ENGINE, same deck, decision by decision (phase 13).
 *
 *   npx tsx scripts/opponentCompare.ts --v 1            one deck: side-by-side replay + engine evaluation of HIS moves
 *   npx tsx scripts/opponentCompare.ts --all            summary over every deck that has both fixtures
 *   add --json sim-results/opponent/compare-v1.json     to keep the per-decision rows for later fitting
 *
 * Inputs (sim-results/opponent/): vN.json = the opponent's transcribed moves, ours-vN.json = what our engine played
 * on the same deck (converted from the app's replay). Both go through the canonical engine, so every number here is
 * a real game score, not a reading off a screenshot.
 *
 * What is measured per decision of HIS game:
 *   · could the card score somewhere? did he score it? did he STAY? what was the streak before/after;
 *   · what OUR engine would have played from HIS position (optimal-6, deterministic simulation budget), the engine's
 *     estimated value of his move vs its own best ("regret under our model" – positive = our model thinks he lost
 *     points, which is also where our model may be wrong, because he out-scores us);
 *   · lane shape after his move: lanes one ten away from 21 ("ten-catchers"), lanes one card from a safe five-card
 *     clear, empty lanes, and the number of remaining cards that would score next.
 * And for the last 12 cards of BOTH games: the exact endgame solver's verdict on every move (exact regret).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { ActionRecord, CardMove, GameState, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { optimalModel } from '../src/config/optimalEngine';
import { applyCard, createInitialState, describeMove } from '../src/engine/gameEngine';
import { recommendMove } from '../src/engine/strategyEngine';
import { OPTIMAL_ENDGAME_CARDS, OPTIMAL_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { oracleCheck } from '../src/engine/replayOracle';
import { summarizeColumn } from '../src/engine/handEvaluator';
import { arg } from './simulate';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[]; finalScore?: number; note?: string }

const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const VALUE: Record<Rank, number> = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10, W: 0 };
const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const sameMove = (a: CardMove, b: CardMove) => JSON.stringify(a) === JSON.stringify(b);

interface Row {
  i: number;
  card: Rank;
  streakBefore: number;
  couldScore: boolean;
  scoringLanes: number;
  move: string;
  scored: boolean;
  stay: boolean;
  bust: boolean;
  scoreAfter: number;
  streakAfter: number;
  engineMove: string;
  agree: boolean;
  hisValue: number | null;
  bestValue: number | null;
  regret: number | null;
  tenCatchersAfter: number;
  fiveReadyAfter: number;
  emptyAfter: number;
  outsAfter: number;
}

function laneShape(state: GameState): { tenCatchers: number; fiveReady: number; empty: number; outs: number } {
  let tenCatchers = 0;
  let fiveReady = 0;
  let empty = 0;
  const outRanks = new Set<Rank>();
  for (const col of state.columns) {
    if (col.length === 0) {
      empty++;
      continue;
    }
    const s = summarizeColumn(col);
    const hard = s.hardTotal;
    // a T completes 21 exactly
    if (hard === 11 || (s.hasAce && hard === 1)) tenCatchers++;
    // 4 cards and any card is safe (hard ≤ 11): the next card is a five-card clear
    if (col.length === 4 && hard <= 11) fiveReady++;
    for (const r of RANKS) {
      if (state.remainingDeck[RANKS.indexOf(r)]! === 0) continue;
      const v = VALUE[r];
      const makes21 = hard + v === 21 || (s.hasAce && hard + v + 10 === 21) || (r === 'A' && hard + 11 === 21);
      const fiveSafe = col.length === 4 && hard + v <= 21;
      const sevens = col.length === 2 && col.every((c) => c === '7') && r === '7';
      if (makes21 || fiveSafe || sevens) outRanks.add(r);
    }
  }
  let outs = 0;
  for (const r of outRanks) outs += state.remainingDeck[RANKS.indexOf(r)]!;
  return { tenCatchers, fiveReady, empty, outs };
}

function scoringLanesFor(state: GameState, card: Rank): number {
  let n = 0;
  for (let c = 0; c < state.columns.length; c++) {
    const res = applyCard(state, card, { type: 'PLAY', column: c }, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: 0 }, GAME_RULES);
    if (res.ok && res.state.actionHistory[res.state.actionHistory.length - 1]!.events.some((e) => e.type === 'SCORE')) n++;
  }
  return n;
}

function replay(fx: Fixture, evaluate: boolean, model: ReturnType<typeof optimalModel>): { rows: Row[]; final: GameState } {
  const deck = fx.deck.toUpperCase().replace(/[^A2-9T]/g, '').split('') as Rank[];
  let state = createInitialState(GAME_RULES);
  const rows: Row[] = [];
  for (let i = 0; i < fx.moves.length && i < 52 && !state.gameOver; i++) {
    const card = deck[i]!;
    const move = toMove(fx.moves[i]!);
    let engineMove: CardMove = move;
    let hisValue: number | null = null;
    let bestValue: number | null = null;
    if (evaluate) {
      const rec = recommendMove(state, card, { engine: 'v2', model, search: EVAL_SEARCH, timeBudgetMs: 600_000 });
      engineMove = rec.move;
      bestValue = rec.alternatives[0]?.value ?? rec.value;
      hisValue = rec.alternatives.find((a) => sameMove(a.move, move))?.value ?? null;
    }
    const scoringLanes = scoringLanesFor(state, card);
    const res = applyCard(state, card, move, { recommendedMove: engineMove, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
    if (!res.ok) throw new Error(`card ${i + 1} ${card} ${describeMove(move)}: ${res.error.message}`);
    const before = state;
    state = res.state;
    const events = state.actionHistory[state.actionHistory.length - 1]!.events;
    const shape = laneShape(state);
    rows.push({
      i,
      card,
      streakBefore: before.currentStreak,
      couldScore: scoringLanes > 0,
      scoringLanes,
      move: describeMove(move),
      scored: events.some((e) => e.type === 'SCORE'),
      stay: move.type === 'HOLD_AND_PLAY',
      bust: events.some((e) => e.type === 'BUST'),
      scoreAfter: state.currentScore,
      streakAfter: state.currentStreak,
      engineMove: describeMove(engineMove),
      agree: sameMove(engineMove, move),
      hisValue,
      bestValue,
      regret: hisValue !== null && bestValue !== null ? bestValue - hisValue : null,
      tenCatchersAfter: shape.tenCatchers,
      fiveReadyAfter: shape.fiveReady,
      emptyAfter: shape.empty,
      outsAfter: shape.outs,
    });
  }
  return { rows, final: state };
}

function summarise(label: string, rows: Row[], final: GameState) {
  const scoring = rows.filter((r) => r.scored);
  const delays = rows.filter((r) => r.couldScore && !r.scored && !r.bust);
  const chains: number[] = [];
  let run = 0;
  for (const r of rows) {
    if (r.scored) run++;
    else {
      if (run > 0) chains.push(run);
      run = 0;
    }
  }
  if (run > 0) chains.push(run);
  const stays = rows.filter((r) => r.stay).map((r) => r.i + 1);
  const busts = rows.filter((r) => r.bust).map((r) => r.i + 1);
  const streakPts = final.tally.streakBonusPoints;
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const evaluated = rows.filter((r) => r.regret !== null);
  console.log(`  ${label.padEnd(12)} final ${String(final.currentScore).padStart(6)} · scoring cards ${scoring.length} · streak pts ${streakPts} · chains ${JSON.stringify(chains)} (2+: ${chains.filter((c) => c >= 2).length}, 3+: ${chains.filter((c) => c >= 3).length}, 4: ${chains.filter((c) => c >= 4).length})`);
  console.log(`  ${''.padEnd(12)} passed up a score ${delays.length}× (cards ${delays.map((d) => d.i + 1).join(',') || '–'}) · STAY at card ${stays.join(',') || '–'} · busts at ${busts.join(',') || '–'} · avg ten-catchers after move ${avg(rows.map((r) => r.tenCatchersAfter)).toFixed(2)} · avg outs ${avg(rows.map((r) => r.outsAfter)).toFixed(1)}`);
  if (evaluated.length) {
    const agree = evaluated.filter((r) => r.agree).length;
    const regretSum = evaluated.reduce((a, r) => a + (r.regret ?? 0), 0);
    const big = evaluated.filter((r) => (r.regret ?? 0) >= 100);
    console.log(`  ${''.padEnd(12)} our engine agrees on ${agree}/${evaluated.length} decisions · Σ regret under our model ${regretSum.toFixed(0)} · decisions our model dislikes by ≥100: ${big.map((r) => `#${r.i + 1}(${r.card}:${r.move}=${r.regret!.toFixed(0)})`).join(' ') || 'none'}`);
  }
}

function exactEndgame(label: string, history: readonly ActionRecord[]) {
  const oc = oracleCheck(history, { maxCards: OPTIMAL_ENDGAME_CARDS, budgetMs: 20_000, rules: GAME_RULES });
  const rows = oc.rows.filter((r) => r.bestValue !== null && r.actualValue !== null);
  const loss = rows.reduce((a, r) => a + ((r.bestValue as number) - (r.actualValue as number)), 0);
  const worst = rows.filter((r) => (r.bestValue as number) - (r.actualValue as number) >= 50).map((r) => `#${r.cardNumber}(${r.card}: played ${describeMove(r.actual)}, best ${describeMove(r.best)}, −${((r.bestValue as number) - (r.actualValue as number)).toFixed(0)})`);
  console.log(`  ${label.padEnd(12)} EXACT last ${OPTIMAL_ENDGAME_CARDS} cards: ${oc.analysed} decisions solved, ${oc.skipped} skipped · points left on the table vs the provably best line: ${loss.toFixed(0)}${worst.length ? ' · ' + worst.join(' ') : ''}`);
}

const model = optimalModel();
const NODES = Number(arg('nodes', String(OPTIMAL_SIM_SEARCH.nodeBudget)));
const EVAL_SEARCH = { ...OPTIMAL_SIM_SEARCH, nodeBudget: NODES, endgame: { ...OPTIMAL_SIM_SEARCH.endgame!, maxExpanded: Infinity, ponderExpanded: 0 } };
const EVAL_OURS = process.argv.includes('--evalOurs');
const vs = arg('all') !== undefined || process.argv.includes('--all') ? [1, 2, 3, 4, 5] : [Number(arg('v', '1'))];
const out = arg('json');
const all: Record<string, unknown> = {};

for (const v of vs) {
  const hisPath = arg('his') ?? `sim-results/opponent/v${v}.json`;
  const ourPath = arg('ours') ?? `sim-results/opponent/ours-v${v}.json`;
  if (!existsSync(hisPath) || !existsSync(ourPath)) {
    console.log(`deck v${v}: missing ${!existsSync(hisPath) ? hisPath : ourPath}`);
    continue;
  }
  const his = JSON.parse(readFileSync(hisPath, 'utf8')) as Fixture;
  const ours = JSON.parse(readFileSync(ourPath, 'utf8')) as Fixture;
  if (his.deck.toUpperCase() !== ours.deck.toUpperCase()) console.log(`WARNING deck v${v}: the two fixtures have different deck orders`);
  console.log(`\n=== deck v${v} ===`);
  const H = replay(his, true, model);
  const O = replay(ours, EVAL_OURS, model);
  summarise('opponent', H.rows, H.final);
  summarise('our engine', O.rows, O.final);
  exactEndgame('opponent', H.final.actionHistory);
  exactEndgame('our engine', O.final.actionHistory);
  // first divergence and a side-by-side of the moves
  const n = Math.min(H.rows.length, O.rows.length);
  let firstDiff = -1;
  for (let i = 0; i < n; i++) if (H.rows[i]!.move !== O.rows[i]!.move) { firstDiff = i; break; }
  console.log(`  first different move: card ${firstDiff + 1}`);
  if (vs.length === 1) {
    console.log('\n   #  card  opponent                 (ours)                    scoreHis scoreOurs  streakHis  engine@his-state        regret  10-catchers outs');
    for (let i = 0; i < n; i++) {
      const h = H.rows[i]!;
      const o = O.rows[i]!;
      const diff = h.move !== o.move ? '*' : ' ';
      console.log(`  ${String(i + 1).padStart(2)}${diff} ${h.card}    ${h.move.padEnd(24)} ${('(' + o.move + ')').padEnd(26)}${String(h.scoreAfter).padStart(6)}   ${String(o.scoreAfter).padStart(6)}     ${h.streakAfter}       ${(h.agree ? '= same' : h.engineMove).padEnd(22)} ${h.regret === null ? '' : h.regret.toFixed(0).padStart(6)}      ${h.tenCatchersAfter}      ${h.outsAfter}`);
    }
  }
  all[`v${v}`] = { his: { rows: H.rows, final: H.final.currentScore, streakPts: H.final.tally.streakBonusPoints }, ours: { rows: O.rows, final: O.final.currentScore, streakPts: O.final.tally.streakBonusPoints }, firstDiff };
}
if (out) writeFileSync(out, JSON.stringify(all, null, 1));
