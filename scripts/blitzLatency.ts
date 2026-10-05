/**
 * 21 Blitz LIVE-PATH LATENCY: the input-path recommendation (recommendMoveV2 with the preset's live search and time
 * budget, no background pre-search) on positions sampled from Blitz games played by the engine itself, with and
 * without an observed next card. Reports the distribution of the wall time per decision (ms) and the share of
 * decisions answered by the exact solver / the search.
 *
 *   npx tsx scripts/blitzLatency.ts --games 30 --seed 600000
 */
import { performance } from 'node:perf_hooks';
import { PRESETS } from '../src/config/presets';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../src/engine/cards';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
import { recommendMoveV2 } from '../src/engine/strategyEngineV2Live';
import { DECK_SETS } from '../src/training/seeds';
import type { GameState, Rank } from '../src/types/game';

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
}

const preset = PRESETS.blitz;
const games = Number(arg('games', '30'));
const seed0 = Number(arg('seed', '600000'));
const opts = { model: preset.model, rules: preset.rules, search: preset.liveSearch, timeBudgetMs: preset.timeBudgetMs };

const plain: number[] = [];
const known: number[] = [];
let exact = 0;
let searched = 0;
let total = 0;
let first = -1;
for (let g = 0; g < games; g++) {
  const order = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed, seed0 + g)), preset.rules);
  let state: GameState = createInitialState(preset.rules);
  for (let i = 0; i < order.length && !state.gameOver; i++) {
    const card = rankAt(order[i]!) as Rank;
    const next = i + 1 < order.length ? (rankAt(order[i + 1]!) as Rank) : null;
    const t0 = performance.now();
    const rec = recommendMoveV2(state, card, opts);
    const ms = performance.now() - t0;
    if (first < 0) first = ms;
    plain.push(ms);
    total++;
    if (rec.search?.source === 'endgame') exact++;
    else if (rec.search?.source === 'search') searched++;
    if (next && i % 3 === 0) {
      // every third decision also timed with the next card observed (a separate search, conditioned on it)
      const t1 = performance.now();
      recommendMoveV2(state, card, { ...opts, knownNext: next });
      known.push(performance.now() - t1);
    }
    const res = applyCard(state, card, rec.move, {}, preset.rules);
    if (!res.ok) throw new Error(res.error.message);
    state = res.state;
  }
}
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] ?? 0;
};
const line = (name: string, xs: number[]) =>
  `${name.padEnd(28)} n ${String(xs.length).padStart(5)} · mean ${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1)} ms · p50 ${q(xs, 0.5).toFixed(1)} · p90 ${q(xs, 0.9).toFixed(1)} · p99 ${q(xs, 0.99).toFixed(1)} · max ${Math.max(...xs).toFixed(1)}`;
console.log(`21 Blitz live path · ${games} engine games · budget ${preset.timeBudgetMs} ms · evaluator ${preset.model.name} · Node ${process.version}`);
console.log(`first recommendation of the process (cold: tables + model load): ${first.toFixed(1)} ms`);
console.log(line('plain decision', plain));
console.log(line('with observed next card', known));
console.log(`decided by: exact endgame ${((exact / total) * 100).toFixed(1)} % · search ${((searched / total) * 100).toFixed(1)} % · instant/other ${(((total - exact - searched) / total) * 100).toFixed(1)} %`);
