/**
 * ROOT-GAP / SEARCH-EFFORT CHECK for leaf-value knobs (phase 14).
 *
 *   npx tsx scripts/p14RootEffort.ts --engines optimal,optimal@four=200,optimal@four=200+gapscale=1.3
 *
 * The root thresholds (easyGap 300, closeGap 100, rootPruneMargin 300, tieEpsilon 25) are absolute points, so a knob that
 * inflates or deflates root values changes how much is SEARCHED, not only what is preferred (scripts/engines.ts, pcard
 * study). For every engine this script asks the searcher – the same `search()` the simulation, the worker pre-search and
 * the live input path use – from the opponent's recorded positions with more than 12 cards to come
 * (sim-results/opponent/v1..v5.json: 181 positions with ≥ 13 cards to come and more than one admissible move) and
 * reports: early stops, close-decision boosts, mean completed depth, mean nodes, mean and median best-minus-second gap.
 * Deterministic (node budgets), single-threaded, ≈ 20 s per engine. Results for production and the three named leaf
 * candidates: sim-results/opponent/p14-leaf-root-effort.txt (the knobs move the effort by at most a few decisions).
 */
import { existsSync, readFileSync } from 'node:fs';
import type { CardMove, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { compactFromGame, getCompactRules } from '../src/engine/compactGame';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { engineSpec } from './engines';
import { arg } from './simulate';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[] }
const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const names = (arg('engines', 'optimal') ?? 'optimal').split(',').map((s) => s.trim()).filter(Boolean);
const minToCome = Number(arg('min-to-come', '13'));
const decks = [1, 2, 3, 4, 5].filter((v) => existsSync(`sim-results/opponent/v${v}.json`));
const fixtures = decks.map((v) => JSON.parse(readFileSync(`sim-results/opponent/v${v}.json`, 'utf8')) as Fixture);
const cr = getCompactRules(GAME_RULES);
const buf = new Int32Array(64);

console.log(`${decks.length} opponent games · positions with ≥ ${minToCome} cards to come and more than one admissible move\n`);
console.log('engine'.padEnd(46) + 'positions  earlyStops  closeBoosts  meanDepth  meanNodes  meanGap  medianGap  gap>300');
for (const name of names) {
  const spec = engineSpec(name);
  if (!spec.model || !spec.search) throw new Error(`${name}: needs a value-search engine`);
  if (spec.policyRules) throw new Error(`${name}: belief tilts are not supported here (the searcher would need the believed rules)`);
  const searcher = createSearchV2(loadValueModel(spec.model), cr, spec.search);
  let positions = 0;
  let depthSum = 0;
  let nodeSum = 0;
  const gaps: number[] = [];
  for (const fx of fixtures) {
    const deck = fx.deck.split('') as Rank[];
    let state = createInitialState(GAME_RULES);
    for (let i = 0; i < 52 && !state.gameOver; i++) {
      const card = deck[i]!;
      const toCome = 52 - (i + 1);
      if (toCome >= minToCome) {
        const s = compactFromGame(state, card, GAME_RULES);
        const r = RANKS.indexOf(card);
        const k = searcher.rootMoveList(s, r, buf);
        if (k > 1) {
          const res = searcher.search(s, r, buf.subarray(0, k), Infinity);
          positions++;
          depthSum += res.telemetry.depth;
          nodeSum += res.telemetry.nodes;
          const sorted = Array.from(res.values).sort((a, b) => b - a);
          gaps.push(sorted[0]! - sorted[1]!);
        }
      }
      const resApply = applyCard(state, card, toMove(fx.moves[i]!), { recommendedMove: null, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
      if (!resApply.ok) throw new Error(`card ${i + 1}: ${resApply.error.message}`);
      state = resApply.state;
    }
  }
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const meanGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)]!;
  const over = gaps.filter((g) => g > 300).length;
  console.log(
    name.padEnd(46) +
      String(positions).padStart(9) +
      String(searcher.easyStops).padStart(12) +
      String(searcher.closeBoosts).padStart(13) +
      (depthSum / positions).toFixed(2).padStart(11) +
      Math.round(nodeSum / positions).toLocaleString('en-US').padStart(11) +
      meanGap.toFixed(0).padStart(9) +
      medianGap.toFixed(0).padStart(11) +
      String(over).padStart(9),
  );
}
