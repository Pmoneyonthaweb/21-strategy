/**
 * ARE THE OPPONENT'S DIVERGENT MOVES BETTER IN EXPECTATION, OR DID THEY JUST WIN ON THAT DECK? (phase 13)
 *
 *   npx tsx scripts/opponentRollout.ts --rollouts 120 --policy optimal@nodes=2000 [--engine optimal] [--json out.json]
 *
 * For every decision where the opponent's move and our engine's move (from HIS position) leave DIFFERENT boards,
 * both resulting positions are played to the end of the deck under the SAME continuation policy, on the SAME
 * randomly sampled orders of the cards that were still unseen (paired, without replacement). The mean difference of
 * the final scores is a causal estimate of what his move was worth relative to ours – no value model at the leaf,
 * no knowledge of the real future order. The real future order is played too, separately, as the hindsight column.
 * Positions inside the exact-endgame window (≤ 12 cards left) are skipped: the exact solver already settles those.
 *
 * Self-check first: his real moves on the real order must reproduce his real final score through the compact
 * simulator, or the rollouts are not measuring the game the app scores.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { createRng } from '../src/engine/cards';
import { compactApply, compactFromGame, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { applyCard, createInitialState, describeMove } from '../src/engine/gameEngine';
import { chooserFor, engineSpec } from './engines';
import { arg } from './simulate';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[]; finalScore?: number }
const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const cr = getCompactRules(GAME_RULES);
const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const key = (g: GameState) => JSON.stringify([[...g.columns].map((c) => c.join('')).sort(), g.currentScore, g.currentStreak, g.holdsUsed, g.bustsUsed]);

const N = Number(arg('rollouts', '120'));
const policyName = arg('policy', 'optimal@nodes=2000')!;
const engineName = arg('engine', 'optimal')!;
const out = arg('json');
const deckList = (arg('decks', '1,2,3,4,5') ?? '1,2,3,4,5').split(',').map(Number);
const { choose: policy } = chooserFor(engineSpec(policyName));
const { choose: engine } = chooserFor(engineSpec(engineName));

/** Play `order` (rank indices) out from `from` with `choose`; returns the final score (perfect bonus included by compactApply). */
function playOut(from: CompactState, order: readonly number[], choose: (s: CompactState, r: number) => number): number {
  const s = createCompactState(GAME_RULES.columnCount);
  copyCompact(from, s);
  for (const r of order) {
    s.deck[r]!--;
    s.n--;
    const m = choose(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
  return s.score;
}

function remainingOrder(g: GameState, rng: () => number): number[] {
  const pool: number[] = [];
  for (let r = 0; r < RANKS.length; r++) for (let k = 0; k < g.remainingDeck[r]!; k++) pool.push(r);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool;
}

interface Divergence {
  deck: number; card: number; cardsLeft: number; streak: number; holdsLeft: number; board: string[];
  his: string; ours: string; hisScoresNow: boolean; oursScoresNow: boolean;
  meanDiff: number; se: number; hisWins: number; oursWins: number; ties: number; hindsightDiff: number;
}
const divergences: Divergence[] = [];
let selfChecks = 0;

for (const v of deckList) {
  const path = `sim-results/opponent/v${v}.json`;
  if (!existsSync(path)) continue;
  const fx = JSON.parse(readFileSync(path, 'utf8')) as Fixture;
  const deck = fx.deck.split('') as Rank[];
  const order = deck.map((c) => RANKS.indexOf(c));

  // self-check: his real moves, real order, compact simulator -> his real final score
  {
    const s = createCompactState(GAME_RULES.columnCount);
    copyCompact(compactFromGame(createInitialState(GAME_RULES), null, GAME_RULES), s);
    for (let i = 0; i < 52; i++) {
      const m = toMove(fx.moves[i]!);
      s.deck[order[i]!]!--;
      s.n--;
      compactApply(s, order[i]!, m.type === 'HOLD_AND_PLAY' ? m.holdColumn : -1, m.column, cr);
      if (STEP.gameOver) break;
    }
    if (fx.finalScore !== undefined && s.score !== fx.finalScore) throw new Error(`deck v${v}: compact replay gives ${s.score}, the fixture says ${fx.finalScore}`);
    selfChecks++;
  }

  let state = createInitialState(GAME_RULES);
  for (let i = 0; i < 52 && !state.gameOver; i++) {
    const card = deck[i]!;
    const his = toMove(fx.moves[i]!);
    const cardsLeft = 52 - i;
    if (cardsLeft > 12) {
      const ours = decode(engine(compactFromGame(state, card, GAME_RULES), RANKS.indexOf(card)));
      const rh = applyCard(state, card, his, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: i }, GAME_RULES);
      const ro = applyCard(state, card, ours, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: i }, GAME_RULES);
      if (rh.ok && ro.ok && key(rh.state) !== key(ro.state)) {
        const fromH = compactFromGame(rh.state, null, GAME_RULES);
        const fromO = compactFromGame(ro.state, null, GAME_RULES);
        const rng = createRng(0xbeef + v * 1000 + i);
        const diffs: number[] = [];
        let hisWins = 0, oursWins = 0, ties = 0;
        for (let k = 0; k < N; k++) {
          const future = remainingOrder(rh.state, rng); // same multiset for both lines (the placed card is gone in both)
          const a = playOut(fromH, future, policy);
          const b = playOut(fromO, future, policy);
          diffs.push(a - b);
          if (a > b) hisWins++; else if (b > a) oursWins++; else ties++;
        }
        const mean = diffs.reduce((x, y) => x + y, 0) / N;
        const sd = Math.sqrt(diffs.reduce((x, d) => x + (d - mean) ** 2, 0) / Math.max(1, N - 1));
        const real = order.slice(i + 1);
        const hindsightDiff = playOut(fromH, real, policy) - playOut(fromO, real, policy);
        const scoresNow = (g: GameState) => g.actionHistory[g.actionHistory.length - 1]!.events.some((e) => e.type === 'SCORE');
        divergences.push({
          deck: v, card: i + 1, cardsLeft, streak: state.currentStreak, holdsLeft: state.holdsRemaining, board: state.columns.map((c) => c.join('') || '·'),
          his: describeMove(his), ours: describeMove(ours), hisScoresNow: scoresNow(rh.state), oursScoresNow: scoresNow(ro.state),
          meanDiff: mean, se: sd / Math.sqrt(N), hisWins, oursWins, ties, hindsightDiff,
        });
        const d = divergences[divergences.length - 1]!;
        console.log(`v${v} #${String(i + 1).padStart(2)} ${card} left ${String(cardsLeft).padStart(2)} streak ${d.streak} holds ${d.holdsLeft} board [${d.board.join(' | ')}]  his ${d.his}${d.hisScoresNow ? ' (scores)' : ''}  vs ours ${d.ours}${d.oursScoresNow ? ' (scores)' : ''}  →  his − ours = ${mean >= 0 ? '+' : ''}${mean.toFixed(0)} ± ${d.se.toFixed(0)}  (his better in ${hisWins}, ours in ${oursWins}, tie ${ties}) · real order: ${hindsightDiff >= 0 ? '+' : ''}${hindsightDiff}`);
      }
    }
    const res = applyCard(state, card, his, { recommendedMove: null, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
    if (!res.ok) throw new Error(`deck v${v} card ${i + 1}: ${res.error.message}`);
    state = res.state;
  }
}

const total = divergences.reduce((a, d) => a + d.meanDiff, 0);
const hind = divergences.reduce((a, d) => a + d.hindsightDiff, 0);
const better = divergences.filter((d) => d.meanDiff - 2 * d.se > 0).length;
const worse = divergences.filter((d) => d.meanDiff + 2 * d.se < 0).length;
console.log(`\nself-checks passed: ${selfChecks} games · continuation policy ${policyName} · ${N} paired rollouts per divergence`);
console.log(`${divergences.length} real divergences with more than 12 cards left · Σ expected (his − ours) = ${total >= 0 ? '+' : ''}${total.toFixed(0)} points over ${selfChecks} games · Σ on the real orders = ${hind >= 0 ? '+' : ''}${hind}`);
console.log(`his move clearly better (mean − 2·SE > 0): ${better} · ours clearly better: ${worse} · indistinguishable: ${divergences.length - better - worse}`);
if (out) writeFileSync(out, JSON.stringify({ policy: policyName, engine: engineName, rollouts: N, divergences, total, hindsight: hind }, null, 1));
