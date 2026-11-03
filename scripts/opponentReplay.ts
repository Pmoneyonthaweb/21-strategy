/**
 * OPPONENT REPLAY VERIFIER (phase 13). Replays a transcribed game – a known 52-card deck order plus the
 * column the opponent put each card in (or STAY column h, then play column c) – through the canonical
 * engine (applyCard), so a transcription taken from a screen recording is only accepted when it reproduces
 * the scores that were on the screen.
 *
 *   npx tsx scripts/opponentReplay.ts --fixture path/to/game.json [--engine] [--json out.json]
 *
 * Fixture:
 *   {
 *     "deck": "22A5T7T2934T…",                       52 ranks, A 2-9 T (T = any ten-value card)
 *     "moves": [0, 1, {"hold": 2, "col": 2}, …],  per card: column 0-3, or STAY h then play c
 *     "checkpoints": { "17": 3250, "51": 7950 }   optional: on-screen score AFTER card index k (0-based)
 *   }
 *
 * --engine also asks the production engine (optimal-6, simulation budgets – deterministic) what IT would have
 * played from the opponent's position before every card, so the two policies can be compared decision by
 * decision on the very same cards.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { optimalModel } from '../src/config/optimalEngine';
import { applyCard, createInitialState, describeMove } from '../src/engine/gameEngine';
import { recommendMove } from '../src/engine/strategyEngine';
import { OPTIMAL_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { arg } from './simulate';

type FixtureMove = number | { hold: number; col: number };
interface Fixture {
  deck: string;
  moves: FixtureMove[];
  checkpoints?: Record<string, number>;
  finalScore?: number;
  note?: string;
}

const path = arg('fixture');
if (!path) throw new Error('--fixture <file> is required');
const fx = JSON.parse(readFileSync(path, 'utf8')) as Fixture;
const withEngine = process.argv.includes('--engine');
const out = arg('json');

const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const deck = fx.deck.toUpperCase().replace(/10/g, 'T').replace(/[^A2-9T]/g, '').split('') as Rank[];
if (deck.length !== 52) throw new Error(`deck has ${deck.length} cards, expected 52`);
const counts = RANKS.map((r) => deck.filter((c) => c === r).length);
const expected = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
if (counts.some((c, i) => c !== expected[i])) console.warn(`WARNING: deck composition ${JSON.stringify(counts)} is not a standard deck ${JSON.stringify(expected)}`);

const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });

const model = optimalModel();
let state: GameState = createInitialState(GAME_RULES);
const rows: { i: number; card: Rank; move: string; engine: string | null; agree: boolean | null; events: string; score: number; busts: number; holds: number }[] = [];
let mismatches = 0;
let disagreements = 0;
let compared = 0;

for (let i = 0; i < fx.moves.length && i < 52; i++) {
  if (state.gameOver) {
    console.log(`game over after ${i} cards (out of lives)`);
    break;
  }
  const card = deck[i]!;
  const move = toMove(fx.moves[i]!);
  let engineMove: CardMove | null = null;
  if (withEngine) {
    const rec = recommendMove(state, card, { engine: 'v2', model, search: OPTIMAL_SIM_SEARCH, timeBudgetMs: 5_000 });
    engineMove = rec.move;
  }
  const res = applyCard(state, card, move, { recommendedMove: engineMove, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
  if (!res.ok) throw new Error(`card ${i + 1} (${card}) ${describeMove(move)}: ${res.error.message}`);
  state = res.state;
  const ev = res.state.actionHistory[res.state.actionHistory.length - 1]!.events
    .map((e) => (e.type === 'SCORE' ? `${e.scores.join('+')} +${e.points}${e.streakBonus ? ` streak+${e.streakBonus}` : ''}` : e.type === 'BUST' ? 'BUST' : e.type === 'HOLD' ? `STAY C${e.column + 1}` : e.type === 'PERFECT_BONUS' ? `PERFECT +${e.points}` : e.type))
    .join(' · ');
  const agree = engineMove ? JSON.stringify(engineMove) === JSON.stringify(move) : null;
  if (agree !== null) {
    compared++;
    if (!agree) disagreements++;
  }
  rows.push({ i, card, move: describeMove(move), engine: engineMove ? describeMove(engineMove) : null, agree, events: ev, score: state.currentScore, busts: state.bustsUsed, holds: state.holdsUsed });
  const cp = fx.checkpoints?.[String(i)];
  const flag = cp !== undefined && cp !== state.currentScore ? `   <-- SCREEN SAYS ${cp}` : cp !== undefined ? '   (screen ✓)' : '';
  if (cp !== undefined && cp !== state.currentScore) mismatches++;
  console.log(`${String(i + 1).padStart(2)} ${card}  ${describeMove(move).padEnd(22)}${withEngine ? (agree ? '= engine' : `engine: ${describeMove(engineMove!)}`).padEnd(28) : ''}${ev.padEnd(36)} ${String(state.currentScore).padStart(5)}${flag}`);
}

console.log(`\nfinal ${state.currentScore} · busts ${state.bustsUsed} · STAYs ${state.holdsUsed} · perfect ${state.perfectBonusAwarded} · cards ${state.cardsProcessed}`);
if (fx.finalScore !== undefined) console.log(fx.finalScore === state.currentScore ? `matches the on-screen final score ${fx.finalScore} ✓` : `DOES NOT MATCH the on-screen final score ${fx.finalScore} (off by ${state.currentScore - fx.finalScore})`);
if (fx.checkpoints) console.log(`checkpoints: ${Object.keys(fx.checkpoints).length - mismatches} of ${Object.keys(fx.checkpoints).length} match`);
if (withEngine) console.log(`engine agreed with the opponent on ${compared - disagreements} of ${compared} decisions`);
if (out) writeFileSync(out, JSON.stringify({ fixture: path, final: state.currentScore, busts: state.bustsUsed, holds: state.holdsUsed, perfect: state.perfectBonusAwarded, mismatches, disagreements, compared, rows }, null, 2));
