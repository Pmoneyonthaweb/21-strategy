/**
 * CLAIRVOYANT UPPER BOUND: the best score achievable on a deck if the whole
 * order were known in advance – an exact forward dynamic programme over the
 * known sequence (one layer of states at a time). No real strategy can beat
 * it, so it bounds how much room is left above any policy.
 *
 * Holds are allowed. Deliberate busts are NOT explored (a perfect-information
 * player who can see the future never needs to lose a life; the only busts
 * that could ever help would be replaced by a Hold or by avoiding the
 * position). This keeps the state space tractable.
 *
 *   npx tsx scripts/clairvoyant.ts --set validation --games 100 [--policy v1|v2 --model score-v2 --nodes 8000]
 */
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { GAME_RULES } from '../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { F_BUST, NUM_RANKS } from '../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { simulateGame, makeChooser } from '../src/engine/simulator';
import { loadValueModel } from '../src/engine/valueModel';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { deckSetByName } from '../src/training/seeds';
import { arg } from './simulate';

const set = deckSetByName(arg('set', 'validation')!);
const games = Number(arg('games', '100'));
const policyName = arg('policy', 'v1')!;
const modelName = arg('model');
const nodes = Number(arg('nodes', '8000'));
const cr = getCompactRules(GAME_RULES);
const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
const chooser =
  policyName === 'v2'
    ? (() => {
        const m = STRATEGY_MODELS[modelName ?? '']!;
        const s = createSearchV2(loadValueModel(m), cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes });
        return (st: CompactState, r: number) => s.chooseForSimulation(st, r);
      })()
    : makeChooser('expectimax-live', ctx, 2);

// Dense code index for compact keys.
const codeIndex = new Int32Array(1024).fill(-1);
codeIndex[0] = 0;
let ci = 1;
for (const c of cr.table.reachable) codeIndex[c] = ci++;
const indexCode = new Int32Array(ci);
for (let c = 0; c < 1024; c++) if (codeIndex[c]! >= 0) indexCode[codeIndex[c]!] = c;
const R = ci; // ≤ 512

function encode(st: CompactState): number {
  const a = codeIndex[st.cols[0]!]!,
    b = codeIndex[st.cols[1]!]!,
    c = codeIndex[st.cols[2]!]!,
    d = codeIndex[st.cols[3]!]!;
  const s = [a, b, c, d].sort((x, y) => x - y);
  let k = ((s[0]! * R + s[1]!) * R + s[2]!) * R + s[3]!;
  k = k * 4 + st.holds;
  if (cr.streakActive) k = k * 64 + Math.min(st.streak, 63);
  return k;
}
function decode(k: number, st: CompactState): void {
  if (cr.streakActive) {
    st.streak = k % 64;
    k = Math.floor(k / 64);
  } else st.streak = 0;
  st.holds = k % 4;
  k = Math.floor(k / 4);
  st.cols[3] = indexCode[k % R]!;
  k = Math.floor(k / R);
  st.cols[2] = indexCode[k % R]!;
  k = Math.floor(k / R);
  st.cols[1] = indexCode[k % R]!;
  k = Math.floor(k / R);
  st.cols[0] = indexCode[k]!;
  st.holdsUsed = GAME_RULES.maxHolds - st.holds;
  st.busts = 0;
}

/** Exact max score for a known order (no deliberate busts). */
function solveDeck(order: Uint8Array): { best: number; maxLayer: number } {
  const st = createCompactState(4);
  const deck = new Int32Array(NUM_RANKS);
  for (let r = 0; r < NUM_RANKS; r++) deck[r] = GAME_RULES.deckComposition[r]!;
  let n = order.length;
  let layer = new Map<number, number>();
  st.cols.fill(0);
  st.holds = GAME_RULES.maxHolds;
  st.holdsUsed = 0;
  st.busts = 0;
  st.streak = 0;
  layer.set(encode(st), 0);
  const buf = new Int32Array(64);
  let maxLayer = 1;
  let best = 0;
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    deck[r]!--;
    n--;
    const next = new Map<number, number>();
    for (const [k, score] of layer) {
      decode(k, st);
      st.deck.set(deck);
      st.n = n;
      st.score = score;
      const mcount = enumerateMoves(st, r, 1, cr, buf);
      for (let j = 0; j < mcount; j++) {
        const m = buf[j]!;
        const hold = moveHold(m);
        const target = moveTarget(m);
        if (hold !== target && cr.table.flags[st.cols[target]! * NUM_RANKS + r]! & F_BUST) continue; // no deliberate busts
        const savedHold = hold >= 0 ? st.cols[hold]! : 0;
        const savedTarget = st.cols[target]!;
        const holds = st.holds;
        const holdsUsed = st.holdsUsed;
        const streak = st.streak;
        compactApply(st, r, hold, target, cr);
        const sc = st.score;
        if (STEP.gameOver) {
          if (sc > best) best = sc;
        } else {
          const nk = encode(st);
          const prev = next.get(nk);
          if (prev === undefined || sc > prev) next.set(nk, sc);
        }
        if (hold >= 0) st.cols[hold] = savedHold;
        st.cols[target] = savedTarget;
        st.holds = holds;
        st.holdsUsed = holdsUsed;
        st.streak = streak;
        st.score = score;
        st.busts = 0;
      }
    }
    layer = next;
    if (layer.size > maxLayer) maxLayer = layer.size;
    if (layer.size === 0) break;
  }
  for (const v of layer.values()) if (v > best) best = v;
  return { best, maxLayer };
}

const t0 = performance.now();
let sumClair = 0;
let sumPolicy = 0;
let maxClair = 0;
let biggestLayer = 0;
const deck = new Uint8Array(cr.deckSize);
const ps = createCompactState(4);
const gaps: number[] = [];
for (let g = 0; g < games; g++) {
  shuffledDeckIndices(createRng(deriveSeed(set.seed, g)), GAME_RULES, deck);
  const { best: clair, maxLayer } = solveDeck(deck);
  biggestLayer = Math.max(biggestLayer, maxLayer);
  const pol = simulateGame(deck, chooser, ctx, ps).score;
  sumClair += clair;
  sumPolicy += pol;
  maxClair = Math.max(maxClair, clair);
  gaps.push(clair - pol);
  if ((g + 1) % 10 === 0 || g === 0) {
    console.log(`  ${g + 1}/${games} decks · clairvoyant avg ${(sumClair / (g + 1)).toFixed(0)} · ${policyName} avg ${(sumPolicy / (g + 1)).toFixed(0)} · largest layer ${biggestLayer.toLocaleString()} states · ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  }
}
gaps.sort((a, b) => a - b);
console.log(`\nClairvoyant upper bound on ${games} ${set.name} decks: mean ${(sumClair / games).toFixed(1)} · max ${maxClair}`);
console.log(`${policyName}${modelName ? `(${modelName})` : ''} on the same decks: mean ${(sumPolicy / games).toFixed(1)}`);
console.log(`Gap to perfect information: mean ${((sumClair - sumPolicy) / games).toFixed(1)} · median ${gaps[Math.floor(games / 2)]} · p90 ${gaps[Math.floor(games * 0.9)]}`);
