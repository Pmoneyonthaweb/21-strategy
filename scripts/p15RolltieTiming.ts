/**
 * PHASE 15 – SECONDS PER ROLLOUT TIE-BREAK DECISION, single thread, on the first positions of production's own play where
 * the tie-break fires (≥ 2 non-busting root moves within the gap, ≥ 13 cards still to come).
 *
 *   npx tsx scripts/p15RolltieTiming.ts --rollouts 16,128 --gap 40 --nodes 400 --positions 5 --start 300000
 *       --out sim-results/opponent/p15-rolltie-timing.json [--order reverse] [--select spread|first] [--compare <earlier out>]
 *
 * The positions come from production (`optimal`, knob off) playing TRAIN decks from --start (line 2's development range):
 * `spread` (default) takes position j from deck start + j, the first firing one at or after card 3 + 8·j (cards to come
 * ≈ 49, 41, 33, 25, 17 – a playout's cost is proportional to the cards still to come); `first` takes the first firing
 * positions of deck start, start + 1, … in play order.
 * At each position the root values are production's own search values, and a knob-on searcher's pickBest (the one choke
 * point) is timed on them – so the time is the tie-break alone (the main search is not included). One fresh searcher
 * per rollout count. `--order reverse` times the positions last-to-first with fresh searchers: a separate process in a
 * different order must reproduce the same seeds, means and choices bit for bit (the determinism claim).
 * The output carries the command line, the commit, every position (deck, card, cards to come, candidates) and per
 * rollout count: seconds per decision, playouts, cards decided inside playouts, seconds per playout / per card.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { GAME_RULES } from '../src/config/gameRules';
import { optimalModel } from '../src/config/optimalEngine';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { compactApply, compactFromGame, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { createInitialState } from '../src/engine/gameEngine';
import { ROLLOUT_TIE_COUNTERS, type RolloutTieBreakResult } from '../src/engine/rolloutTieBreak';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { DECK_SETS } from '../src/training/seeds';
import { arg, gitCommit } from './simulate';

const rolloutCounts = (arg('rollouts', '16,128') ?? '').split(',').map(Number);
const gap = Number(arg('gap', '40'));
const nodes = Number(arg('nodes', '400'));
const want = Number(arg('positions', '5'));
const start = Number(arg('start', '300000'));
const reverse = arg('order', 'forward') === 'reverse';
const select = arg('select', 'spread')!;
if (select !== 'spread' && select !== 'first') throw new Error(`--select spread|first, got "${select}"`);
const out = arg('out');
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(optimalModel());

interface Position { deckIndex: number; card: number; toCome: number; s: CompactState; r: number; moves: Int32Array; values: Float64Array; pick: number }
const positions: Position[] = [];
// production's own line; the first rollout count's searcher probes each position (a non-firing pickBest returns at once)
const prod = createSearchV2(vm, cr, OPTIMAL_SIM_SEARCH);
const probe = createSearchV2(vm, cr, { ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 1, gap, nodes } });
const buf = new Int32Array(64);
for (let deckIndex = start; positions.length < want && deckIndex < start + 50; deckIndex++) {
  const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
  const s = compactFromGame(createInitialState(GAME_RULES), null, GAME_RULES);
  const minCard = select === 'spread' ? 3 + 8 * positions.length : 1;
  const found = positions.length;
  for (let i = 0; i < deck.length && positions.length < want && (select === 'first' || positions.length === found); i++) {
    const r = deck[i]!;
    s.deck[r]!--;
    s.n--;
    const k = prod.rootMoveList(s, r, buf);
    let m = buf[0]!;
    if (k > 1 && s.n >= 13) {
      const moves = buf.slice(0, k);
      const values = Float64Array.from(prod.search(s, r, moves, Infinity).values);
      const pick = prod.pickBest(s, r, moves, values);
      m = moves[pick]!;
      // the gate only (1 rollout: cheap) – the positions are the ones where the tie-break runs at all
      if (i + 1 >= minCard) {
        probe.pickBest(s, r, moves, values);
        if (probe.lastRolloutTieBreak) {
          const snap = createCompactState(cr.rules.columnCount);
          copyCompact(s, snap);
          positions.push({ deckIndex, card: i + 1, toCome: s.n, s: snap, r, moves, values, pick });
        }
      }
    } else if (k > 1) m = prod.chooseForSimulation(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
}
const order = reverse ? [...positions].reverse() : positions;

interface Timed { deckIndex: number; card: number; seconds: number; playouts: number; playoutCards: number; result: RolloutTieBreakResult }
const rows: { rollouts: number; gap: number; nodes: number; secondsPerDecision: number; secondsPerPlayout: number; msPerPlayoutCard: number; playoutsPerDecision: number; changed: number; policyEndgame: { decisions: number; solved: number }; timed: Timed[] }[] = [];
console.log(`rollout tie-break timing · ${positions.length} positions (TRAIN from ${start}) · gap ${gap} · ${nodes}-node policy · one thread${reverse ? ' · REVERSE order' : ''}`);
for (const n of rolloutCounts) {
  const t = createSearchV2(vm, cr, { ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: n, gap, nodes } });
  const timed: Timed[] = [];
  for (const p of order) {
    const before = { ...ROLLOUT_TIE_COUNTERS };
    const t0 = performance.now();
    t.pickBest(p.s, p.r, p.moves, p.values);
    const seconds = (performance.now() - t0) / 1000;
    const result = t.lastRolloutTieBreak!;
    timed.push({ deckIndex: p.deckIndex, card: p.card, seconds, playouts: ROLLOUT_TIE_COUNTERS.playouts - before.playouts, playoutCards: ROLLOUT_TIE_COUNTERS.playoutCards - before.playoutCards, result });
    console.log(`  N=${String(n).padStart(4)}  TRAIN ${p.deckIndex} card ${String(p.card).padStart(2)} (${p.toCome} to come) · ${result.candidates.length} candidates · ${seconds.toFixed(2)} s · means ${result.means.map((x) => x.toFixed(1)).join(' / ')} · ${result.chosen === result.pick ? 'kept' : 'CHANGED'}`);
  }
  const sec = timed.reduce((a, x) => a + x.seconds, 0);
  const play = timed.reduce((a, x) => a + x.playouts, 0);
  const cards = timed.reduce((a, x) => a + x.playoutCards, 0);
  // the determinism precondition: every in-window solve of the continuation policy completed (none fell back to its search)
  const eg = t.rolloutPolicy!.endgameStats;
  const row = { rollouts: n, gap, nodes, secondsPerDecision: sec / timed.length, secondsPerPlayout: sec / play, msPerPlayoutCard: (1000 * sec) / cards, playoutsPerDecision: play / timed.length, changed: timed.filter((x) => x.result.chosen !== x.result.pick).length, policyEndgame: { decisions: eg.decisions, solved: eg.solved }, timed };
  rows.push(row);
  console.log(`  N=${n}: ${row.secondsPerDecision.toFixed(2)} s per tie-break decision · ${row.playoutsPerDecision.toFixed(1)} playouts · ${(row.secondsPerPlayout * 1000).toFixed(1)} ms per playout · ${row.msPerPlayoutCard.toFixed(2)} ms per card decided inside a playout · ${row.changed} of ${timed.length} changed · policy in-window solves complete ${eg.solved}/${eg.decisions}\n`);
}
if (out) {
  const doc = {
    commandLine: process.argv.slice(1).join(' '),
    commit: gitCommit(),
    generatedAt: new Date().toISOString(),
    note: 'single thread; the machine was running other jobs on every core at the time (timings are upper bounds)',
    order: reverse ? 'reverse' : 'forward',
    positions: positions.map((p) => ({ deckIndex: p.deckIndex, card: p.card, toCome: p.toCome, rootMoves: p.moves.length, pick: p.pick })),
    rows,
  };
  writeFileSync(out, JSON.stringify(doc, null, 1));
  console.log(`Saved → ${out}`);
}
// --compare <earlier output>: every (rollout count, position) present in both must have the same seed, candidates, means,
// wins and choice, bit for bit (the determinism check across processes and orders)
const compare = arg('compare');
if (compare) {
  const prev = JSON.parse(readFileSync(compare, 'utf8')) as { rows: { rollouts: number; timed: Timed[] }[] };
  let same = 0;
  let differ = 0;
  for (const row of rows) {
    const other = prev.rows.find((x) => x.rollouts === row.rollouts);
    if (!other) continue;
    for (const t of row.timed) {
      const o = other.timed.find((x) => x.deckIndex === t.deckIndex && x.card === t.card);
      if (!o) continue;
      if (JSON.stringify(o.result) === JSON.stringify(t.result) && o.playouts === t.playouts && o.playoutCards === t.playoutCards) same++;
      else {
        differ++;
        console.log(`  DIFFERS: N=${row.rollouts} TRAIN ${t.deckIndex} card ${t.card}: ${JSON.stringify(o.result)} vs ${JSON.stringify(t.result)}`);
      }
    }
  }
  console.log(`compare with ${compare}: ${same} identical, ${differ} different`);
  if (differ > 0 || same === 0) process.exitCode = 1;
}
