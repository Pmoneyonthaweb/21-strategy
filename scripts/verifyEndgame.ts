/**
 * Large-scale verification of the exact endgame solver against reference solvers that share nothing
 * with it but the rules (src/tests/endgameReference.ts): every card order, every legal move (all
 * Hold/target pairs), exact streak, unsorted lanes.
 *
 *   npx tsx scripts/verifyEndgame.ts [--positions 400] [--max-cards 8] [--seed 1]
 *
 * ≤ 5 cards: pure brute force (no memo at all).  6+ cards: full-state memo reference.
 * Runs every rule variant the solver's reductions have to respect (streak hypotheses for the 4th+
 * score, other streak formulas, stacking, Perfect/Hold interaction, Hold-resets-streak, dead lanes…).
 * Also checks the generic V2 search (relative values) on the configured rules.
 */
import { GAME_RULES, withRules, type GameRules } from '../src/config/gameRules';
import { createRng } from '../src/engine/cards';

import { createCompactState, enumerateMoves, getCompactRules, type CompactRules, type CompactState } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { createSearchV2, EXACT_ORACLE_SEARCH } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { NF, NUM_PHASES } from '../src/engine/features';
import { referenceValues } from '../src/tests/endgameReference';
import { arg } from './simulate';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const positions = Number(arg('positions', '400'));
const maxCards = Number(arg('max-cards', '8'));
const seed = Number(arg('seed', '1'));

const VARIANTS: [string, GameRules][] = [
  ['configured (0/250/500, 4th+ = +500)', GAME_RULES],
  ['4th+ pays 0', withRules({ streakBeyondTable: 'ZERO' })],
  ['4th+ restarts', withRules({ streakBeyondTable: 'RESTART' })],
  ['table 0/250/500/750/1000', withRules({ streakBonusTable: [0, 250, 500, 750, 1000] })],
  ['no streak bonus', withRules({ streakFormula: 'NONE' })],
  ['multiplier formula', withRules({ streakFormula: 'HYPOTHETICAL_MULTIPLIER_25' })],
  ['escalating formula', withRules({ streakFormula: 'HYPOTHETICAL_ESCALATING_200' })],
  ['additive stacking', withRules({ stacking: { mode: 'ADDITIVE' } })],
  ['Hold forfeits Perfect', withRules({ perfectBonusRequiresNoHolds: true })],
  ['Hold resets streak', withRules({ streak: { resetOnHold: true } })],
  ['busted lanes stay dead', withRules({ bustClearsColumn: false })],
  ['1 Hold, 2 lives', withRules({ maxHolds: 1, maxLives: 2 })],
];

function randomPosition(rng: () => number, k: number, cr: CompactRules): { s: CompactState; r: number } {
  const T = cr.table;
  const codes = [0, 0, ...T.reachable.filter((c) => T.count[c]! <= 4)];
  const s = createCompactState(4);
  for (let c = 0; c < 4; c++) s.cols[c] = codes[Math.floor(rng() * codes.length)]!;
  const pool: number[] = [];
  for (let r = 0; r < NR; r++) for (let i = 0; i < cr.rules.deckComposition[r]!; i++) pool.push(r);
  for (let i = 0; i < k; i++) {
    const j = Math.floor(rng() * pool.length);
    s.deck[pool[j]!]!++;
    pool.splice(j, 1);
  }
  s.holds = Math.floor(rng() * (cr.rules.maxHolds + 1));
  s.holdsUsed = cr.rules.maxHolds - s.holds;
  s.busts = Math.floor(rng() * cr.maxLives);
  s.streak = Math.floor(rng() * 5);
  s.score = Math.floor(rng() * 20) * 400;
  let r = 0;
  do r = Math.floor(rng() * NR);
  while (s.deck[r] === 0);
  s.deck[r]!--;
  s.n = k - 1;
  return { s, r };
}

const zero = loadValueModel({ name: 'zero', version: 0, profileId: 'SCORE', profileKey: 'SCORE', featureCount: NF, phases: NUM_PHASES, weights: new Array<number>(NF * NUM_PHASES).fill(0), provenance: { trainedAt: '', trainSet: '', states: 0, rolloutsPerState: 0, rolloutPolicy: '', iteration: 0, streakFormula: 'ON_A_ROLL', stackingMode: 'HIGHEST_ONLY' } });
let totalPositions = 0;
let totalMoves = 0;
let bad = 0;
const buf = new Int32Array(64);
console.log(`\nverifying the exact endgame solver · ${positions} positions per (variant × size) · 2…${maxCards} cards · seed ${seed}\n`);
for (const [name, rules] of VARIANTS) {
  const cr = getCompactRules(rules);
  const solver = new EndgameSolver(cr, { memoSizeLog2: 18 }); // ONE solver per variant: the persistent memo is part of what is verified
  const generic = rules === GAME_RULES ? createSearchV2(zero, cr, EXACT_ORACLE_SEARCH) : null;
  const rng = createRng(seed * 7919 + name.length);
  let variantBad = 0;
  let variantCount = 0;
  const t0 = performance.now();
  for (let k = 2; k <= maxCards; k++) {
    // the references get expensive quickly: fewer positions for the big sizes
    const count = k <= 5 ? positions : k === 6 ? Math.ceil(positions / 4) : k === 7 ? Math.ceil(positions / 16) : Math.ceil(positions / 50);
    for (let t = 0; t < count; t++) {
      const { s, r } = randomPosition(rng, k, cr);
      const n = enumerateMoves(s, r, 1, cr, buf);
      const moves = buf.subarray(0, n);
      const ref = referenceValues(s, r, moves, cr, k > 5);
      const res = solver.solve(s, r, moves);
      const gen = generic && k <= 6 ? generic.search(s, r, moves, Infinity, Infinity) : null;
      variantCount++;
      totalMoves += n;
      let ok = res.telemetry.complete;
      for (let i = 0; i < n && ok; i++) {
        if (Math.abs(res.values[i]! - ref[i]!) > 1e-6) ok = false;
        if (gen && Math.abs(gen.values[i]! - s.score - ref[i]!) > 1e-6) ok = false;
      }
      if (!ok) {
        variantBad++;
        if (variantBad <= 3) console.log(`  MISMATCH [${name}] k=${k} cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} holds=${s.holds} busts=${s.busts} streak=${s.streak}\n    ref    ${ref.map((x) => x.toFixed(3)).join(' ')}\n    solver ${Array.from(res.values, (x) => x.toFixed(3)).join(' ')}`);
      }
    }
  }
  totalPositions += variantCount;
  bad += variantBad;
  console.log(`  ${variantBad === 0 ? 'OK  ' : 'FAIL'} ${name.padEnd(38)} ${String(variantCount).padStart(5)} positions · ${variantBad} mismatches · ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
console.log(`\n${totalPositions.toLocaleString('en-US')} positions · ${totalMoves.toLocaleString('en-US')} root-move values compared · ${bad} mismatching positions`);
if (bad > 0) process.exit(1);
