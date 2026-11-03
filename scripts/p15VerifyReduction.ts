/**
 * PHASE 15, line 3 – are the solver's research reductions (multiset lane partitions, streak-by-board) EXACT to the bit?
 *
 *   npx tsx scripts/p15VerifyReduction.ts [--positions 200] [--seed 15] [--configured 1] [--variants 1]
 *                                         [--variant-positions 40] [--variant-max-cards 10] [--out <file.json>]
 *
 * Positions with 6–10 cards in the deck (half random boards like scripts/verifyEndgame.ts, half grown from the real
 * 13-card TRAIN positions of sim-results/opponent/p15-eg13-positions.json by dealing random cards with random legal
 * moves). For every position and every legal root move (all Hold/target pairs) the value of each research solver is
 * compared with Object.is against the unmodified solver (default options), and so is the value of the position
 * before the card is revealed (stateValue). Each solver keeps ONE persistent memo for the whole run, as in the app.
 * The tiny-memo solver (constant eviction) only gets the positions with at most TINY_MAX_CARDS (7) cards.
 * --variants 1 also runs --variant-positions positions (6 … --variant-max-cards cards) under each rule variant the
 * reductions must respect. Single thread; the configured rules at 200 positions take ~15 min on a busy machine.
 * The JSON is rewritten after every rule set, so an interrupted run keeps what it finished.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { GAME_RULES, withRules, type GameRules } from '../src/config/gameRules';
import { createRng } from '../src/engine/cards';

import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { arg } from './simulate';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const positions = Number(arg('positions', '200'));
const seed = Number(arg('seed', '15'));
const withConfigured = Number(arg('configured', '1')) > 0;
const withVariants = Number(arg('variants', '1')) > 0;
const variantPositions = Number(arg('variant-positions', '40'));
const variantMaxCards = Number(arg('variant-max-cards', '10'));
const outPath = arg('out');
const commandLine = process.argv.slice(1).join(' ');

const RESEARCH: [string, ConstructorParameters<typeof EndgameSolver>[1]][] = [
  ['multiset', { multisetPartition: true }],
  ['streakByBoard', { streakByBoard: true }],
  ['multiset+streak', { multisetPartition: true, streakByBoard: true }],
  ['multiset+streak, tiny memo', { multisetPartition: true, streakByBoard: true, memoSizeLog2: 10, smallMemoLog2: 8 }],
];
/** The tiny-memo solver (constant eviction) only gets positions with at most this many cards (it is exponential). */
const TINY_MAX_CARDS = 7;

interface Real {
  cols: number[];
  deck: number[];
  holds: number;
  busts: number;
  streak: number;
  score: number;
  cards: number;
}
const real = (JSON.parse(readFileSync('sim-results/opponent/p15-eg13-positions.json', 'utf8')) as { positions: Real[] }).positions.filter((p) => p.cards === 13);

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
  s.n = k;
  s.holds = Math.floor(rng() * (cr.rules.maxHolds + 1));
  s.holdsUsed = cr.rules.maxHolds - s.holds;
  s.busts = Math.floor(rng() * cr.maxLives);
  s.streak = Math.floor(rng() * 5);
  s.score = 0;
  return { s, r: drawRank(rng, s) };
}

function drawRank(rng: () => number, s: CompactState): number {
  let x = Math.floor(rng() * s.n);
  for (let r = 0; r < NR; r++) {
    x -= s.deck[r]!;
    if (x < 0) return r;
  }
  throw new Error('empty deck');
}

/** A real 13-card position played on with random legal moves until `k` cards are left (null if the game ended). */
function grownPosition(rng: () => number, k: number, cr: CompactRules, buf: Int32Array): { s: CompactState; r: number } | null {
  const p = real[Math.floor(rng() * real.length)]!;
  const s = createCompactState(4);
  s.cols.set(p.cols);
  s.deck.set(p.deck);
  s.n = p.cards;
  s.holds = p.holds;
  s.holdsUsed = cr.rules.maxHolds - p.holds;
  s.busts = p.busts;
  s.streak = p.streak;
  s.score = 0;
  while (s.n > k) {
    const r = drawRank(rng, s);
    s.deck[r]!--;
    s.n--;
    const m = buf[Math.floor(rng() * enumerateMoves(s, r, 1, cr, buf))]!;
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) return null;
  }
  return { s, r: drawRank(rng, s) };
}

function checkRules(name: string, rules: GameRules, count: number, useReal: boolean, maxCards = 10): { positions: number; cards: string; moves: number; states: number; mismatches: number; ms: Record<string, number> } {
  const cr = getCompactRules(rules);
  const base = new EndgameSolver(cr);
  const research = RESEARCH.map(([label, opts]) => ({ label, solver: new EndgameSolver(cr, opts), ms: 0, tiny: label.includes('tiny') }));
  let baseMs = 0;
  const rng = createRng(seed * 7919 + name.length * 31);
  const buf = new Int32Array(64);
  let done = 0;
  let moves = 0;
  let states = 0;
  let bad = 0;
  while (done < count) {
    const k = 6 + (done % (maxCards - 5)); // 6…maxCards cards in the deck before the card is revealed
    const pos = useReal && done % 2 === 1 ? grownPosition(rng, k, cr, buf) : randomPosition(rng, k, cr);
    if (!pos) continue;
    const { s, r } = pos;
    // the position BEFORE the card is revealed
    let t = performance.now();
    const v0 = base.stateValue(s);
    baseMs += performance.now() - t;
    for (const x of research) {
      if (x.tiny && s.n > TINY_MAX_CARDS) continue;
      t = performance.now();
      const v = x.solver.stateValue(s);
      x.ms += performance.now() - t;
      states++;
      if (!Object.is(v, v0)) {
        bad++;
        if (bad <= 5) console.log(`  MISMATCH stateValue [${name} / ${x.label}] cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} h${s.holds} b${s.busts} s${s.streak}: ${v0} vs ${v}`);
      }
    }
    // every legal move for the revealed card
    s.deck[r]!--;
    s.n--;
    const n = enumerateMoves(s, r, 1, cr, buf);
    const mv = buf.slice(0, n);
    t = performance.now();
    const ref = base.solve(s, r, mv);
    baseMs += performance.now() - t;
    for (const x of research) {
      if (x.tiny && s.n + 1 > TINY_MAX_CARDS) continue;
      t = performance.now();
      const res = x.solver.solve(s, r, mv);
      x.ms += performance.now() - t;
      for (let i = 0; i < n; i++) {
        moves++;
        // root values may be −0 vs +0 when a move ends the game with nothing scored – equal as numbers
        if (res.values[i] !== ref.values[i]) {
          bad++;
          if (bad <= 5) console.log(`  MISMATCH move [${name} / ${x.label}] cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} move=${mv[i]}: ${ref.values[i]} vs ${res.values[i]}`);
        }
      }
    }
    done++;
  }
  const ms: Record<string, number> = { base: Math.round(baseMs) };
  for (const x of research) ms[x.label] = Math.round(x.ms);
  console.log(`  ${bad === 0 ? 'OK  ' : 'FAIL'} ${name.padEnd(34)} ${count} positions · ${moves} move values · ${states} state values · ${bad} mismatches · ms ${JSON.stringify(ms)} · multiset partitions cached ${research[0]!.solver.multisetPartitions}`);
  return { positions: count, cards: `6-${maxCards}`, moves, states, mismatches: bad, ms };
}

const results: Record<string, ReturnType<typeof checkRules>> = {};
const save = () => {
  if (outPath) writeFileSync(outPath, JSON.stringify({ commandLine, seed, results, totalMismatches: Object.values(results).reduce((a, x) => a + x.mismatches, 0) }, null, 1));
};
console.log(`\nresearch reductions vs the unmodified solver · seed ${seed}\n`);
if (withConfigured) {
  results['configured rules'] = checkRules('configured rules', GAME_RULES, positions, true);
  save();
}
if (withVariants) {
  const VARIANTS: [string, GameRules][] = [
    ['4th+ pays 0', withRules({ streakBeyondTable: 'ZERO' })],
    ['table 0/250/500/750/1000', withRules({ streakBonusTable: [0, 250, 500, 750, 1000] })],
    ['multiplier formula', withRules({ streakFormula: 'HYPOTHETICAL_MULTIPLIER_25' })],
    ['additive stacking', withRules({ stacking: { mode: 'ADDITIVE' } })],
    ['Hold forfeits Perfect', withRules({ perfectBonusRequiresNoHolds: true })],
    ['Hold resets streak', withRules({ streak: { resetOnHold: true } })],
    ['non-scoring card keeps streak', withRules({ streak: { resetOnNonScoringCard: false } })],
    ['busted lanes stay dead', withRules({ bustClearsColumn: false })],
    ['1 Hold, 2 lives', withRules({ maxHolds: 1, maxLives: 2 })],
  ];
  for (const [name, rules] of VARIANTS) {
    results[name] = checkRules(name, rules, variantPositions, false, variantMaxCards);
    save();
  }
}
const totalBad = Object.values(results).reduce((a, x) => a + x.mismatches, 0);
console.log(`\n${totalBad === 0 ? 'ALL EQUAL (Object.is on state values, === on root-move values)' : `${totalBad} MISMATCHES`}`);
if (totalBad > 0) process.exit(1);
