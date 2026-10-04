/**
 * PHASE 4 regret mining: play games with an engine and, for every decision in the last `--cards`
 * cards, ask the EXACT endgame solver what each move was really worth.
 *
 *   npx tsx scripts/regretP4.ts --engine p4a --cards 10 --games 400 [--start 20000] [--cap-ms 4000] [--out sim-results/regret/p4a.json]
 *
 * Decks: VALIDATION set (never TEST). Regret of a decision = exact value of the best move − exact value
 * of the move the engine played. Reports
 *   · regret per decision and mistake rate by cards remaining (12 / 10 / 8 / 6 / 4 …),
 *   · total endgame regret per game (= what an exact endgame is worth for this engine),
 *   · buckets: STAY, active streak, special hand, Perfect protection, lane flexibility,
 *   · STAY classification (engine held vs oracle held, and why the oracle wanted / did not want it),
 *   · the highest-regret positions (saved for inspection / regression fixtures).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { F_BUST, F_CLEARS, F_T5, F_T521, F_T777, RANK_STRIDE } from '../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { computeChainStats } from '../src/engine/chainReadiness';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';

const engineName = arg('engine', 'p4a')!;
const cards = Number(arg('cards', '10'));
const games = Number(arg('games', '400'));
const start = Number(arg('start', '20000'));
const capMs = Number(arg('cap-ms', '4000'));
const out = arg('out');

const spec = engineSpec(engineName);
const { choose, ctx } = chooserFor(spec);
const cr = ctx.cr;
const T = cr.table;
const solver = new EndgameSolver(cr, { memoSizeLog2: 21 });
const s = createCompactState(4);
const buf = new Int32Array(64);
const label = (m: number) => (moveHold(m) >= 0 ? `STAY C${moveHold(m) + 1} → C${moveTarget(m) + 1}` : `C${moveTarget(m) + 1}`);

interface Bucket {
  decisions: number;
  mistakes: number;
  regret: number;
  worst: number;
}
const bucket = (): Bucket => ({ decisions: 0, mistakes: 0, regret: 0, worst: 0 });
const add = (b: Bucket, regret: number) => {
  b.decisions++;
  if (regret > 0.5) b.mistakes++;
  b.regret += regret;
  if (regret > b.worst) b.worst = regret;
};
const byCards = new Map<number, Bucket>();
const byType: Record<string, Bucket> = { stay: bucket(), activeStreak: bucket(), specialHand: bucket(), perfectProtection: bucket(), laneFlexibility: bucket(), plainScoring: bucket() };
const stayClass: Record<string, Bucket> = {
  'engine STAY, oracle plays on': bucket(),
  'oracle STAY – every lane busts (emergency)': bucket(),
  'oracle STAY – resets a dead / clogged lane': bucket(),
  'oracle STAY – keeps the streak / Perfect alive': bucket(),
  'both STAY, different lane': bucket(),
};
const perGame: number[] = [];
let skipped = 0;
const worstPositions: { regret: number; game: number; cardsRemaining: number; incoming: number; cols: number[]; deck: number[]; holds: number; busts: number; streak: number; engine: string; oracle: string; values: { move: string; value: number }[] }[] = [];

const t0 = performance.now();
for (let g = 0; g < games; g++) {
  const order = deckOf(DECK_SETS.VALIDATION.seed, start + g);
  resetCompactForNewGame(s, REAL_RULES);
  solver.clearMemo();
  let gameRegret = 0;
  let over = false;
  for (let i = 0; i < order.length && !over; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    const m = choose(s, r);
    if (s.n + 1 <= cards) {
      const k = enumerateMoves(s, r, 1, cr, buf);
      if (k > 1) {
        const res = solver.solve(s, r, buf.subarray(0, k), performance.now() + capMs);
        if (!res.telemetry.complete) skipped++;
        else {
          let bi = 0;
          let mi = -1;
          for (let j = 0; j < k; j++) {
            if (res.values[j]! > res.values[bi]!) bi = j;
            if (buf[j] === m) mi = j;
          }
          if (mi < 0) throw new Error('engine move not in the move list');
          const regret = res.values[bi]! - res.values[mi]!;
          gameRegret += regret;
          const n1 = s.n + 1;
          let bc = byCards.get(n1);
          if (!bc) byCards.set(n1, (bc = bucket()));
          add(bc, regret);

          // ---- classification (of the DECISION, by what the position offers) ----
          const best = buf[bi]!;
          const engineHolds = moveHold(m) >= 0;
          const oracleHolds = moveHold(best) >= 0;
          let allBust = true;
          let scoringAvailable = false;
          let premiumAvailable = false;
          for (let c = 0; c < 4; c++) {
            const f = T.flags[s.cols[c]! * RANK_STRIDE + r]!;
            if (!(f & F_BUST)) allBust = false;
            if (!(f & F_BUST) && f & F_CLEARS) scoringAvailable = true;
            if (f & (F_T5 | F_T521 | F_T777)) premiumAvailable = true;
          }
          const fourCardLane = Array.from(s.cols).some((code) => T.count[code] === 4);
          if (engineHolds || oracleHolds) {
            add(byType.stay!, regret);
            if (engineHolds && !oracleHolds) add(stayClass['engine STAY, oracle plays on']!, regret);
            else if (engineHolds && oracleHolds) {
              if (moveHold(m) !== moveHold(best)) add(stayClass['both STAY, different lane']!, regret);
            } else if (allBust) add(stayClass['oracle STAY – every lane busts (emergency)']!, regret);
            else {
              const lane = s.cols[moveHold(best)]!;
              const C = computeChainStats(s.cols, s.deck, s.n, s.streak, cr, 1);
              const dead = T.soft[lane] === 0 && T.total[lane]! >= 17;
              add(stayClass[dead || C.deadLanes > 0 ? 'oracle STAY – resets a dead / clogged lane' : 'oracle STAY – keeps the streak / Perfect alive']!, regret);
            }
          } else if (premiumAvailable || fourCardLane) add(byType.specialHand!, regret);
          else if (s.streak > 0) add(byType.activeStreak!, regret);
          else if (s.busts === 0 && allBust) add(byType.perfectProtection!, regret);
          else if (scoringAvailable) add(byType.plainScoring!, regret);
          else add(byType.laneFlexibility!, regret);

          if (regret >= 100) {
            worstPositions.push({
              regret,
              game: start + g,
              cardsRemaining: n1,
              incoming: r,
              cols: Array.from(s.cols),
              deck: Array.from(s.deck),
              holds: s.holds,
              busts: s.busts,
              streak: s.streak,
              engine: label(m),
              oracle: label(best),
              values: Array.from({ length: k }, (_, j) => ({ move: label(buf[j]!), value: res.values[j]! })),
            });
          }
        }
      }
    }
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    over = STEP.gameOver;
  }
  perGame.push(gameRegret);
  if ((g + 1) % 50 === 0) console.log(`  … ${g + 1}/${games} games (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sd = Math.sqrt(mean(perGame.map((x) => (x - mean(perGame)) ** 2)));
const row = (name: string, b: Bucket) =>
  `  ${name.padEnd(46)} n=${String(b.decisions).padStart(6)}  avg regret ${(b.regret / Math.max(1, b.decisions)).toFixed(1).padStart(6)}  mistakes ${((100 * b.mistakes) / Math.max(1, b.decisions)).toFixed(1).padStart(5)} %  share of all regret ${((100 * b.regret) / Math.max(1e-9, perGame.reduce((a, c) => a + c, 0))).toFixed(1).padStart(5)} %  worst ${b.worst.toFixed(0)}`;

console.log(`\nPHASE-4 regret · engine ${spec.label} · last ${cards} cards · ${games} VALIDATION games (${start}…) · ${skipped} decisions skipped (exact solve > ${capMs} ms)`);
console.log(`\n  EXACT ENDGAME REGRET PER GAME: mean ${mean(perGame).toFixed(1)} ± ${((1.96 * sd) / Math.sqrt(perGame.length)).toFixed(1)} points · games with any mistake ${((100 * perGame.filter((x) => x > 0.5).length) / perGame.length).toFixed(1)} %\n`);
console.log('  by cards remaining (incl. the incoming card):');
let cum = 0;
for (const n1 of [...byCards.keys()].sort((a, b) => b - a)) {
  const b = byCards.get(n1)!;
  cum += b.regret / games;
  console.log(`${row(`${n1} cards`, b)}   cumulative per game from here up: ${cum.toFixed(1)}`);
}
console.log('\n  by decision type:');
for (const [name, b] of Object.entries(byType)) console.log(row(name, b));
console.log('\n  STAY decisions:');
for (const [name, b] of Object.entries(stayClass)) console.log(row(name, b));
worstPositions.sort((a, b) => b.regret - a.regret);
console.log(`\n  ${worstPositions.length} positions with regret ≥ 100; worst five:`);
for (const p of worstPositions.slice(0, 5)) console.log(`    game ${p.game} · ${p.cardsRemaining} cards · regret ${p.regret.toFixed(0)} · engine ${p.engine} vs oracle ${p.oracle} · holds ${p.holds} busts ${p.busts} streak ${p.streak}`);

if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify({
      engine: engineName,
      cards,
      games,
      start,
      skipped,
      perGameMean: mean(perGame),
      perGameCi95: (1.96 * sd) / Math.sqrt(perGame.length),
      byCards: Object.fromEntries([...byCards.entries()].map(([k2, b]) => [k2, b])),
      byType,
      stayClass,
      worstPositions: worstPositions.slice(0, 200),
    }),
  );
  console.log(`\nSaved → ${out}`);
}
