/**
 * DOES AN ENGINE MATCH THE OPPONENT ON HIS OWN DECKS? (phase 14)
 *
 *   npx tsx scripts/opponentMatch.ts --engines optimal,optimal@s2=150+s3=300+s4=600 [--json out.json]
 *
 * For every transcribed opponent game (sim-results/opponent/vN.json) each engine plays the SAME 52-card order from
 * the start (deterministic simulation budgets) and is also asked, from HIS position before every card, what it would
 * play. Reported per engine and deck: the engine's final score vs his, the number of his decisions it reproduces
 * (board-equivalent moves count as the same), how many of his CLEARLY-BETTER moves (sim-results/opponent/rollout-vN.json,
 * mean − 2·SE > 0) it reproduces, and the first card where it leaves his line.
 *
 * Matching his score on a deck is only meaningful together with fresh-deck results (pairedBenchmark.ts): a policy can
 * be bent to copy five games and lose on the next thousand.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { compactApply, compactFromGame, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { applyCard, createInitialState, describeMove } from '../src/engine/gameEngine';
import { chooserFor, engineSpec } from './engines';
import { arg } from './simulate';
import { LANE_RULE_COUNTERS } from '../src/engine/laneRules';
import { engineCounterSnapshot } from '../src/engine/simulator';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[]; finalScore?: number }
interface RolloutFile { divergences: { deck: number; card: number; meanDiff: number; se: number; his: string; ours: string }[] }
const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const cr = getCompactRules(GAME_RULES);
const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const boardKey = (g: GameState) => JSON.stringify([[...g.columns].map((c) => c.join('')).sort(), g.currentScore, g.currentStreak, g.holdsUsed, g.bustsUsed]);
function equivalent(state: GameState, card: Rank, a: CardMove, b: CardMove): boolean {
  if (JSON.stringify(a) === JSON.stringify(b)) return true;
  const ra = applyCard(state, card, a, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: 0 }, GAME_RULES);
  const rb = applyCard(state, card, b, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: 0 }, GAME_RULES);
  return ra.ok && rb.ok && boardKey(ra.state) === boardKey(rb.state);
}

const names = (arg('engines', 'optimal') ?? 'optimal').split(',').map((s) => s.trim()).filter(Boolean);
const out = arg('json');
const decks = [1, 2, 3, 4, 5].filter((v) => existsSync(`sim-results/opponent/v${v}.json`));
const fixtures = new Map(decks.map((v) => [v, JSON.parse(readFileSync(`sim-results/opponent/v${v}.json`, 'utf8')) as Fixture]));
/** his clearly-better decisions (from the paired rollouts), keyed "v#card" */
const clearlyBetter = new Set<string>();
for (const v of decks) {
  const p = `sim-results/opponent/rollout-v${v}.json`;
  if (!existsSync(p)) continue;
  for (const d of (JSON.parse(readFileSync(p, 'utf8')) as RolloutFile).divergences) if (d.meanDiff - 2 * d.se > 0) clearlyBetter.add(`v${d.deck}#${d.card}`);
}

interface DeckResult { deck: number; his: number; engine: number; agree: number; decisions: number; clearlyBetterReproduced: number; clearlyBetterTotal: number; firstDivergence: string | null; disagreements: string[]; ruleFires: string[] }
const results: Record<string, { decks: DeckResult[]; totalEngine: number; totalHis: number; agree: number; decisions: number; clearlyBetterReproduced: number; clearlyBetterTotal: number; ruleCounters?: Record<string, number> }> = {};

console.log(`${decks.length} opponent games · ${clearlyBetter.size} of his decisions are clearly better than production's under the paired rollouts\n`);
for (const name of names) {
  const { choose } = chooserFor(engineSpec(name));
  const rows: DeckResult[] = [];
  const countersBefore = engineCounterSnapshot();
  for (const v of decks) {
    const fx = fixtures.get(v)!;
    const deck = fx.deck.split('') as Rank[];
    const order = deck.map((c) => RANKS.indexOf(c));
    // 1. the engine plays the whole deck itself
    const s = createCompactState(GAME_RULES.columnCount);
    copyCompact(compactFromGame(createInitialState(GAME_RULES), null, GAME_RULES), s);
    for (const r of order) {
      s.deck[r]!--;
      s.n--;
      const m = choose(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    // 2. from HIS positions: does it play his move?
    let state = createInitialState(GAME_RULES);
    let agree = 0;
    let decisions = 0;
    let cbRep = 0;
    let cbTot = 0;
    let first: string | null = null;
    const dis: string[] = [];
    const fires: string[] = [];
    for (let i = 0; i < 52 && !state.gameOver; i++) {
      const card = deck[i]!;
      const his = toMove(fx.moves[i]!);
      // phase 14: which root rule (if any) changed this decision from HIS position (cleared first – a single-move root
      // never reaches the rules and would otherwise show the previous decision's rule)
      LANE_RULE_COUNTERS.lastFired = '';
      const mine = decode(choose(compactFromGame(state, card, GAME_RULES), RANKS.indexOf(card)));
      const fired = LANE_RULE_COUNTERS.lastFired;
      const same = equivalent(state, card, mine, his);
      decisions++;
      const key = `v${v}#${i + 1}`;
      if (clearlyBetter.has(key)) {
        cbTot++;
        if (same) cbRep++;
      }
      if (fired) fires.push(`#${i + 1} ${card}: rule ${fired} → engine ${describeMove(mine)} (${same ? 'agrees with him' : `his ${describeMove(his)}`}${clearlyBetter.has(key) ? ', clearly better' : ''})`);
      if (same) agree++;
      else {
        dis.push(`#${i + 1} ${card}: his ${describeMove(his)} / engine ${describeMove(mine)}${clearlyBetter.has(key) ? ' (clearly better)' : ''}${fired ? ` [rule ${fired}]` : ''}`);
        if (first === null) first = `card ${i + 1} (${card}): his ${describeMove(his)}, engine ${describeMove(mine)}`;
      }
      const res = applyCard(state, card, his, { recommendedMove: null, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
      if (!res.ok) throw new Error(`deck v${v} card ${i + 1}: ${res.error.message}`);
      state = res.state;
    }
    rows.push({ deck: v, his: fx.finalScore ?? state.currentScore, engine: s.score, agree, decisions, clearlyBetterReproduced: cbRep, clearlyBetterTotal: cbTot, firstDivergence: first, disagreements: dis, ruleFires: fires });
  }
  const totalEngine = rows.reduce((a, r) => a + r.engine, 0);
  const totalHis = rows.reduce((a, r) => a + r.his, 0);
  const agree = rows.reduce((a, r) => a + r.agree, 0);
  const decisions = rows.reduce((a, r) => a + r.decisions, 0);
  const cbRep = rows.reduce((a, r) => a + r.clearlyBetterReproduced, 0);
  const cbTot = rows.reduce((a, r) => a + r.clearlyBetterTotal, 0);
  // rule fires over BOTH passes (the engine's own five games and the 260 decisions from his positions)
  const countersAfter = engineCounterSnapshot();
  const ruleCounters = Object.fromEntries(Object.keys(countersAfter).map((k) => [k, countersAfter[k]! - (countersBefore[k] ?? 0)]));
  const anyFire = Object.values(ruleCounters).some((x) => x > 0);
  results[name] = { decks: rows, totalEngine, totalHis, agree, decisions, clearlyBetterReproduced: cbRep, clearlyBetterTotal: cbTot, ...(anyFire ? { ruleCounters } : {}) };
  console.log(`${name}`);
  console.log(`  deck   his   engine   diff   agrees   his clearly-better moves reproduced   first divergence`);
  for (const r of rows) console.log(`  v${r.deck}   ${String(r.his).padStart(6)}  ${String(r.engine).padStart(6)}  ${String(r.engine - r.his).padStart(6)}   ${String(r.agree).padStart(2)}/${r.decisions}   ${r.clearlyBetterReproduced}/${r.clearlyBetterTotal}                                   ${r.firstDivergence ?? '– (identical game)'}`);
  console.log(`  ALL   ${String(totalHis).padStart(6)}  ${String(totalEngine).padStart(6)}  ${String(totalEngine - totalHis).padStart(6)}   ${agree}/${decisions}   ${cbRep}/${cbTot}`);
  if (anyFire) {
    console.log(`  rule fires (own games + his positions): ${Object.entries(ruleCounters).filter(([, x]) => x > 0).map(([k, x]) => `${k} ${x}`).join(' · ')}`);
    for (const r of rows) for (const f of r.ruleFires) console.log(`    v${r.deck} ${f}`);
  }
  console.log('');
}
if (out) writeFileSync(out, JSON.stringify(results, null, 1));
