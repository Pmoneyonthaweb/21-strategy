/**
 * PHASE 15 / LINE 1 – FIT THE ROOT RE-RANKER TO THE ROLLOUT LABELS (pairwise ridge regression, held out by DECK).
 *
 *   npx tsx scripts/fitReranker.ts --in "sim-results/opponent/p15-rerank-labels-*.jsonl" --fit-decks 200000-200099
 *       [--folds 5] [--alphas 0.001,0.01,0.1,1,10] [--lambdas 0.25,0.5,1,2] [--gaps 200] [--held-gap 200]
 *       [--write src/strategies/generated/reranker-v1.ts] [--report <json>]
 *
 * Rows: every labelled close decision of scripts/labelPositions.ts. For each unordered pair (a, b) of labelled candidates
 * the input is φ(a) − φ(b) (src/engine/reranker.ts – the SAME function the engine evaluates at the root) and the target is
 * the paired rollout difference mean(roll_a − roll_b). A linear model without intercept (the problem is antisymmetric) is
 * fitted by ridge on standardised columns.
 *
 * SPLIT BY DECK. `--fit-decks lo-hi` names the FIT decks; every other labelled deck is HELD OUT and is touched exactly once,
 * after the model is frozen. Inside the fit decks the ridge strength α is chosen by K-fold cross-validation with the folds
 * split by deck (held-out R² of the pairwise target); the within-fit CV also prints the gain grid (α × λ × gap) for
 * reference. The model is then refitted on all fit decks with that α and, on the HELD-OUT decks, for every λ of `--lambdas`
 * at gap `--held-gap` (default 200 = every labelled candidate), the rule
 *     choose argmax(search value + λ · (w·φ_i − w·φ_prod)) among the labelled candidates (production's pick rule: argmax,
 *     then the safety tie-break within tieEpsilon – exactly reranker.rerankValues + SearchV2.pickByValue)
 * is judged on the held-out rollouts: gain = mean over held-out close decisions of mean_t(roll_chosen,t − roll_prod,t)
 * (0 where the rule keeps production's move) – unbiased, since neither w nor the choice ever saw those rollouts – with its
 * SE across decisions and clustered by deck, the switch rate and the decision accuracy against the rollout winner. Also on
 * the held-out decks: R² (model and the search-value-gap-only baseline), the correlation between the model's predicted
 * advantage over production and the observed rollout difference (and the same for the search value gap, the partial
 * correlation beyond the gap, the ceiling the label noise allows, deck-bootstrap CIs), and the split-half rollout vote.
 * The weights fitted on the fit decks are written to the generated file with provenance and the verdict: RECOMMENDED only
 * if some λ has a held-out gain whose 95 % CI (the larger of the two SEs) lies above zero.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { GAME_RULES } from '../src/config/gameRules';
import { compactApply, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget } from '../src/engine/compactGame';
import { F_BUST, RANK_STRIDE } from '../src/engine/columnTable';
import { OPTIMAL_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { RERANK_FEATURE_NAMES, RERANK_NF, rerankFeatures } from '../src/engine/reranker';
import { arg, gitCommit } from './simulate';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

interface MoveRow { m: number; hold: number; target: number; value: number; scores: boolean; points: number; five: boolean; bust: boolean; cand: boolean; roll?: number[]; mean?: number; se?: number }
interface PosRow { t: 'pos'; deck: number; card: number; n: number; streak: number; holds: number; holdsUsed: number; busts: number; score: number; cols: number[]; lanes: string[]; left: number[]; r: number; rank: string; depth: number; nodes: number; k: number; gap: number; moves: MoveRow[]; prod: number; best: number; rollBest: number; rollAdv: number; rollAdvSe: number }
interface GameRow { t: 'game'; deck: number; score: number; decisions: number; pastGate: number; close: number; labelled: number; playouts: number; seconds: number }
interface HeaderRow { t: 'header'; commandLine: string; deckRange: [number, number]; startIndex: number; games: number; gap: number; rollouts: number; top: number; policy: string; engine: string; set: string }

const cr = getCompactRules(GAME_RULES);
const inSpec = arg('in', 'sim-results/opponent/p15-rerank-labels-*.jsonl')!;
const K = Number(arg('folds', '5'));
const alphas = (arg('alphas', '0.001,0.01,0.1,1,10') ?? '').split(',').map(Number);
const lambdas = (arg('lambdas', '0.25,0.5,1,2') ?? '').split(',').map(Number);
const gaps = (arg('gaps', '200') ?? '').split(',').map(Number);
const heldGap = Number(arg('held-gap', '200'));
/** FIT decks "lo-hi" (inclusive); every other labelled deck is held out. */
const fitSpec = arg('fit-decks', '200000-200099')!;
const [fitLo, fitHi] = fitSpec.split('-').map(Number) as [number, number];
if (!(Number.isInteger(fitLo) && Number.isInteger(fitHi) && fitLo <= fitHi)) throw new Error(`--fit-decks: want "lo-hi", got "${fitSpec}"`);
const isFitDeck = (d: number): boolean => d >= fitLo && d <= fitHi;
const writeTo = arg('write');
const reportTo = arg('report');
const minN = Number(arg('min-cards', '13'));
/** Ablation: features to drop (their column is zeroed, so their weight is 0), e.g. --drop gapToBest or --drop "all-but:gapToBest". */
const dropSpec = arg('drop', '') ?? '';
const dropped = new Set<number>();
if (dropSpec.startsWith('all-but:')) {
  const keep = new Set(dropSpec.slice(8).split(',').map((s) => s.trim()));
  RERANK_FEATURE_NAMES.forEach((f, i) => {
    if (!keep.has(f)) dropped.add(i);
  });
} else if (dropSpec) {
  for (const f of dropSpec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const i = RERANK_FEATURE_NAMES.indexOf(f);
    if (i < 0) throw new Error(`--drop: unknown feature "${f}"`);
    dropped.add(i);
  }
}

/** Expand a comma list of paths, each possibly with a `*` in its basename. */
function expand(spec: string): string[] {
  const out: string[] = [];
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!part.includes('*')) {
      out.push(part);
      continue;
    }
    const dir = dirname(part);
    const re = new RegExp(`^${basename(part).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) if (re.test(f)) out.push(join(dir, f));
  }
  return out;
}

const files = expand(inSpec);
if (files.length === 0) throw new Error(`no input files match ${inSpec}`);
const positions: PosRow[] = [];
const games: GameRow[] = [];
const headers: HeaderRow[] = [];
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as { t: string };
    if (row.t === 'pos') positions.push(row as PosRow);
    else if (row.t === 'game') games.push(row as GameRow);
    else if (row.t === 'header') headers.push(row as HeaderRow);
  }
}
const finished = new Set(games.map((g) => g.deck));
const rows = positions.filter((p) => finished.has(p.deck) && p.n >= minN && p.moves.filter((m) => m.cand).length >= 2);
const decks = [...new Set(rows.map((p) => p.deck))].sort((a, b) => a - b);
const N = rows[0]?.moves.find((m) => m.cand)?.roll?.length ?? 0;
console.log(`${files.length} files · ${games.length} finished games (decks ${decks[0]} … ${decks[decks.length - 1]}) · ${rows.length} labelled close decisions on ${decks.length} decks · ${N} paired rollouts each`);
const perGame = {
  decisions: games.reduce((a, g) => a + g.decisions, 0) / games.length,
  pastGate: games.reduce((a, g) => a + g.pastGate, 0) / games.length,
  close: games.reduce((a, g) => a + g.close, 0) / games.length,
  labelled: games.reduce((a, g) => a + g.labelled, 0) / games.length,
  seconds: games.reduce((a, g) => a + g.seconds, 0) / games.length,
  meanScore: games.reduce((a, g) => a + g.score, 0) / games.length,
};
console.log(`per game: ${perGame.decisions.toFixed(1)} decisions · ${perGame.pastGate.toFixed(1)} past the gate · ${perGame.close.toFixed(2)} close (gap ≤ ${headers[0]?.gap}) · ${perGame.labelled.toFixed(2)} labelled · production mean score ${perGame.meanScore.toFixed(0)} · ${perGame.seconds.toFixed(0)} s/game`);

// ---- features of every candidate --------------------------------------------------------------------------------------
interface Cand { idx: number; phi: Float64Array; value: number; mean: number; roll: number[]; gap: number; tieKey: number }
interface Pos { row: PosRow; deck: number; cands: Cand[]; prod: number /* index into cands */; top: number }
const s = createCompactState(GAME_RULES.columnCount);
const scratch = createCompactState(GAME_RULES.columnCount);
/** SearchV2.tieKey: keep the STAY (×1000), then the number of remaining cards with a safe landing after the move. */
function tieKeyOf(st: typeof s, r: number, m: number): number {
  copyCompact(st, scratch);
  compactApply(scratch, r, moveHold(m), moveTarget(m), cr);
  let safe = 0;
  for (let r2 = 0; r2 < NR; r2++) {
    const k = scratch.deck[r2]!;
    if (k === 0) continue;
    for (let c = 0; c < scratch.cols.length; c++) if (!(cr.table.flags[scratch.cols[c]! * RANK_STRIDE + r2]! & F_BUST)) { safe += k; break; }
  }
  return (moveHold(m) >= 0 ? 0 : 1000) + safe;
}
const TIE_EPS = OPTIMAL_SIM_SEARCH.tieEpsilon ?? 1;
/** Production's pick rule (SearchV2.pickByValue) over the candidates in move order: argmax first-wins, then the safety tie-break within tieEpsilon. */
function pickLikeProduction(cands: Cand[], vals: number[]): number {
  let best = 0;
  for (let i = 1; i < cands.length; i++) if (vals[i]! > vals[best]!) best = i;
  let pick = best;
  let pickKey = cands[best]!.tieKey;
  for (let i = 0; i < cands.length; i++) {
    if (i === best || vals[best]! - vals[i]! > TIE_EPS) continue;
    if (cands[i]!.tieKey > pickKey) { pick = i; pickKey = cands[i]!.tieKey; }
  }
  return pick;
}
const data: Pos[] = rows.map((row) => {
  s.cols.set(row.cols);
  s.deck.set(row.left);
  s.n = row.n;
  s.holds = row.holds;
  s.holdsUsed = row.holdsUsed;
  s.busts = row.busts;
  s.streak = row.streak;
  s.score = row.score;
  const top = Math.max(...row.moves.map((m) => m.value));
  const cands: Cand[] = [];
  row.moves.forEach((m, idx) => {
    if (!m.cand) return;
    const phi = Float64Array.from(rerankFeatures(cr, s, row.r, m.m, top - m.value, new Float64Array(RERANK_NF)));
    for (const i of dropped) phi[i] = 0;
    cands.push({ idx, phi, value: m.value, mean: m.mean!, roll: m.roll!, gap: top - m.value, tieKey: tieKeyOf(s, row.r, m.m) });
  });
  const prod = cands.findIndex((c) => c.idx === row.prod);
  if (prod < 0) throw new Error(`deck ${row.deck} card ${row.card}: production's move is not a labelled candidate`);
  return { row, deck: row.deck, cands, prod, top };
});
// Production's pick rule restricted to the labelled candidates must give production's own move (else a "switch" could come
// from the restriction instead of the prediction); and the engine's candidate set (every non-busting move within the gap)
// can be larger than the labelled one (top 3 + production) – count how often, since offline only labelled moves can win.
const prodMismatch = data.filter((p) => pickLikeProduction(p.cands, p.cands.map((c) => c.value)) !== p.prod).length;
const unlabelledEligible = (ps: Pos[], gap: number): number =>
  ps.filter((p) => p.row.moves.some((m) => !m.cand && !m.bust && p.top - m.value <= gap)).length;
console.log(`production's pick rule on the labelled candidates reproduces production's move in ${data.length - prodMismatch} / ${data.length} decisions`);
const fitData = data.filter((p) => isFitDeck(p.deck));
const heldData = data.filter((p) => !isFitDeck(p.deck));
const fitDeckList = [...new Set(fitData.map((p) => p.deck))].sort((a, b) => a - b);
const heldDeckList = [...new Set(heldData.map((p) => p.deck))].sort((a, b) => a - b);
if (fitData.length === 0 || heldData.length === 0) throw new Error(`--fit-decks ${fitSpec}: ${fitData.length} fit and ${heldData.length} held-out decisions – need both`);
console.log(`FIT decks ${fitDeckList[0]} … ${fitDeckList[fitDeckList.length - 1]} (${fitDeckList.length} decks, ${fitData.length} decisions) · HELD-OUT decks ${heldDeckList[0]} … ${heldDeckList[heldDeckList.length - 1]} (${heldDeckList.length} decks, ${heldData.length} decisions)`);

// ---- pairwise design ----------------------------------------------------------------------------------------------------
interface Pair { pos: Pos; x: Float64Array; y: number; varY: number }
const pairsOf = (ps: Pos[]): Pair[] => {
  const out: Pair[] = [];
  for (const p of ps) {
    for (let a = 0; a < p.cands.length; a++) {
      for (let b = a + 1; b < p.cands.length; b++) {
        const ca = p.cands[a]!;
        const cb = p.cands[b]!;
        const x = new Float64Array(RERANK_NF);
        for (let i = 0; i < RERANK_NF; i++) x[i] = ca.phi[i]! - cb.phi[i]!;
        const d = ca.roll.map((v, t) => v - cb.roll[t]!);
        const y = d.reduce((u, v) => u + v, 0) / d.length;
        const varY = d.reduce((u, v) => u + (v - y) ** 2, 0) / Math.max(1, d.length - 1) / d.length;
        out.push({ pos: p, x, y, varY });
      }
    }
  }
  return out;
};

/** Ridge without intercept on standardised columns; returns weights in the ORIGINAL feature units. */
function ridge(pairs: Pair[], alpha: number): Float64Array {
  const nf = RERANK_NF;
  const scale = new Float64Array(nf);
  for (const p of pairs) for (let i = 0; i < nf; i++) scale[i]! += p.x[i]! * p.x[i]!;
  for (let i = 0; i < nf; i++) scale[i] = Math.sqrt(scale[i]! / Math.max(1, pairs.length));
  const A = Array.from({ length: nf }, () => new Float64Array(nf));
  const b = new Float64Array(nf);
  const z = new Float64Array(nf);
  for (const p of pairs) {
    for (let i = 0; i < nf; i++) z[i] = scale[i]! > 0 ? p.x[i]! / scale[i]! : 0;
    for (let i = 0; i < nf; i++) {
      if (z[i] === 0) continue;
      b[i]! += z[i]! * p.y;
      const Ai = A[i]!;
      for (let j = 0; j < nf; j++) Ai[j]! += z[i]! * z[j]!;
    }
  }
  const lam = alpha * pairs.length; // α per pair, so its meaning does not change with the data size
  for (let i = 0; i < nf; i++) A[i]![i]! += lam + (scale[i]! > 0 ? 0 : 1);
  // Gaussian elimination with partial pivoting (40 × 40)
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < nf; c++) {
    let piv = c;
    for (let r = c + 1; r < nf; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < nf; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      if (f === 0) continue;
      for (let j = c; j <= nf; j++) M[r]![j]! -= f * M[c]![j]!;
    }
  }
  const w = new Float64Array(nf);
  for (let i = 0; i < nf; i++) w[i] = scale[i]! > 0 && Math.abs(M[i]![i]!) > 1e-12 ? M[i]![nf]! / M[i]![i]! / scale[i]! : 0;
  return w;
}
const dot = (w: Float64Array, x: Float64Array): number => {
  let v = 0;
  for (let i = 0; i < RERANK_NF; i++) v += w[i]! * x[i]!;
  return v;
};

// ---- evaluation on a set of positions ------------------------------------------------------------------------------------
interface Eval { positions: number; r2: number; r2Attainable: number; accProd: number; accValue: number; acc: number; gain: number; gainSe: number; gainSeCluster: number; changed: number; ceilingNaive: number; ceilingSplit: number }

/**
 * The ceiling of any re-ranker on these positions: the advantage of the rollout-best candidate over production's choice.
 * The naive figure (chosen and measured on the same N continuations) carries the winner's curse; choosing on the first k
 * continuations and measuring on the other N − k (and the reverse, averaged) is honest but chooses with less information –
 * the true ceiling of a perfect re-ranker lies between the largest split figure and the naive one. Also the label noise.
 */
function ceilings(ps: Pos[]): { naive: number; byK: Record<number, number>; meanPairSe: number; meanAbsValueGap: number; meanCands: number } {
  let naive = 0;
  const byK: Record<number, number> = {};
  const ks = [8, 16, 24].filter((k) => k < N);
  for (const k of ks) byK[k] = 0;
  let seSum = 0;
  let seCount = 0;
  let gapSum = 0;
  let gapCount = 0;
  let cands = 0;
  for (const p of ps) {
    const pr = p.cands[p.prod]!.roll;
    let rollBest = 0;
    for (let i = 1; i < p.cands.length; i++) if (p.cands[i]!.mean > p.cands[rollBest]!.mean) rollBest = i;
    naive += p.cands[rollBest]!.roll.reduce((u, v, t) => u + v - pr[t]!, 0) / N;
    const meanOn = (c: Cand, from: number, to: number) => c.roll.slice(from, to).reduce((u, v) => u + v, 0) / (to - from);
    for (const k of ks) {
      // choose on [0, k), measure on [k, N); and choose on [N − k, N), measure on [0, N − k)
      let c1 = 0;
      for (let i = 1; i < p.cands.length; i++) if (meanOn(p.cands[i]!, 0, k) > meanOn(p.cands[c1]!, 0, k)) c1 = i;
      let c2 = 0;
      for (let i = 1; i < p.cands.length; i++) if (meanOn(p.cands[i]!, N - k, N) > meanOn(p.cands[c2]!, N - k, N)) c2 = i;
      const g1 = p.cands[c1]!.roll.slice(k, N).reduce((u, v, t) => u + v - pr[k + t]!, 0) / (N - k);
      const g2 = p.cands[c2]!.roll.slice(0, N - k).reduce((u, v, t) => u + v - pr[t]!, 0) / (N - k);
      byK[k]! += (g1 + g2) / 2;
    }
    cands += p.cands.length;
    for (let i = 0; i < p.cands.length; i++) {
      if (i === p.prod) continue;
      const d = p.cands[i]!.roll.map((v, t) => v - pr[t]!);
      const m = d.reduce((u, v) => u + v, 0) / N;
      seSum += Math.sqrt(d.reduce((u, v) => u + (v - m) ** 2, 0) / (N - 1) / N);
      seCount++;
      gapSum += Math.abs(p.cands[i]!.value - p.cands[p.prod]!.value);
      gapCount++;
    }
  }
  const n = ps.length;
  for (const k of ks) byK[k]! /= n;
  return { naive: naive / n, byK, meanPairSe: seSum / seCount, meanAbsValueGap: gapSum / gapCount, meanCands: cands / n };
}

function evaluate(ps: Pos[], w: Float64Array, lambda: number, gap: number): Eval {
  const pairs = pairsOf(ps);
  let ssRes = 0;
  let ssTot = 0;
  let noise = 0;
  for (const p of pairs) {
    const pred = dot(w, p.x);
    ssRes += (p.y - pred) ** 2;
    ssTot += p.y * p.y;
    noise += p.varY;
  }
  let accProd = 0;
  let accValue = 0;
  let acc = 0;
  let changed = 0;
  const gains: number[] = [];
  const byDeck = new Map<number, number[]>();
  let ceilN = 0;
  let ceilS = 0;
  const half = Math.floor(N / 2);
  for (const p of ps) {
    const inGap = p.cands.map((_, i) => i).filter((i) => p.cands[i]!.gap <= gap || i === p.prod);
    let rollBest = 0;
    for (let i = 1; i < p.cands.length; i++) if (p.cands[i]!.mean > p.cands[rollBest]!.mean) rollBest = i;
    let valueBest = 0;
    for (let i = 1; i < p.cands.length; i++) if (p.cands[i]!.value > p.cands[valueBest]!.value) valueBest = i;
    // exactly the engine's mechanics (reranker.rerankValues + SearchV2.pickByValue): candidates within the gap are re-valued
    // relative to production's pick, the rest keep their raw values, then argmax + the safety tie-break decide
    const predProd = dot(w, p.cands[p.prod]!.phi);
    const adjusted = p.cands.map((c, i) => (inGap.includes(i) && i !== p.prod ? c.value + lambda * (dot(w, c.phi) - predProd) : c.value));
    const pick = lambda === 0 ? p.prod : pickLikeProduction(p.cands, adjusted);
    if (p.prod === rollBest) accProd++;
    if (valueBest === rollBest) accValue++;
    if (pick === rollBest) acc++;
    if (pick !== p.prod) changed++;
    const pr = p.cands[p.prod]!.roll;
    const ch = p.cands[pick]!.roll;
    const g = ch.reduce((u, v, t) => u + v - pr[t]!, 0) / N;
    gains.push(g);
    (byDeck.get(p.deck) ?? byDeck.set(p.deck, []).get(p.deck)!).push(g);
    // ceiling: rollout-best over production, naive and split-half (choose on one half, measure on the other, both ways)
    ceilN += p.cands[rollBest]!.roll.reduce((u, v, t) => u + v - pr[t]!, 0) / N;
    const meanOn = (c: Cand, from: number, to: number) => c.roll.slice(from, to).reduce((u, v) => u + v, 0) / (to - from);
    let s1 = 0;
    for (let i = 1; i < p.cands.length; i++) if (meanOn(p.cands[i]!, 0, half) > meanOn(p.cands[s1]!, 0, half)) s1 = i;
    let s2 = 0;
    for (let i = 1; i < p.cands.length; i++) if (meanOn(p.cands[i]!, half, N) > meanOn(p.cands[s2]!, half, N)) s2 = i;
    const g1 = p.cands[s1]!.roll.slice(half, N).reduce((u, v, t) => u + v - pr[half + t]!, 0) / (N - half);
    const g2 = p.cands[s2]!.roll.slice(0, half).reduce((u, v, t) => u + v - pr[t]!, 0) / half;
    ceilS += (g1 + g2) / 2;
  }
  const n = ps.length;
  const gain = gains.reduce((a, b) => a + b, 0) / n;
  const gainSe = Math.sqrt(gains.reduce((a, g) => a + (g - gain) ** 2, 0) / Math.max(1, n - 1) / n);
  // cluster-robust SE by deck: sum of gains per deck as independent units
  const sums = [...byDeck.values()].map((gs) => gs.reduce((a, b) => a + b, 0));
  const counts = [...byDeck.values()].map((gs) => gs.length);
  const D = sums.length;
  let vc = 0;
  for (let d = 0; d < D; d++) vc += (sums[d]! - gain * counts[d]!) ** 2;
  const gainSeCluster = Math.sqrt(vc) / n;
  return { positions: n, r2: 1 - ssRes / ssTot, r2Attainable: 1 - noise / ssTot, accProd: accProd / n, accValue: accValue / n, acc: acc / n, gain, gainSe, gainSeCluster, changed: changed / n, ceilingNaive: ceilN / n, ceilingSplit: ceilS / n };
}

// ---- the ceiling and the label noise, all positions --------------------------------------------------------------------------
if (dropped.size > 0) console.log(`ablation: ${dropped.size} features dropped (${[...dropped].map((i) => RERANK_FEATURE_NAMES[i]).join(', ')})`);
{
  // which feature differences actually vary between candidates (RMS over pairs)
  const pairs = pairsOf(data);
  const rms = RERANK_FEATURE_NAMES.map((f, i) => `${f} ${Math.sqrt(pairs.reduce((a, p) => a + p.x[i]! ** 2, 0) / pairs.length).toFixed(2)}`);
  console.log(`RMS of the pairwise feature differences: ${rms.join(' · ')}`);
}
const ceil = ceilings(data);
console.log(`\nceiling (rollout-best candidate over production's choice, points per close decision): naive ${ceil.naive.toFixed(1)} · chosen on ${Object.keys(ceil.byK).join(' / ')} of ${N} continuations and measured on the rest: ${Object.values(ceil.byK).map((v) => v.toFixed(1)).join(' / ')}`);
console.log(`label noise: mean paired SE of a candidate vs production ${ceil.meanPairSe.toFixed(1)} points (N = ${N}) · mean |search value gap| to production ${ceil.meanAbsValueGap.toFixed(1)} · ${ceil.meanCands.toFixed(2)} candidates per decision`);

// ---- cross-validation by deck INSIDE the fit decks (α; the gain grid is printed for reference only) ---------------------------
const foldOf = new Map<number, number>();
fitDeckList.forEach((d, i) => foldOf.set(d, i % K));
const cv: Record<string, Eval> = {};
const cvFold: Record<string, Eval[]> = {};
console.log(`\n${K}-fold cross-validation by deck INSIDE the ${fitDeckList.length} fit decks (α × λ × gap) – out-of-fold results pooled:`);
console.log('  alpha   lambda   gap   positions   R²      R²att   acc prod / value / rerank   changed   gain/decision ± SE (cluster)   ceiling naive / split');
for (const alpha of alphas) {
  const wByFold: Float64Array[] = [];
  for (let f = 0; f < K; f++) wByFold.push(ridge(pairsOf(fitData.filter((p) => foldOf.get(p.deck) !== f)), alpha));
  for (const lambda of lambdas) {
    for (const gap of gaps) {
      const evals: Eval[] = [];
      for (let f = 0; f < K; f++) {
        const held = fitData.filter((p) => foldOf.get(p.deck) === f);
        if (held.length === 0) continue;
        evals.push(evaluate(held, wByFold[f]!, lambda, gap));
      }
      // pool: position-weighted means; SEs combined as sqrt(Σ (SE_f · n_f)²) / n
      const n = evals.reduce((a, e) => a + e.positions, 0);
      const wm = (key: keyof Eval) => evals.reduce((a, e) => a + (e[key] as number) * e.positions, 0) / n;
      const pooled: Eval = {
        positions: n, r2: wm('r2'), r2Attainable: wm('r2Attainable'), accProd: wm('accProd'), accValue: wm('accValue'), acc: wm('acc'), gain: wm('gain'),
        gainSe: Math.sqrt(evals.reduce((a, e) => a + (e.gainSe * e.positions) ** 2, 0)) / n, gainSeCluster: Math.sqrt(evals.reduce((a, e) => a + (e.gainSeCluster * e.positions) ** 2, 0)) / n,
        changed: wm('changed'), ceilingNaive: wm('ceilingNaive'), ceilingSplit: wm('ceilingSplit'),
      };
      const key = `a${alpha}_l${lambda}_g${gap}`;
      cv[key] = pooled;
      cvFold[key] = evals;
      console.log(
        `  ${String(alpha).padEnd(7)} ${String(lambda).padEnd(8)} ${String(gap).padEnd(5)} ${String(n).padStart(9)}   ${pooled.r2.toFixed(3).padStart(6)}  ${pooled.r2Attainable.toFixed(3).padStart(6)}   ${(100 * pooled.accProd).toFixed(1)} / ${(100 * pooled.accValue).toFixed(1)} / ${(100 * pooled.acc).toFixed(1)} %        ${(100 * pooled.changed).toFixed(1).padStart(5)} %   ${pooled.gain >= 0 ? '+' : ''}${pooled.gain.toFixed(1)} ± ${pooled.gainSe.toFixed(1)} (${pooled.gainSeCluster.toFixed(1)})      ${pooled.ceilingNaive.toFixed(1)} / ${pooled.ceilingSplit.toFixed(1)}`,
      );
    }
  }
}
// SELECTION (fit decks only): α by the out-of-fold R² of the pairwise target – it does not depend on λ or the gap, so no
// gain figure is maximised anywhere; λ is NOT selected at all: every λ of the grid is reported on the held-out decks.
const parse = (key: string) => key.slice(1).split(/_[lg]/).map(Number) as [number, number, number];
let alphaStar = alphas[0]!;
let bestR2 = -Infinity;
for (const [key, e] of Object.entries(cv)) {
  const [a] = parse(key);
  if (e.r2 > bestR2) {
    bestR2 = e.r2;
    alphaStar = a;
  }
}
console.log(`\nα ${alphaStar} (best out-of-fold R² ${bestR2.toFixed(3)} inside the fit decks)`);

// ---- the frozen model: all fit decks, α* ---------------------------------------------------------------------------------------
const fitPairs = pairsOf(fitData);
const wFit = ridge(fitPairs, alphaStar);
// baseline: the search's own value gap alone, y ≈ c · (gapToBest_a − gapToBest_b), least squares on the fit decks
const gi = RERANK_FEATURE_NAMES.indexOf('gapToBest');
const gapDen = fitPairs.reduce((a, p) => a + p.x[gi]! ** 2, 0);
const cGap = gapDen > 0 ? fitPairs.reduce((a, p) => a + p.x[gi]! * p.y, 0) / gapDen : 0;
const wGap = new Float64Array(RERANK_NF);
wGap[gi] = cGap;
const train = evaluate(fitData, wFit, 0, heldGap);
const trainGap = evaluate(fitData, wGap, 0, heldGap);
console.log(`\nFIT decks, in sample (α ${alphaStar}, ${fitPairs.length} pairs): R² ${train.r2.toFixed(3)} (label noise allows ${train.r2Attainable.toFixed(3)}) · search-value-gap-only baseline R² ${trainGap.r2.toFixed(3)} (${(-cGap / 1000).toFixed(3)} rollout points per point of search value difference)`);
console.log('(R² here is 1 − Σ(y − ŷ)² / Σ y² over candidate pairs – no intercept, the null prediction is 0: most of it is the value gap)');

// ---- correlations between the predicted and the observed advantage over production's move --------------------------------------
interface Corr { pairs: number; r: number; rCi: [number, number]; rGap: number; rGapCi: [number, number]; rModelGap: number; partial: number; partialCi: [number, number]; attainable: number; slope: number; meanObserved: number; meanPred: number }
function pearson(x: readonly number[], y: readonly number[]): number {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i]! - mx) * (y[i]! - my);
    sxx += (x[i]! - mx) ** 2;
    syy += (y[i]! - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}
const partialOf = (rxy: number, rxv: number, ryv: number): number => (rxy - rxv * ryv) / Math.sqrt(Math.max(1e-12, (1 - rxv * rxv) * (1 - ryv * ryv)));
/** Seeded PRNG for the deck bootstrap (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * One entry per (decision, labelled candidate other than production's move): x = the model's predicted advantage over
 * production (w·φ_i − w·φ_prod), v = the search value difference (value_i − value_prod), y = the observed paired rollout
 * difference mean_t(roll_i − roll_prod). r = corr(x, y); rGap = corr(v, y); partial = corr(x, y | v); attainable = the largest
 * |corr| any predictor could reach against labels this noisy (√(signal variance / observed variance)); slope = the
 * regression of y on x (1 = the predictions have the right size). CIs: 1,000 deck-bootstrap resamples, percentile.
 */
function correlations(ps: Pos[], w: Float64Array): Corr {
  const byDeck = new Map<number, { x: number; v: number; y: number; nv: number }[]>();
  for (const p of ps) {
    const pc = p.cands[p.prod]!;
    const predProd = dot(w, pc.phi);
    const list = byDeck.get(p.deck) ?? byDeck.set(p.deck, []).get(p.deck)!;
    for (let i = 0; i < p.cands.length; i++) {
      if (i === p.prod) continue;
      const c = p.cands[i]!;
      const d = c.roll.map((u, t) => u - pc.roll[t]!);
      const y = d.reduce((a, b) => a + b, 0) / N;
      const nv = d.reduce((a, b) => a + (b - y) ** 2, 0) / (N - 1) / N;
      list.push({ x: dot(w, c.phi) - predProd, v: c.value - pc.value, y, nv });
    }
  }
  const stats = (entries: { x: number; v: number; y: number; nv: number }[]) => {
    const x = entries.map((e) => e.x);
    const v = entries.map((e) => e.v);
    const y = entries.map((e) => e.y);
    const rxy = pearson(x, y);
    const rvy = pearson(v, y);
    const rxv = pearson(x, v);
    return { rxy, rvy, rxv, partial: partialOf(rxy, rxv, rvy) };
  };
  const all = [...byDeck.values()].flat();
  const s0 = stats(all);
  const y = all.map((e) => e.y);
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  const varY = y.reduce((a, b) => a + (b - my) ** 2, 0) / (y.length - 1);
  const noise = all.reduce((a, e) => a + e.nv, 0) / all.length;
  const x = all.map((e) => e.x);
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const sxx = x.reduce((a, b) => a + (b - mx) ** 2, 0);
  const slope = sxx > 0 ? x.reduce((a, b, i) => a + (b - mx) * (y[i]! - my), 0) / sxx : 0;
  const deckKeys = [...byDeck.keys()];
  const rng = mulberry32(0x15_0001);
  const boots = { r: [] as number[], rGap: [] as number[], partial: [] as number[] };
  for (let b = 0; b < 1000; b++) {
    const sample: { x: number; v: number; y: number; nv: number }[] = [];
    for (let j = 0; j < deckKeys.length; j++) sample.push(...byDeck.get(deckKeys[Math.floor(rng() * deckKeys.length)]!)!);
    const st = stats(sample);
    boots.r.push(st.rxy);
    boots.rGap.push(st.rvy);
    boots.partial.push(st.partial);
  }
  const ci = (xs: number[]): [number, number] => {
    const sorted = [...xs].sort((a, b) => a - b);
    return [sorted[Math.floor(0.025 * sorted.length)]!, sorted[Math.ceil(0.975 * sorted.length) - 1]!];
  };
  return {
    pairs: all.length, r: s0.rxy, rCi: ci(boots.r), rGap: s0.rvy, rGapCi: ci(boots.rGap), rModelGap: s0.rxv, partial: s0.partial, partialCi: ci(boots.partial),
    attainable: Math.sqrt(Math.max(0, varY - noise) / varY), slope, meanObserved: my, meanPred: mx,
  };
}

// ---- HELD-OUT decks: touched once, with the frozen model --------------------------------------------------------------------------
const fmt = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
const heldR2 = evaluate(heldData, wFit, 0, heldGap);
const heldGapOnly = evaluate(heldData, wGap, 0, heldGap);
const corrHeld = correlations(heldData, wFit);
const corrFit = correlations(fitData, wFit);
const ceilHeld = ceilings(heldData);
console.log(`\n==== HELD-OUT decks ${heldDeckList[0]} … ${heldDeckList[heldDeckList.length - 1]} (${heldDeckList.length} decks, ${heldData.length} close decisions, never seen by the fit) ====`);
console.log(`R² ${heldR2.r2.toFixed(3)} (label noise allows ${heldR2.r2Attainable.toFixed(3)}) · search-value-gap-only baseline R² ${heldGapOnly.r2.toFixed(3)}`);
console.log(`prediction vs observed rollout difference (candidate − production, ${corrHeld.pairs} pairs): r ${corrHeld.r.toFixed(3)} [${corrHeld.rCi[0].toFixed(3)}, ${corrHeld.rCi[1].toFixed(3)}] · search value gap alone r ${corrHeld.rGap.toFixed(3)} [${corrHeld.rGapCi[0].toFixed(3)}, ${corrHeld.rGapCi[1].toFixed(3)}] · corr(prediction, value gap) ${corrHeld.rModelGap.toFixed(3)}`);
console.log(`  partial r of the prediction beyond the value gap ${corrHeld.partial.toFixed(3)} [${corrHeld.partialCi[0].toFixed(3)}, ${corrHeld.partialCi[1].toFixed(3)}] · largest |r| these labels allow ${corrHeld.attainable.toFixed(3)} · slope of observed on predicted ${corrHeld.slope.toFixed(2)} · mean observed ${fmt(corrHeld.meanObserved)} / predicted ${fmt(corrHeld.meanPred)}`);
console.log(`  (fit decks, in sample: r ${corrFit.r.toFixed(3)} · value gap r ${corrFit.rGap.toFixed(3)} · partial ${corrFit.partial.toFixed(3)} · slope ${corrFit.slope.toFixed(2)})`);
console.log(`rollout vote on the same held-out decisions (best of 16 continuations, judged on the other 16, both ways): ${fmt(ceilHeld.byK[16] ?? NaN)} per close decision · naive (chosen and judged on all ${N}) ${fmt(ceilHeld.naive)}`);
const unlabelled = unlabelledEligible(heldData, heldGap);
console.log(`the engine's candidate set would be larger than the labelled one in ${unlabelled} / ${heldData.length} held-out decisions (non-busting moves within ${heldGap} beyond the labelled top 3) – offline only labelled moves can be chosen`);

console.log(`\nargmax(search value + λ·prediction) among the labelled candidates within ${heldGap} points (held-out rollouts judge it):`);
console.log('  lambda   gain/decision   SE (cluster by deck)   95 % CI (larger SE)     switch rate   gain per switch   acc prod / rerank vs rollout winner');
interface HeldRow { lambda: number; gap: number; positions: number; gain: number; se: number; seCluster: number; ci95: [number, number]; switchRate: number; gainPerSwitch: number; accProd: number; acc: number }
const heldRowOf = (lambda: number, gap: number): HeldRow => {
  const e = evaluate(heldData, wFit, lambda, gap);
  const seMax = Math.max(e.gainSe, e.gainSeCluster);
  return { lambda, gap, positions: e.positions, gain: e.gain, se: e.gainSe, seCluster: e.gainSeCluster, ci95: [e.gain - 1.96 * seMax, e.gain + 1.96 * seMax], switchRate: e.changed, gainPerSwitch: e.changed > 0 ? e.gain / e.changed : 0, accProd: e.accProd, acc: e.acc };
};
const printRow = (h: HeldRow) =>
  console.log(
    `  ${String(h.lambda).padEnd(8)} ${fmt(h.gain).padStart(9)}       ${h.se.toFixed(1).padStart(5)} (${h.seCluster.toFixed(1)})           [${fmt(h.ci95[0])}, ${fmt(h.ci95[1])}]`.padEnd(88) +
      `${(100 * h.switchRate).toFixed(1).padStart(5)} %      ${fmt(h.gainPerSwitch).padStart(7)}          ${(100 * h.accProd).toFixed(1)} / ${(100 * h.acc).toFixed(1)} %${h.gap !== heldGap ? `   (gap ${h.gap})` : ''}`,
  );
const heldRows = lambdas.map((l) => heldRowOf(l, heldGap));
for (const h of heldRows) printRow(h);
const extraGaps = (arg('held-extra-gaps', '50,100') ?? '').split(',').filter(Boolean).map(Number).filter((g) => g !== heldGap);
const heldExtra = extraGaps.flatMap((g) => lambdas.map((l) => heldRowOf(l, g)));
if (heldExtra.length) {
  console.log(`  secondary (narrower gaps; not part of the verdict):`);
  for (const h of heldExtra) printRow(h);
}
const positive = heldRows.filter((h) => h.ci95[0] > 0);
const recommended = positive.length > 0;
const verdict = recommended
  ? `POSITIVE on the held-out decks: λ ${positive.map((h) => h.lambda).join(', ')} – a fresh-deck screen is the next step (the benchmark decides)`
  : `NULL: no λ of ${lambdas.join(', ')} has a held-out gain whose 95 % CI lies above zero – not recommended, knob stays opt-in, no screen`;
console.log(`\nVERDICT: ${verdict}`);

console.log('\nweights of the frozen model (fit decks, original feature units, points of rollout advantage per unit):');
const order = Array.from({ length: RERANK_NF }, (_, i) => i).sort((a, b) => Math.abs(wFit[b]!) - Math.abs(wFit[a]!));
for (const i of order) if (wFit[i] !== 0) console.log(`  ${RERANK_FEATURE_NAMES[i]!.padEnd(24)} ${wFit[i]! >= 0 ? '+' : ''}${wFit[i]!.toFixed(2)}`);

const report = {
  generatedAt: new Date().toISOString(), commit: gitCommit(), commandLine: process.argv.slice(1).join(' '), files, headers: headers.map((h) => ({ commandLine: h.commandLine, deckRange: h.deckRange, games: h.games, gap: h.gap, rollouts: h.rollouts, top: h.top, policy: h.policy, engine: h.engine, set: h.set })),
  games: games.length, decks: decks.length, deckRange: [decks[0], decks[decks.length - 1]], positions: rows.length, rollouts: N, perGame, prodMismatch, ceilingAll: ceil,
  split: { fitDecks: [fitLo, fitHi], fit: { decks: fitDeckList.length, positions: fitData.length, pairs: fitPairs.length }, heldOut: { decks: heldDeckList.length, deckRange: [heldDeckList[0], heldDeckList[heldDeckList.length - 1]], positions: heldData.length } },
  folds: K, grid: { alphas, lambdas, gaps, heldGap, extraGaps }, cv, cvFold, alpha: alphaStar, cvR2: bestR2,
  train: { r2: train.r2, r2Attainable: train.r2Attainable, r2GapOnly: trainGap.r2, gapSlopePerPoint: -cGap / 1000, corr: corrFit },
  heldOut: { r2: heldR2.r2, r2Attainable: heldR2.r2Attainable, r2GapOnly: heldGapOnly.r2, corr: corrHeld, rolloutVoteSplit16: ceilHeld.byK[16], rolloutVoteNaive: ceilHeld.naive, unlabelledEligible: unlabelled, rows: heldRows, extra: heldExtra },
  recommended, verdict, features: RERANK_FEATURE_NAMES, weights: Array.from(wFit),
};
if (reportTo) {
  writeFileSync(reportTo, JSON.stringify(report, null, 1));
  console.log(`\nreport → ${reportTo}`);
}
if (writeTo) {
  const best = heldRows.reduce((a, b) => (b.gain > a.gain ? b : a));
  const ts = `// GENERATED by scripts/fitReranker.ts – do not edit. ${report.generatedAt}
// Phase 15, line 1: linear predictor of a root move's PAIRED ROLLOUT ADVANTAGE (points) over lane-shape features (src/engine/reranker.ts).
// Fitted on production's own close decisions of TRAIN decks ${fitDeckList[0]}…${fitDeckList[fitDeckList.length - 1]} (${fitDeckList.length} decks, ${fitData.length} labelled decisions, ${fitPairs.length} candidate pairs,
// ${N} paired rollouts each under ${headers[0]?.policy ?? '?'}); ridge α ${alphaStar} per pair (${K}-fold CV by deck inside the fit decks), no intercept.
// HELD-OUT TRAIN decks ${heldDeckList[0]}…${heldDeckList[heldDeckList.length - 1]} (${heldData.length} decisions): R² ${heldR2.r2.toFixed(3)} vs ${heldGapOnly.r2.toFixed(3)} for the search value gap alone;
// corr(prediction, rollout difference) ${corrHeld.r.toFixed(3)}, beyond the value gap ${corrHeld.partial.toFixed(3)}; gain of argmax(value + λ·pred) per close decision:
// ${heldRows.map((h) => `λ ${h.lambda} ${fmt(h.gain)} ± ${Math.max(h.se, h.seCluster).toFixed(1)} (switch ${(100 * h.switchRate).toFixed(1)} %)`).join(' · ')}.
// ${recommended ? `RECOMMENDED for a fresh-deck screen (best λ ${best.lambda}); the benchmark decides.` : 'NOT RECOMMENDED – a null result: no λ beats production on the held-out decks. The `@rerank=` knob stays opt-in research.'}
import type { RerankModel } from '../../engine/reranker';

export const RERANKER_V1: RerankModel & { readonly provenance: Record<string, unknown> } = {
  name: 'reranker-v1',
  features: ${JSON.stringify(RERANK_FEATURE_NAMES)},
  weights: ${JSON.stringify(Array.from(wFit, (x) => Number(x.toFixed(6))))},
  provenance: ${JSON.stringify(
    {
      status: recommended ? 'fitted – positive on held-out decks, screen pending' : 'fitted – NOT RECOMMENDED (held-out null result)', recommended, verdict,
      generatedAt: report.generatedAt, commit: report.commit, commandLine: report.commandLine, inputs: headers.map((h) => ({ commandLine: h.commandLine, deckRange: h.deckRange })), set: headers[0]?.set,
      policy: headers[0]?.policy, labelGap: headers[0]?.gap, rollouts: N, split: report.split, alpha: alphaStar, folds: K,
      train: { r2: train.r2, r2GapOnly: trainGap.r2 },
      heldOut: { r2: heldR2.r2, r2GapOnly: heldGapOnly.r2, corr: corrHeld.r, corrCi: corrHeld.rCi, corrValueGap: corrHeld.rGap, partialBeyondGap: corrHeld.partial, partialCi: corrHeld.partialCi, rolloutVoteSplit16: ceilHeld.byK[16], rows: heldRows.map((h) => ({ lambda: h.lambda, gap: h.gap, gain: h.gain, se: h.se, seCluster: h.seCluster, switchRate: h.switchRate })) },
    },
    null,
    2,
  ).replace(/\n/g, '\n  ')},
};
`;
  writeFileSync(writeTo, ts);
  console.log(`weights → ${writeTo}`);
}
