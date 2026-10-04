/**
 * PHASE 15 – DO LARGE ROLLOUT VOTES BEAT THE SEARCH IN CLOSE DECISIONS? (the decisive test of the rollout lines)
 *
 *   npx tsx scripts/extendLabels.ts --sample 240 --rollouts 512 --shard 0/10 --out sim-results/opponent/p15-extend-00.jsonl
 *   npx tsx scripts/extendLabels.ts --analyse sim-results/opponent/p15-extend-*.jsonl
 *
 * The 3,509 close decisions labelled by scripts/labelPositions.ts (production's own play, TRAIN 200,000+, 32 paired rollouts
 * per candidate) showed that a 16-rollout vote is WORSE than the search (−16 ± 2.7 per close decision, split-half), and a
 * method-of-moments fit predicted that votes of ≥ 64 rollouts would win (+3 … +20 per alternative). This script tests that
 * prediction directly: a seeded uniform sample of the labelled positions is re-opened and every candidate is played out on
 * `--rollouts` paired continuations (the SAME sampled orders for every candidate: createRng(deriveSeed(0x150000 + deck, card)),
 * the labeller's own seeding, so the first 32 continuations are the labeller's – reported as a reproducibility check) under
 * the labeller's continuation policy optimal@nodes=2000+eg=8. --analyse then measures the honest gain of an R-rollout vote:
 * choose the move with the best mean on continuations [0, R), evaluate chosen − production on the disjoint last half.
 *
 * Output: JSON lines, one per position (append-only, resumable by deck:card).
 */
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { GAME_RULES } from '../src/config/gameRules';
import { createRng, deriveSeed } from '../src/engine/cards';

import { compactApply, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { chooserFor, engineSpec } from './engines';
import { arg } from './simulate';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const cr = getCompactRules(GAME_RULES);
interface MoveRow { m: number; value: number; cand: boolean; roll?: number[]; bust: boolean }
interface PosRow { t: string; deck: number; card: number; n: number; streak: number; holds: number; holdsUsed: number; busts: number; score: number; cols: number[]; left: number[]; r: number; gap: number; moves: MoveRow[]; prod: number }
interface ExtRow { deck: number; card: number; n: number; gap: number; prod: number; cands: { j: number; m: number; value: number; roll: number[] }[]; check: { compared: number; equal: number }; seconds: number }

const LABEL_DIR = 'sim-results/opponent/';

function loadLabels(): PosRow[] {
  const rows: PosRow[] = [];
  for (const f of readdirSync(LABEL_DIR).filter((x) => /^p15-rerank-labels-(\d\d|trial)\.jsonl$/.test(x)).sort()) {
    for (const line of readFileSync(LABEL_DIR + f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const o = JSON.parse(line) as PosRow;
      if (o.t === 'pos') rows.push(o);
    }
  }
  rows.sort((a, b) => a.deck - b.deck || a.card - b.card);
  return rows;
}

function remainingOrder(s: CompactState, rng: () => number): number[] {
  const pool: number[] = [];
  for (let r = 0; r < NR; r++) for (let k = 0; k < s.deck[r]!; k++) pool.push(r);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool;
}

function analyse(files: string[]): void {
  const rows: ExtRow[] = [];
  for (const f of files) for (const line of readFileSync(f, 'utf8').split('\n')) if (line.trim()) rows.push(JSON.parse(line) as ExtRow);
  const R = Math.min(...rows.map((r) => r.cands[0]!.roll.length));
  const half = R >> 1;
  const mean = (xs: number[], a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += xs[i]!; return s / (b - a); };
  const check = rows.reduce((a, r) => [a[0]! + r.check.compared, a[1]! + r.check.equal], [0, 0]);
  const games = new Set(rows.map((r) => r.deck)).size;
  console.log(`${rows.length} positions (${games} games) · ${R} paired rollouts per candidate · reproducibility vs the labeller's first 32: ${check[1]}/${check[0]} rollouts identical`);
  console.log(`vote on continuations [0, V) of the first half, evaluate chosen − production on the second half [${half}, ${R}) (independent):`);
  for (const V of [8, 16, 32, 64, 128, half].filter((v) => v <= half)) {
    const advs: number[] = [];
    let switched = 0;
    for (const r of rows) {
      const prod = r.cands.find((c) => c.j === r.prod)!;
      let best = r.cands[0]!;
      for (const c of r.cands) if (mean(c.roll, 0, V) > mean(best.roll, 0, V)) best = c;
      if (best !== prod) switched++;
      advs.push(mean(best.roll, half, R) - mean(prod.roll, half, R));
    }
    const m = advs.reduce((a, b) => a + b, 0) / advs.length;
    const sd = Math.sqrt(advs.reduce((a, x) => a + (x - m) ** 2, 0) / (advs.length - 1));
    console.log(`  vote of ${String(V).padStart(3)} rollouts: ${m >= 0 ? '+' : ''}${m.toFixed(1)} ± ${(sd / Math.sqrt(advs.length)).toFixed(1)} per close decision · switches ${(100 * switched / rows.length).toFixed(0)} %`);
  }
  // the oracle-ish upper bound: best on the second half itself is biased; report the true-difference spread instead
  const diffs: number[] = [];
  for (const r of rows) {
    const prod = r.cands.find((c) => c.j === r.prod)!;
    for (const c of r.cands) if (c !== prod) diffs.push(mean(c.roll, 0, R) - mean(prod.roll, 0, R));
  }
  const md = diffs.reduce((a, b) => a + b, 0) / diffs.length;
  console.log(`alternatives ${diffs.length}: mean (alternative − production) over all ${R} rollouts ${md.toFixed(1)}`);
}

const analyseArg = process.argv.indexOf('--analyse');
if (analyseArg >= 0) {
  analyse(process.argv.slice(analyseArg + 1).filter((a) => !a.startsWith('--')));
  process.exit(0);
}

const SAMPLE = Number(arg('sample', '240'));
const R = Number(arg('rollouts', '512'));
const [shardI, shardM] = (arg('shard', '0/1') ?? '0/1').split('/').map(Number) as [number, number];
const out = arg('out');
if (!out) throw new Error('--out <file.jsonl> is required');
const policyName = arg('policy', 'optimal@nodes=2000+eg=8')!;
const { choose: policy } = chooserFor(engineSpec(policyName));

const all = loadLabels();
// seeded uniform sample (Fisher–Yates with a fixed seed), then this shard's share
const rng0 = createRng(0x15e7_0001);
const idx = all.map((_, i) => i);
for (let i = idx.length - 1; i > 0; i--) {
  const j = Math.floor(rng0() * (i + 1));
  [idx[i], idx[j]] = [idx[j]!, idx[i]!];
}
const sample = idx.slice(0, SAMPLE).filter((_, k) => k % shardM === shardI).map((i) => all[i]!);
const done = new Set<string>();
if (existsSync(out)) for (const line of readFileSync(out, 'utf8').split('\n')) if (line.trim()) { const o = JSON.parse(line) as ExtRow; done.add(`${o.deck}:${o.card}`); }
console.log(`${all.length} labelled positions · sample ${SAMPLE} · shard ${shardI}/${shardM}: ${sample.length} positions (${done.size} already done) · ${R} rollouts · policy ${policyName}`);

for (const p of sample) {
  if (done.has(`${p.deck}:${p.card}`)) continue;
  const t0 = performance.now();
  const s = createCompactState(GAME_RULES.columnCount);
  s.cols.set(p.cols);
  s.deck.set(p.left);
  s.n = p.n;
  s.holds = p.holds;
  s.holdsUsed = p.holdsUsed;
  s.busts = p.busts;
  s.streak = p.streak;
  s.score = p.score;
  const candIdx = p.moves.map((m, j) => (m.cand && m.roll ? j : -1)).filter((j) => j >= 0);
  const froms = candIdx.map((j) => {
    const st = createCompactState(GAME_RULES.columnCount);
    copyCompact(s, st);
    compactApply(st, p.r, moveHold(p.moves[j]!.m), moveTarget(p.moves[j]!.m), cr);
    return st;
  });
  const rolls = candIdx.map(() => new Array<number>(R));
  const rng = createRng(deriveSeed(0x15_0000 + p.deck, p.card));
  const work = createCompactState(GAME_RULES.columnCount);
  for (let t = 0; t < R; t++) {
    const future = remainingOrder(s, rng);
    for (let c = 0; c < froms.length; c++) {
      copyCompact(froms[c]!, work);
      for (const r of future) {
        work.deck[r]!--;
        work.n--;
        const m = policy(work, r);
        compactApply(work, r, moveHold(m), moveTarget(m), cr);
        if (STEP.gameOver) break;
      }
      rolls[c]![t] = work.score;
    }
  }
  let compared = 0;
  let equal = 0;
  candIdx.forEach((j, c) => {
    const old = p.moves[j]!.roll!;
    for (let t = 0; t < Math.min(old.length, R); t++) {
      compared++;
      if (old[t] === rolls[c]![t]) equal++;
    }
  });
  const row: ExtRow = { deck: p.deck, card: p.card, n: p.n, gap: p.gap, prod: p.prod, cands: candIdx.map((j, c) => ({ j, m: p.moves[j]!.m, value: p.moves[j]!.value, roll: rolls[c]! })), check: { compared, equal }, seconds: (performance.now() - t0) / 1000 };
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  console.log(`deck ${p.deck} card ${p.card} (to come ${p.n}, gap ${p.gap.toFixed(0)}, ${candIdx.length} candidates): ${row.seconds.toFixed(0)} s · labeller match ${equal}/${compared}`);
}
console.log('shard done');
