/**
 * WHICH OF OUR ENGINE CONFIGURATIONS PLAYS MOST LIKE THE OPPONENT? (phase 13)
 *
 *   npx tsx scripts/opponentFit.ts --engines optimal,p4open,optimal@late=20x8,optimal@eg=14 [--json out.json]
 *
 * For every transcribed game (sim-results/opponent/vN.json) each engine is asked, from the opponent's OWN position
 * before every card, what it would play; the game then continues with the opponent's real move, so every engine
 * faces the identical 232 decisions he faced. Reported per engine: how many of his moves it reproduces, split by
 * phase of the deck (early / middle / last 12), and the decisions where it disagrees with him.
 *
 * Agreement is a likeness measure, not a quality measure: an engine can agree with him more and still score less.
 * Whether a configuration is BETTER is settled only by the paired benchmark on fresh decks (pairedBenchmark.ts).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { compactFromGame, moveHold, moveTarget } from '../src/engine/compactGame';
import { applyCard, createInitialState, describeMove } from '../src/engine/gameEngine';
import { optimalModel } from '../src/config/optimalEngine';
import { recommendMove } from '../src/engine/strategyEngine';
import { OPTIMAL_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { chooserFor, engineSpec } from './engines';
import { arg } from './simulate';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[] }

const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const same = (a: CardMove, b: CardMove) => JSON.stringify(a) === JSON.stringify(b);
/** Two moves are EQUIVALENT when the boards they leave behind are the same up to lane order (an empty lane is an empty lane). */
function equivalent(state: GameState, card: Rank, a: CardMove, b: CardMove): boolean {
  if (same(a, b)) return true;
  const ra = applyCard(state, card, a, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: 0 }, GAME_RULES);
  const rb = applyCard(state, card, b, { recommendedMove: null, reason: '', decisionTimeMs: null, timestamp: 0 }, GAME_RULES);
  if (!ra.ok || !rb.ok) return false;
  const key = (g: GameState) => JSON.stringify([[...g.columns].map((c) => c.join('')).sort(), g.currentScore, g.currentStreak, g.holdsUsed, g.bustsUsed]);
  return key(ra.state) === key(rb.state);
}
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });

const names = (arg('engines', 'optimal') ?? 'optimal').split(',').map((s) => s.trim()).filter(Boolean);
const decks = [1, 2, 3, 4, 5].filter((v) => existsSync(`sim-results/opponent/v${v}.json`));
const out = arg('json');
/**
 * --deep N: rate every candidate move that differs from his under the SAME N-node evaluation that rated his moves
 * (opponentCompare --nodes N, its output given by --deepRef); where the candidate plays his move it inherits his regret.
 */
const deepNodes = Number(arg('deep', '0'));
const deepRef = arg('deepRef', 'sim-results/opponent/compare-deep.json')!;
const model = optimalModel();
const EVAL_SEARCH = { ...OPTIMAL_SIM_SEARCH, nodeBudget: deepNodes, endgame: { ...OPTIMAL_SIM_SEARCH.endgame!, maxExpanded: Infinity, ponderExpanded: 0 } };
type RefRow = { i: number; regret: number | null; bestValue: number | null };
const ref: Record<string, { his: { rows: RefRow[] } }> | null = deepNodes > 0 ? (JSON.parse(readFileSync(deepRef, 'utf8')) as Record<string, { his: { rows: RefRow[] } }>) : null;
const hisRegret = (deck: number, i: number): number | null => ref?.[`v${deck}`]?.his.rows.find((r) => r.i === i)?.regret ?? null;

interface Decision { deck: number; i: number; card: Rank; cardsLeft: number; his: CardMove; state: GameState }
const decisions: Decision[] = [];
for (const v of decks) {
  const fx = JSON.parse(readFileSync(`sim-results/opponent/v${v}.json`, 'utf8')) as Fixture;
  const deck = fx.deck.toUpperCase().split('') as Rank[];
  let state = createInitialState(GAME_RULES);
  for (let i = 0; i < fx.moves.length && i < 52 && !state.gameOver; i++) {
    const his = toMove(fx.moves[i]!);
    decisions.push({ deck: v, i, card: deck[i]!, cardsLeft: 52 - i, his, state });
    const res = applyCard(state, deck[i]!, his, { recommendedMove: null, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
    if (!res.ok) throw new Error(`deck v${v} card ${i + 1}: ${res.error.message}`);
    state = res.state;
  }
}
console.log(`${decisions.length} opponent decisions from ${decks.length} games\n`);

const phase = (left: number) => (left > 34 ? 'early' : left > 12 ? 'middle' : 'last12');
const results: Record<string, unknown> = {};
console.log('engine'.padEnd(34) + 'agree   early   middle  last12   REAL disagreements – different resulting boards (deck#card card: his ← engine)');
for (const name of names) {
  const spec = engineSpec(name);
  const { choose } = chooserFor(spec);
  const t0 = performance.now();
  let agree = 0;
  const byPhase: Record<string, [number, number]> = { early: [0, 0], middle: [0, 0], last12: [0, 0] };
  const dis: string[] = [];
  let deepRegret = 0;
  let rated = 0;
  let unrated = 0;
  const worst: { where: string; regret: number }[] = [];
  for (const d of decisions) {
    const s = compactFromGame(d.state, d.card, GAME_RULES);
    const rankIndex = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'].indexOf(d.card);
    const engineMove = decode(choose(s, rankIndex));
    const ok = equivalent(d.state, d.card, engineMove, d.his);
    const ph = phase(d.cardsLeft);
    byPhase[ph]![1]++;
    if (ok) {
      agree++;
      byPhase[ph]![0]++;
    } else dis.push(`v${d.deck}#${d.i + 1} ${d.card}: ${describeMove(d.his)} ← ${describeMove(engineMove)}`);
    if (ref) {
      if (ok) {
        const r = hisRegret(d.deck, d.i);
        if (r !== null) { deepRegret += r; rated++; if (r >= 100) worst.push({ where: `v${d.deck}#${d.i + 1} (his move)`, regret: r }); } else unrated++;
      } else {
        const rec = recommendMove(d.state, d.card, { engine: 'v2', model, search: EVAL_SEARCH, timeBudgetMs: 600_000 });
        const best = rec.alternatives[0]?.value ?? rec.value;
        const mine = rec.alternatives.find((a) => same(a.move, engineMove))?.value;
        if (mine === undefined) unrated++;
        else { const r = best - mine; deepRegret += r; rated++; if (r >= 100) worst.push({ where: `v${d.deck}#${d.i + 1} ${describeMove(engineMove)}`, regret: r }); }
      }
    }
  }
  const pct = (a: [number, number]) => `${a[0]}/${a[1]}`;
  console.log(`${name.padEnd(34)}${String(agree).padStart(3)}/${decisions.length}  ${pct(byPhase.early!).padEnd(8)}${pct(byPhase.middle!).padEnd(8)}${pct(byPhase.last12!).padEnd(8)} ${dis.length} · ${dis.slice(0, 6).join(' | ')}${dis.length > 6 ? ' …' : ''}   (${((performance.now() - t0) / 1000).toFixed(0)}s)`);
  if (ref) {
    worst.sort((a, b) => b.regret - a.regret);
    console.log(`${''.padEnd(34)}deep (${deepNodes.toLocaleString()} nodes) Σ regret of ITS moves over his ${rated} rated positions: ${deepRegret.toFixed(0)}${unrated ? ` · ${unrated} unrated (move outside the evaluation's list)` : ''} · ≥100: ${worst.slice(0, 5).map((w) => `${w.where}=${w.regret.toFixed(0)}`).join(' ') || 'none'}`);
  }
  results[name] = { agree, total: decisions.length, byPhase, disagreements: dis, deep: ref ? { nodes: deepNodes, regret: deepRegret, rated, unrated, worst } : undefined };
}
if (out) writeFileSync(out, JSON.stringify(results, null, 1));
