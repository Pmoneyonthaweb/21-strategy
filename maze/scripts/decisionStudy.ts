/**
 * DECISION STUDY (v2 §5): the FIRST decision of a paired deck where two engines choose differently. Up to it both
 * played identical moves on the identical deck, so the pre-decision state is the same for both – an equivalent-state
 * comparison. Every PERMITTED action there (the production root move list: legal, no avoidable bust) is valued with
 * common-random-number rollouts of a documented continuation policy π_c from the VISIBLE counts (futures are drawn from
 * the remaining counts with a seed of their own – never the deck that was dealt; π_c sees one card at a time). Endings
 * with few cards get EXACT values (EndgameSolver, safe-only, plain expected score) instead when they solve in budget.
 *
 * Adaptive sampling: K0 futures first; while the two engines' moves are within 2 paired standard errors of each other,
 * another batch (independent seed) is added, up to Kmax. Each record states its K, its SE and the policy identity.
 * Positions are sampled at random (fixed seed) within strata of cards remaining – NOT by how the deck turned out.
 *
 *   npx tsx maze/scripts/decisionStudy.ts --sets final:maze/decks/final-1000.json:maze/results/final/replays,final2:maze/decks/final2-5000.json:maze/results/final2/replays \
 *        --old optimal --new optimal@m=maze-lin-v1c --perStratum 30 --out maze/data/decisions-v1
 * Resumable: one JSONL line per position (written atomically per line); finished ids are skipped on restart.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { compactApply, createCompactState, copyCompact, getCompactRules, moveHold, moveTarget } from '../../src/engine/compactGame';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { EndgameSolver } from '../../src/engine/endgameSolver';
import { loadValueModel } from '../../src/engine/valueModel';
import { createRng } from '../../src/engine/cards';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { exactValues, makeContPolicy, rolloutReturns, rolloutReturnsCV } from '../src/labels';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const cr = getCompactRules(GAME_RULES);
const oldName = arg('old', 'optimal')!;
const newName = arg('new', 'optimal@m=maze-lin-v1c')!;
const perStratum = Number(arg('perStratum', '30'));
const K0 = Number(arg('K0', '64'));
const Kmax = Number(arg('Kmax', '256'));
const contModel = arg('contModel', 'streak-full-v2')!;
const contNodes = Number(arg('contNodes', '800'));
const exactCards = Number(arg('exactCards', '10'));
// --cv 1: luck-corrected returns (control variate with the continuation model; same expectation, lower variance)
const useCV = arg('cv', '0') === '1';
const out = arg('out', 'maze/data/decisions-v1')!;
const seed = Number(arg('seed', '61001'));
// --part i/n: this process studies chosen positions i, i+n, i+2n, … (parallel workers, one output file each)
const [partI, partN] = (arg('part', '0/1') ?? '0/1').split('/').map(Number) as [number, number];
const modelOf = (engine: string) => (engine.includes('@m=') ? engine.split('@m=')[1]!.split('+')[0]! : 'streak-full-v2');
const fileName = (e: string) => `${e.replace(/[^A-Za-z0-9=+.-]/g, '_')}.jsonl`;

interface Replay { index: number; score: number; cards: string; moves: string }
function loadReplays(root: string, engine: string): Map<number, Replay> {
  const dirs = existsSync(`${root}/${fileName(engine)}`) ? [root] : readdirSync(root).filter((d) => statSync(`${root}/${d}`).isDirectory()).sort().map((d) => `${root}/${d}`);
  const m = new Map<number, Replay>();
  for (const d of dirs) for (const l of readFileSync(`${d}/${fileName(engine)}`, 'utf8').split('\n')) if (l.trim()) { const g = JSON.parse(l) as Replay; m.set(g.index, g); }
  return m;
}

// ---- collect every first divergence -------------------------------------------------------------------------------
interface Div { id: string; set: string; deck: number; card: number; cardsLeft: number; cards: number[]; prefix: number[]; mOld: number; mNew: number; scoreOld: number; scoreNew: number }
const divs: Div[] = [];
for (const spec of arg('sets')!.split(',')) {
  const [set, , replays] = spec.split(':') as [string, string, string];
  const ro = loadReplays(replays, oldName);
  const rn = loadReplays(replays, newName);
  for (const [idx, a] of ro) {
    const b = rn.get(idx);
    if (!b) continue;
    const ma = a.moves.split(',').map(Number);
    const mb = b.moves.split(',').map(Number);
    let i = 0;
    while (i < ma.length && i < mb.length && ma[i] === mb[i]) i++;
    if (i >= ma.length || i >= mb.length) continue;
    const cards = a.cards.split(',').map(Number);
    divs.push({ id: `${set}#${idx}`, set, deck: idx, card: i, cardsLeft: 52 - i, cards, prefix: ma.slice(0, i), mOld: ma[i]!, mNew: mb[i]!, scoreOld: a.score, scoreNew: b.score });
  }
}
const stratum = (d: Div) => (d.cardsLeft > 36 ? 'early' : d.cardsLeft > 24 ? 'mid' : d.cardsLeft > 12 ? 'late' : 'end');
const byStratum = new Map<string, Div[]>();
for (const d of divs) (byStratum.get(stratum(d)) ?? byStratum.set(stratum(d), []).get(stratum(d))!).push(d);
const rng = createRng(seed);
const chosen: Div[] = [];
for (const st of ['early', 'mid', 'late', 'end']) {
  const pool = [...(byStratum.get(st) ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
  chosen.push(...pool.slice(0, perStratum));
}
mkdirSync(out, { recursive: true });
const outFile = `${out}/positions-${partI}of${partN}.jsonl`;
const done = new Set<string>();
for (const f of readdirSync(out).filter((f) => f.startsWith('positions')))
  for (const l of readFileSync(`${out}/${f}`, 'utf8').split('\n')) if (l.trim()) done.add(JSON.parse(l).id as string);
writeFileSync(`${out}/selection.json`, JSON.stringify({ old: oldName, new: newName, seed, perStratum, divergences: divs.length, byStratum: Object.fromEntries([...byStratum].map(([k, v]) => [k, v.length])), chosen: chosen.map((d) => d.id) }, null, 1) + '\n');
console.log(`${divs.length} first divergences (${[...byStratum].map(([k, v]) => `${k} ${v.length}`).join(' · ')}); studying ${chosen.length}, ${done.size} already done`);

// ---- value every permitted action ---------------------------------------------------------------------------------
const searchOld = createSearchV2(loadValueModel(STRATEGY_MODELS[modelOf(oldName)]!), cr, OPTIMAL_SIM_SEARCH);
const searchNew = createSearchV2(loadValueModel(STRATEGY_MODELS[modelOf(newName)]!), cr, OPTIMAL_SIM_SEARCH);
const contVm = loadValueModel(STRATEGY_MODELS[contModel]!);
const cont = makeContPolicy(contVm, cr, contNodes);
const roll = (st: Parameters<typeof rolloutReturns>[0], r: number, mv: number[], K: number, sd: number) => (useCV ? rolloutReturnsCV(st, r, mv, K, sd, cont, contVm, cr).cv : rolloutReturns(st, r, mv, K, sd, cont, cr));
const solver = new EndgameSolver(cr, { memoSizeLog2: 20, safeOnly: true } as never);
const buf = new Int32Array(64);
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
for (let ci = 0; ci < chosen.length; ci++) {
  const d = chosen[ci]!;
  if (ci % partN !== partI || done.has(d.id)) continue;
  const t0 = performance.now();
  const s = createCompactState(4);
  resetCompactForNewGame(s, GAME_RULES);
  for (let j = 0; j < d.card; j++) {
    s.deck[d.cards[j]!]!--;
    s.n--;
    compactApply(s, d.cards[j]!, moveHold(d.prefix[j]!), moveTarget(d.prefix[j]!), cr);
  }
  const r = d.cards[d.card]!;
  s.deck[r]!--;
  s.n--;
  const k = searchOld.rootMoveList(s, r, buf);
  const moves = Array.from(buf.subarray(0, k));
  for (const m of [d.mOld, d.mNew]) if (!moves.includes(m)) moves.push(m); // (cannot happen with identical safety rules – recorded if it does)
  const w = createCompactState(4);
  copyCompact(s, w);
  const vOld = searchOld.search(w, r, moves, Infinity).values;
  copyCompact(s, w);
  const vNew = searchNew.search(w, r, moves, Infinity).values;
  const iO = moves.indexOf(d.mOld);
  const iN = moves.indexOf(d.mNew);
  let label: Record<string, unknown>;
  const ex = s.n + 1 <= exactCards ? exactValues(s, r, moves, solver, 5_000_000) : null;
  if (ex) {
    label = { kind: 'exact', teacher: 'EndgameSolver safe-only E[points to come]', values: ex.values, diff: ex.values[iN]! - ex.values[iO]!, se: 0, K: 0 };
  } else {
    // batch 1: EVERY permitted action on the same K0 futures; further batches (independent seeds, still shared
    // between the two) only for the two engines' moves while they are within 2 paired SE of each other
    let rows: number[][] = moves.map(() => []);
    let K = 0;
    let batch = 0;
    let diff = 0;
    let se = Infinity;
    const pairMoves = [d.mOld, d.mNew];
    while (K < Kmax) {
      const add = K === 0 ? K0 : Math.min(Kmax - K, K);
      const s0 = seed * 1000 + d.deck * 7 + d.card * 131 + batch * 7919 + (d.set === 'final2' ? 50_000_000 : 0);
      if (K === 0) {
        const ret = roll(s, r, moves, add, s0);
        rows = rows.map((row, a) => row.concat(ret[a]!));
      } else {
        const ret = roll(s, r, pairMoves, add, s0);
        rows[iO] = rows[iO]!.concat(ret[0]!);
        rows[iN] = rows[iN]!.concat(ret[1]!);
      }
      K += add;
      batch++;
      const dd = rows[iN]!.map((x, q) => x - rows[iO]![q]!);
      diff = mean(dd);
      se = Math.sqrt(dd.reduce((a, b) => a + (b - diff) ** 2, 0) / (dd.length - 1) / dd.length);
      if (Math.abs(diff) >= 2 * se) break;
    }
    const values = rows.map(mean);
    const ses = rows.map((row) => { const m = mean(row); return Math.sqrt(row.reduce((a, b) => a + (b - m) ** 2, 0) / (row.length - 1) / row.length); });
    label = { kind: 'rollout', K0, teacher: `CRN full rollouts${useCV ? ' + luck control variate' : ''}, π_c = OPTIMAL_SIM_SEARCH ${contNodes} nodes / ${contModel}, endgame ≤ 9 exact, memo reset per trajectory`, values, ses, diff, se, K };
  }
  const rec = {
    id: d.id, set: d.set, deck: d.deck, card: d.card, cardsLeft: d.cardsLeft, stratum: stratum(d), revealed: r,
    state: { cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n, holds: s.holds, busts: s.busts, streak: s.streak, score: s.score },
    moves, oldMove: d.mOld, newMove: d.mNew,
    oldSearch: vOld, newSearch: vNew, label,
    outcome: { old: d.scoreOld, new: d.scoreNew },
    seconds: (performance.now() - t0) / 1000,
  };
  appendFileSync(outFile, JSON.stringify(rec) + '\n');
  const L = label as { kind: string; diff: number; se: number; K: number };
  console.log(`${d.id} ${stratum(d)} card ${d.card + 1}: new − old ${L.diff >= 0 ? '+' : ''}${L.diff.toFixed(0)} ± ${(1.96 * L.se).toFixed(0)} (${L.kind}${L.K ? ` K ${L.K}` : ''}) · ${moves.length} actions · ${rec.seconds.toFixed(0)} s`);
}
console.log('DONE');
