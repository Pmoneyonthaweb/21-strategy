/**
 * Oracle / decision-regret analysis.
 *
 * For sampled states with few cards left (8 / 10 / 12 by default) the exact
 * expectimax to the end of the deck IS the oracle: it needs no learned value
 * and is optimal under the game rules. For every root move it yields the exact
 * expected final score Q*(s, a); the regret of a policy's choice a is
 * Q*(s, a*) − Q*(s, a).
 *
 *   npx tsx scripts/regret.ts --policy v1 [--cards 8,10,12] [--states 150] [--nodes 8000] [--model score-v2]
 *   npx tsx scripts/regret.ts --policy v2 --model score-v2
 *   npx tsx scripts/regret.ts --policy v2 --model score-v2 --mine regressions/generated   (write fixtures)
 *
 * States are sampled from VALIDATION games played by the V1 live policy.
 * Mistakes are grouped by state type (Ace / 7s / five-card setup / Hold timing /
 * life usage / streak / endgame / board lock).
 */
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../src/engine/cards';
import { GAME_RULES } from '../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { F_BUST, NUM_RANKS } from '../src/engine/columnTable';
import { compactApply, copyCompact, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { chooseMoveExpectimax } from '../src/engine/strategyEngineExpectimax';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { DECK_SETS } from '../src/training/seeds';
import { NF, NUM_PHASES } from '../src/engine/features';
import { arg } from './simulate';

const policyName = arg('policy', 'v1')!;
const cardsList = (arg('cards', '8,10,12') ?? '8,10,12').split(',').map(Number);
const statesPer = Number(arg('states', '150'));
const nodes = Number(arg('nodes', '8000'));
/** Per-state cap for the exact solve (ms); states that cannot be solved exactly within it are skipped. */
const solveCapMs = Number(arg('solve-cap-ms', '20000'));
let skipped = 0;
const modelName = arg('model');
const mineDir = arg('mine');
const model: ValueModelData | null = modelName ? (STRATEGY_MODELS[modelName] ?? null) : null;
if (policyName === 'v2' && !model) throw new Error('--policy v2 needs --model');

const cr = getCompactRules(GAME_RULES);
const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);

// The oracle: exact full-depth search. It needs a ValueModel object only for
// terminal utilities (linear), so a zero model is fine – leaves are never used.
const zeroModel: ValueModelData = {
  name: 'oracle-terminal-only',
  version: 0,
  profileId: 'SCORE',
  profileKey: 'SCORE',
  featureCount: NF,
  phases: NUM_PHASES,
  weights: new Array<number>(NF * NUM_PHASES).fill(0),
  provenance: { trainedAt: '', trainSet: '', states: 0, rolloutsPerState: 0, rolloutPolicy: '', iteration: 0, streakFormula: 'NONE', stackingMode: 'HIGHEST_ONLY' },
};
// rootPruneKeep 99: no root pruning – a pruned root move only carries an estimate, and the regret of
// the policy's move needs its EXACT value.
const oracle = createSearchV2(loadValueModel(zeroModel), cr, { ...DEFAULT_SIM_SEARCH, endgameExactMaxCards: 99, innerHolds: 'ALL', innerHoldsMaxPly: 99, ttSizeLog2: 20, nodeBudget: Infinity, rootPruneKeep: 99 });
const v2 = model ? createSearchV2(loadValueModel(model), cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes }) : null;

const policyMove = (s: CompactState, r: number): number => {
  if (policyName === 'v1') return chooseMoveExpectimax(s, r, ctx, 2, true);
  return v2!.chooseForSimulation(s, r);
};

type Category = 'ace' | 'sevens' | 'fiveCardSetup' | 'holdTiming' | 'lifeUsage' | 'boardLock' | 'endgame' | 'other';
function categorize(s: CompactState, r: number, chosen: number, best: number): Category {
  const T = cr.table;
  const hc = moveHold(chosen) >= 0;
  const hb = moveHold(best) >= 0;
  if (hc !== hb) return 'holdTiming';
  const tc = moveTarget(chosen);
  const tb = moveTarget(best);
  const bustC = (T.flags[s.cols[tc]! * NUM_RANKS + r]! & F_BUST) !== 0 && moveHold(chosen) !== tc;
  const bustB = (T.flags[s.cols[tb]! * NUM_RANKS + r]! & F_BUST) !== 0 && moveHold(best) !== tb;
  if (bustC !== bustB) return 'lifeUsage';
  let safe = 0;
  for (let c = 0; c < 4; c++) if (!(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) safe++;
  if (safe <= 1) return 'boardLock';
  if (r === 0 || T.soft[s.cols[tc]!] === 1 || T.soft[s.cols[tb]!] === 1) return 'ace';
  if (r === 6 || T.allSevens[s.cols[tc]!] === 1 || T.allSevens[s.cols[tb]!] === 1) return 'sevens';
  if (T.count[s.cols[tc]!]! >= 3 || T.count[s.cols[tb]!]! >= 3) return 'fiveCardSetup';
  if (s.n <= 4) return 'endgame';
  return 'other';
}

interface Sample { n: number; regret: number; category: Category; chosen: number; best: number; qs: number[]; moves: number[]; state: CompactState; r: number }
const samples: Sample[] = [];
const work = createCompactState(4);
const buf = new Int32Array(64);
const t0 = performance.now();
let solved = 0;
let solveMs = 0;

for (const targetN of cardsList) {
  let got = 0;
  let g = 0;
  while (got < statesPer && g < 5000) {
    const order = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed ^ 0xabc, 10_000 + targetN * 1000 + g)));
    g++;
    resetCompactForNewGame(work, GAME_RULES);
    let ok = true;
    for (let i = 0; i < order.length; i++) {
      const r = order[i]!;
      work.deck[r]!--;
      work.n--;
      if (work.n === targetN - 1) {
        // Decision with targetN cards including this one.
        const k = enumerateMoves(work, r, 1, cr, buf);
        if (k < 2) {
          ok = false;
          break;
        }
        const moves = Array.from(buf.subarray(0, k));
        const ts = performance.now();
        const res = oracle.search(work, r, buf.subarray(0, k), ts + solveCapMs, Infinity);
        solveMs += performance.now() - ts;
        solved++;
        if (!res.telemetry.exact) {
          skipped++;
          ok = false;
          break;
        }
        const qs = Array.from(res.values);
        let best = 0;
        for (let j = 1; j < k; j++) if (qs[j]! > qs[best]!) best = j;
        const chosenMove = policyMove(work, r);
        const chosen = moves.indexOf(chosenMove);
        const regret = qs[best]! - qs[chosen]!;
        const snap = createCompactState(4);
        copyCompact(work, snap);
        samples.push({ n: targetN, regret, category: categorize(work, r, chosenMove, moves[best]!), chosen, best, qs, moves, state: snap, r });
        got++;
        break;
      }
      const m = chooseMoveExpectimax(work, r, ctx, 1, true);
      compactApply(work, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
  }
}

const f1 = (x: number) => x.toFixed(1);
console.log(
  `\nOracle regret · policy ${policyName}${model ? ` (${model.name}, node budget ${nodes})` : ''} · ${samples.length} states · exact solves ${solved} (${skipped} skipped over the ${solveCapMs} ms cap) avg ${(solveMs / Math.max(1, solved)).toFixed(0)} ms · total ${((performance.now() - t0) / 1000).toFixed(0)}s`,
);
for (const n of cardsList) {
  const rs = samples.filter((s) => s.n === n).map((s) => s.regret).sort((a, b) => a - b);
  if (rs.length === 0) continue;
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const q = (p: number) => rs[Math.min(rs.length - 1, Math.floor(p * rs.length))]!;
  const mistakes = rs.filter((x) => x > 0.5).length;
  console.log(`  ${String(n).padStart(2)} cards left: n=${rs.length}  avg regret ${f1(mean)}  median ${f1(q(0.5))}  p90 ${f1(q(0.9))}  worst ${f1(rs[rs.length - 1]!)}  mistakes (>0.5) ${((100 * mistakes) / rs.length).toFixed(0)}%`);
}
const cats = new Map<Category, { n: number; sum: number; worst: number }>();
for (const s of samples) {
  if (s.regret <= 0.5) continue;
  const c = cats.get(s.category) ?? { n: 0, sum: 0, worst: 0 };
  c.n++;
  c.sum += s.regret;
  c.worst = Math.max(c.worst, s.regret);
  cats.set(s.category, c);
}
console.log('\n  mistakes by type (regret > 0.5):');
for (const [cat, c] of [...cats.entries()].sort((a, b) => b[1].sum - a[1].sum)) {
  console.log(`    ${cat.padEnd(14)} count ${String(c.n).padStart(4)}  total regret ${f1(c.sum).padStart(8)}  avg ${f1(c.sum / c.n).padStart(6)}  worst ${f1(c.worst)}`);
}

if (mineDir) {
  mkdirSync(mineDir, { recursive: true });
  const existing = existsSync(mineDir) ? readdirSync(mineDir).length : 0;
  let written = 0;
  const bad = samples.filter((s) => s.regret >= 60).sort((a, b) => b.regret - a.regret).slice(0, 40);
  for (const s of bad) {
    const cols = Array.from(s.state.cols);
    const fixture = {
      description: `${s.category}: policy ${policyName} chose ${label(s.moves[s.chosen]!)} (EV ${f1(s.qs[s.chosen]!)}), oracle prefers ${label(s.moves[s.best]!)} (EV ${f1(s.qs[s.best]!)}), regret ${f1(s.regret)}`,
      category: s.category,
      cardsRemainingIncludingIncoming: s.n,
      incomingCard: rankAt(s.r),
      columnCodes: cols,
      deckAfterIncoming: Array.from(s.state.deck),
      holdsRemaining: s.state.holds,
      bustsUsed: s.state.busts,
      streak: s.state.streak,
      bankedScore: s.state.score,
      streakFormula: GAME_RULES.streakFormula,
      oracle: s.moves.map((m, i) => ({ move: label(m), encoded: m, exactExpectedFinalScore: s.qs[i]! })),
      policy: policyName,
      policyChoice: label(s.moves[s.chosen]!),
      regret: s.regret,
    };
    writeFileSync(`${mineDir}/${s.category}-${String(existing + written + 1).padStart(3, '0')}.json`, JSON.stringify(fixture, null, 1));
    written++;
  }
  console.log(`\n  wrote ${written} regression fixtures (regret ≥ 60) to ${mineDir}`);
}

function label(m: number): string {
  const h = moveHold(m);
  return h >= 0 ? `HOLD C${h + 1} → PLAY C${moveTarget(m) + 1}` : `PLAY C${moveTarget(m) + 1}`;
}
