/**
 * Inspect the WORST games of an engine and its largest PAIRED LOSSES against a baseline, from a saved paired
 * benchmark that played a deck file (scripts/genSafeDecks.ts).
 *
 *   npx tsx scripts/inspectGames.ts --from sim-results/safe1000/final-1000.json --engine sf --baseline p4frozen --worst 5 --losses 3
 *
 * For every bust of a worst game it re-evaluates the decisions of the cards BEFORE it (the bottleneck window):
 * every legal move including each STAY, valued under the engine's own objective – EXACT with ≤ 10 cards left,
 * otherwise a 40,000-node search without pruning (an estimate that shares the value model, not the truth).
 * A bust that every action of that moment causes is locally unavoidable; whether an EARLIER decision could have
 * prevented it is only an estimate – the window shows the alternatives and how close they were.
 * For a paired loss it shows the first decision where the two engines differ and the reference values of both
 * moves, then the two outcomes.
 */
import { readFileSync } from 'node:fs';
import { rankAt, rankLabel } from '../src/engine/cards';
import { F_BUST, RANK_STRIDE } from '../src/engine/columnTable';
import { compactApply, copyCompact, createCompactState, enumerateMoves, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { arg } from './simulate';
import { chooserFor, engineSpec, REAL_RULES } from './engines';

const file = arg('from')!;
const engineName = arg('engine', 'sf')!;
const baseName = arg('baseline', 'p4frozen')!;
const worstN = Number(arg('worst', '5'));
const lossN = Number(arg('losses', '3'));
const windowCards = Number(arg('window', '6'));
const j = JSON.parse(readFileSync(file, 'utf8')) as { deckFile: { path: string } | null; engines: { name: string; scores: number[] }[] };
if (!j.deckFile) throw new Error('this tool needs a benchmark that played a deck file');
const decks = (JSON.parse(readFileSync(j.deckFile.path, 'utf8')) as { decks: { cards: string[]; ranks: number[] }[] }).decks;
const eng = j.engines.find((e) => e.name === engineName)!;
const base = j.engines.find((e) => e.name === baseName)!;

const spec = engineSpec(engineName);
const cr = chooserFor(spec).ctx.cr;
const T = cr.table;
const penalty = spec.search?.bustPenalty ?? 0;
const ref = createSearchV2(loadValueModel(spec.model!), cr, { ...spec.search!, rootPruneKeep: 99, rootPruneMargin: 1e9, confidence: undefined, endgame: undefined, depthSchedule: [[52, 99]], persistentTable: false, ponderModel: undefined, safetyFilter: false });
const exact = new EndgameSolver(cr, { memoSizeLog2: 21, bustPenalty: penalty });

const colText = (code: number) => (code === 0 ? '–' : `${T.soft[code] ? 's' : ''}${T.total[code]}${T.count[code]! > 1 ? `/${T.count[code]}c` : ''}`);
const moveText = (m: number) => (moveHold(m) >= 0 ? `STAY C${moveHold(m) + 1}→C${moveTarget(m) + 1}` : `C${moveTarget(m) + 1}`);
const busts = (s: CompactState, r: number, m: number) => (T.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * RANK_STRIDE + r]! & F_BUST) !== 0;

interface Step { i: number; r: number; before: CompactState; move: number; bust: boolean; scored: boolean; points: number }
function play(name: string, ranks: number[]): { steps: Step[]; score: number; busts: number } {
  const { choose } = chooserFor(engineSpec(name));
  const s = createCompactState(4);
  resetCompactForNewGame(s, REAL_RULES);
  const steps: Step[] = [];
  for (let i = 0; i < ranks.length; i++) {
    const r = ranks[i]!;
    s.deck[r]!--;
    s.n--;
    const before = createCompactState(4);
    copyCompact(s, before);
    const m = choose(s, r);
    const pts = compactApply(s, r, moveHold(m), moveTarget(m), cr);
    steps.push({ i, r, before, move: m, bust: STEP.bust, scored: STEP.scored, points: pts });
    if (STEP.gameOver) break;
  }
  return { steps, score: s.score, busts: s.busts };
}

function evaluate(st: Step): { rows: { m: number; v: number; bust: boolean }[]; exact: boolean } {
  const buf = new Int32Array(64);
  const k = enumerateMoves(st.before, st.r, 3, cr, buf);
  const moves = buf.subarray(0, k);
  if (k === 1) return { rows: [{ m: moves[0]!, v: 0, bust: busts(st.before, st.r, moves[0]!) }], exact: true };
  let values: ArrayLike<number>;
  let isExact = false;
  if (st.before.n + 1 <= 10) {
    const res = exact.solve(st.before, st.r, moves, Infinity, Infinity);
    values = Array.from(res.values, (v) => v + st.before.score);
    isExact = true;
  } else values = ref.search(st.before, st.r, moves, Infinity, 40_000).values;
  const rows = Array.from(moves, (m, i) => ({ m, v: values[i]!, bust: busts(st.before, st.r, m) })).sort((a, b) => b.v - a.v);
  return { rows, exact: isExact };
}

function printDecision(st: Step, label: string): void {
  const ev = evaluate(st);
  const best = ev.rows[0]!.v;
  const played = ev.rows.find((x) => x.m === st.move);
  console.log(`  - card ${st.i + 1} **${rankLabel(rankAt(st.r))}** · ${st.before.n + 1} cards left · board ${Array.from(st.before.cols, colText).join(' · ')} · STAYs ${st.before.holds} · busts ${st.before.busts}${label ? ` · ${label}` : ''}`);
  console.log(`    played **${moveText(st.move)}**${st.bust ? ' (BUST)' : st.scored ? ` (+${st.points})` : ''} · ${ev.exact ? 'EXACT' : 'estimated (40k nodes)'} values under the engine's objective (points − ${penalty} per expected bust), relative to the best: ` +
    ev.rows.slice(0, 6).map((x) => `${moveText(x.m)}${x.bust ? '✗' : ''} ${x === ev.rows[0] ? '0' : Math.round(x.v - best)}`).join(' · ') + (played && played !== ev.rows[0] ? `  → played move ${Math.round(played.v - best)}` : ''));
}

const byScore = eng.scores.map((sc, i) => ({ sc, i })).sort((a, b) => a.sc - b.sc);
console.log(`# ${engineName}: the ${worstN} worst games and the ${lossN} largest paired losses vs ${baseName}\n`);
console.log(`Deck file ${j.deckFile.path}. Values: EXACT with ≤ 10 cards left; otherwise a 40,000-node unpruned search with the same value model (an estimate). ✗ = the move busts immediately.\n`);
for (const { sc, i } of byScore.slice(0, worstN)) {
  const ranks = decks[i]!.ranks;
  const g = play(engineName, ranks);
  if (g.score !== sc) console.log(`(replay of deck ${i} gives ${g.score}, the benchmark ${sc}: the endgame memo state differs between processes – see README)`);
  console.log(`## deck ${i}: ${engineName} ${sc.toLocaleString('en-US')} (${baseName} ${base.scores[i]!.toLocaleString('en-US')}) · busts ${g.busts}`);
  const bustSteps = g.steps.filter((x) => x.bust);
  for (const b of bustSteps) {
    console.log(`\n**Bust at card ${b.i + 1}** (${rankLabel(rankAt(b.r))}, ${b.before.n + 1} cards left; every action of that moment busts: ${enumerateMovesBust(b)}). The ${windowCards} decisions before it:`);
    for (const st of g.steps.slice(Math.max(0, b.i - windowCards), b.i + 1)) printDecision(st, st === b ? 'the bust' : '');
  }
  console.log('');
}
function enumerateMovesBust(b: Step): string {
  const buf = new Int32Array(64);
  const k = enumerateMoves(b.before, b.r, 1, cr, buf);
  const all = Array.from(buf.subarray(0, k)).every((m) => busts(b.before, b.r, m));
  return all ? `yes – no STAY left (${b.before.holds}) and no lane takes it` : 'NO – a non-busting action existed';
}

const diffs = eng.scores.map((sc, i) => ({ d: sc - base.scores[i]!, i })).sort((a, b) => a.d - b.d);
console.log(`\n# The ${lossN} largest paired losses (${engineName} − ${baseName})\n`);
for (const { d, i } of diffs.slice(0, lossN)) {
  const ranks = decks[i]!.ranks;
  const a = play(engineName, ranks);
  const b = play(baseName, ranks);
  console.log(`## deck ${i}: ${engineName} ${a.score.toLocaleString('en-US')} vs ${baseName} ${b.score.toLocaleString('en-US')} (${d}) · busts ${a.busts} vs ${b.busts}`);
  const k = a.steps.findIndex((st, t) => b.steps[t] && st.move !== b.steps[t]!.move);
  if (k < 0) {
    console.log('  identical moves (the difference comes from where one game ended)\n');
    continue;
  }
  const st = a.steps[k]!;
  printDecision(st, `first different decision – ${baseName} played ${moveText(b.steps[k]!.move)}`);
  console.log('');
}
