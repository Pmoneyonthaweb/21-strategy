/**
 * Frozen by INDEPENDENT-CLOSE-2026-10-28.md at commit 5c4dfe9.
 * Phases: select train|val, label train|val, fit. Re-running a phase reuses
 * checkpoints and rejects changed inputs.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { compactApply, copyCompact, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { F_BUST, RANK_STRIDE } from '../../src/engine/columnTable';
import { extractFeatures, FEATURE_NAMES, NF } from '../../src/engine/features';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { loadValueModel, valueAfterMove, type ValueModelData } from '../../src/engine/valueModel';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, rolloutReturns } from '../src/labels';

const OUT = 'maze/results/independent-close-20261028';
const PLAN = 'maze/scripts/INDEPENDENT-CLOSE-2026-10-28.md';
const SOURCE = { train: 10_100_001, val: 10_110_001 } as const;
const FUTURE = { train: 10_120_001, val: 10_130_001 } as const;
const TARGET = { train: 16, val: 8 } as const;
const K = { train: 64, val: 128 } as const;
const BANDS = [{ name: 'early', lo: 6, hi: 17 }, { name: 'middle', lo: 18, hi: 29 }, { name: 'late', lo: 30, hi: 38 }] as const;
const FEATURES = ['p_chain2', 'streak_x_n', 'p_score_x_n'] as const;
const FI = FEATURES.map(x => FEATURE_NAMES.indexOf(x));
if (FI.some(x => x < 0)) throw new Error('feature missing');
const sha = (x: string) => createHash('sha256').update(x).digest('hex');
const hashFile = (x: string) => sha(readFileSync(x, 'utf8').replace(/\r\n/g, '\n'));
const atomic = (path: string, x: unknown) => { const temp = path + '.tmp'; writeFileSync(temp, JSON.stringify(x, null, 1) + '\n'); renameSync(temp, path); };
const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const arg = (name: string, fallback: string) => process.argv.includes('--' + name) ? process.argv[process.argv.indexOf('--' + name) + 1]! : fallback;
const phase = arg('phase', 'select');
const split = arg('split', 'train') as 'train' | 'val';
if (!(split in SOURCE)) throw new Error('bad split');
mkdirSync(OUT, { recursive: true });
const cr = getCompactRules(GAME_RULES);
const base = STRATEGY_MODELS['maze-lin-v1c']!;
const vm = loadValueModel(base);
const inputHash = sha(JSON.stringify({
  plan: hashFile(PLAN), model: hashFile('src/strategies/generated/maze-lin-v1c.ts'),
  rules: rulesVersion(GAME_RULES), engine: hashFile('src/engine/strategyEngineV2.ts'),
  labels: hashFile('maze/src/labels.ts'), selection: SOURCE, future: FUTURE, target: TARGET, K, FI
}));
const snap = (s: CompactState) => ({ cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score });
type Snap = ReturnType<typeof snap>;
type Row = { id: number; game: number; band: string; cardIndex: number; card: number; state: Snap; stateHash: string; deckHash: string; b: number; alt: number; gap: number };
type Selection = { schema: string; inputHash: string; sourceSeed: number; rows: Row[]; scannedGames: number; counts: Record<string, number> };
type Label = { schema: string; inputHash: string; stateHash: string; id: number; seed: number; K: number; b: number; alt: number; returns: number[][]; elapsedMs: number };
const selectionPath = (sp: string) => `${OUT}/${sp}-selection.json`;
const labelPath = (sp: string, id: number) => `${OUT}/${sp}-label-${String(id).padStart(3, '0')}.json`;
function fromSnap(x: Snap) {
  const s = createCompactState(4);
  s.cols.set(x.cols); s.deck.set(x.deck); s.n = x.n; s.holds = x.holds;
  s.holdsUsed = x.holdsUsed; s.busts = x.busts; s.streak = x.streak; s.score = x.score;
  return s;
}
function productionMoves(s: CompactState, card: number): number[] {
  const buf = new Int32Array(64); let n = enumerateMoves(s, card, 3, cr, buf);
  const safe = (m: number) => {
    const h = moveHold(m), t = moveTarget(m);
    const code = h === t ? 0 : s.cols[t]!;
    return !(cr.table.flags[code * RANK_STRIDE + card]! & F_BUST);
  };
  const all = Array.from(buf.subarray(0, n));
  const ok = all.filter(safe);
  return ok.length ? ok : all;
}
function select(sp: 'train'|'val') {
  const path = selectionPath(sp);
  if (existsSync(path)) { const x = read<Selection>(path); if (x.inputHash !== inputHash) throw new Error('selection input mismatch'); console.log('reused', path, x.rows.length); return; }
  const rows: Row[] = [];
  const counts: Record<string, number> = Object.fromEntries(BANDS.map(b => [b.name, 0]));
  const play = createSearchV2(vm, cr, OPTIMAL_SIM_SEARCH);
  const evaluate = createSearchV2(vm, cr, OPTIMAL_SIM_SEARCH);
  let scannedGames = 0;
  for (let game = 0; game < 300 && BANDS.some(b => counts[b.name]! < TARGET[sp]); game++) {
    const order = shuffledDeckIndices(createRng(deriveSeed(SOURCE[sp], game)), GAME_RULES);
    const deckHash = sha(Array.from(order).join(','));
    const s = createCompactState(4);
    for (let r = 0; r < 10; r++) { s.deck[r] = GAME_RULES.deckComposition[r]!; s.n += s.deck[r]!; }
    s.holds = GAME_RULES.maxHolds;
    const taken = new Set<string>();
    for (let cardIndex = 0; cardIndex <= 38; cardIndex++) {
      const card = order[cardIndex]!;
      s.deck[card]!--; s.n--;
      const band = BANDS.find(x => cardIndex >= x.lo && cardIndex <= x.hi && counts[x.name]! < TARGET[sp] && !taken.has(x.name));
      if (band) {
        const moves = productionMoves(s, card);
        if (moves.length >= 2) {
          const result = evaluate.search(s, card, moves, Infinity);
          const values = Array.from(result.values);
          const b = evaluate.pickBest(s, card, moves, result.values);
          const alt = moves.filter(x => x !== b).sort((x,y) => values[moves.indexOf(y)]! - values[moves.indexOf(x)]!)[0]!;
          const gap = values[moves.indexOf(b)]! - values[moves.indexOf(alt)]!;
          if (gap <= 100 && gap >= -25) {
            const state = snap(s);
            rows.push({ id: rows.length, game, band: band.name, cardIndex, card, state, stateHash: sha(JSON.stringify(state)), deckHash, b, alt, gap });
            counts[band.name]!++; taken.add(band.name);
          }
        }
      }
      const m = play.chooseForSimulation(s, card);
      compactApply(s, card, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    scannedGames = game + 1;
    if (game % 20 === 0) console.log('select', sp, 'scanned', scannedGames, counts);
  }
  const result: Selection = { schema:'independent-close-selection/1', inputHash, sourceSeed:SOURCE[sp], rows, scannedGames, counts };
  atomic(path, result);
  if (BANDS.some(b => counts[b.name] !== TARGET[sp])) throw new Error('underfilled ' + JSON.stringify(counts));
  console.log('selected', sp, rows.length, 'from', scannedGames, 'games');
}
function label(sp: 'train'|'val') {
  const sel = read<Selection>(selectionPath(sp));
  if (sel.inputHash !== inputHash) throw new Error('selection mismatch');
  const policy = makeContPolicy(vm, cr, 800);
  let elapsed = 0, completed = 0;
  for (const row of sel.rows) {
    const path = labelPath(sp, row.id), seed = deriveSeed(FUTURE[sp], row.id);
    if (existsSync(path)) {
      const x = read<Label>(path);
      if (x.inputHash !== inputHash || x.stateHash !== row.stateHash || x.seed !== seed || x.K !== K[sp] || x.b !== row.b || x.alt !== row.alt) throw new Error('checkpoint mismatch '+path);
      elapsed += x.elapsedMs; completed++; continue;
    }
    if (elapsed >= 120 * 60_000) { console.log('label cap reached', sp, completed); break; }
    const s = fromSnap(row.state);
    if (sha(JSON.stringify(snap(s))) !== row.stateHash) throw new Error('state mismatch');
    const t0 = performance.now();
    const returns = rolloutReturns(s, row.card, [row.b,row.alt], K[sp], seed, policy, cr);
    const elapsedMs = performance.now() - t0;
    atomic(path, { schema:'independent-close-label/1',inputHash,stateHash:row.stateHash,id:row.id,seed,K:K[sp],b:row.b,alt:row.alt,returns,elapsedMs } satisfies Label);
    elapsed += elapsedMs; completed++;
    console.log('label',sp,completed,'/',sel.rows.length,Math.round(elapsedMs),'ms');
  }
  console.log('label status', sp, completed, sel.rows.length, Math.round(elapsed));
}
function featureAfter(row: Row, move: number): number[] {
  const s=fromSnap(row.state);
  compactApply(s,row.card,moveHold(move),moveTarget(move),cr);
  const x=new Float64Array(NF);
  extractFeatures(s.cols,s.deck,s.n,s.holds,s.busts,s.streak,s.score,false,cr,x,0,base.featureCount);
  return FI.map(i=>x[i]!);
}
function onePly(row: Row, move: number) { return valueAfterMove(fromSnap(row.state),row.card,move,vm,cr); }
function observations(sp:'train'|'val') {
  const sel=read<Selection>(selectionPath(sp));
  if(sel.inputHash!==inputHash) throw new Error('selection mismatch');
  return sel.rows.map(row=>{
    const l=read<Label>(labelPath(sp,row.id));
    if(l.inputHash!==inputHash||l.stateHash!==row.stateHash) throw new Error('label mismatch');
    const diffs=l.returns[1]!.map((v,i)=>v-l.returns[0]![i]!);
    const labelDelta=diffs.reduce((a,b)=>a+b,0)/diffs.length;
    const mean=labelDelta;
    const se=Math.sqrt(diffs.reduce((a,b)=>a+(b-mean)**2,0)/(diffs.length-1)/diffs.length);
    const fB=featureAfter(row,row.b),fA=featureAfter(row,row.alt);
    return {id:row.id,game:row.game,band:row.band,gap:row.gap,labelDelta,se,baseDelta:onePly(row,row.alt)-onePly(row,row.b),x:fA.map((v,i)=>v-fB[i]!),fB,fA,returns:l.returns};
  });
}
function solve3(a:number[][],b:number[]) {
  const x=a.map((r,i)=>[...r,b[i]!]);
  for(let i=0;i<3;i++){let k=i;for(let j=i+1;j<3;j++)if(Math.abs(x[j]![i]!)>Math.abs(x[k]![i]!))k=j;
    [x[i],x[k]]=[x[k]!,x[i]!];if(Math.abs(x[i]![i]!)<1e-12)throw new Error('singular ridge');
    const d=x[i]![i]!;for(let j=i;j<4;j++)x[i]![j]!/=d;
    for(let h=0;h<3;h++)if(h!==i){const c=x[h]![i]!;for(let j=i;j<4;j++)x[h]![j]!-=c*x[i]![j]!;}
  }
  return x.map(r=>r[3]!);
}
function fit(){
  const tr=observations('train'),va=observations('val');
  if(tr.length!==48||va.length!==24)throw new Error('incomplete labels');
  const scale=FI.map((_,j)=>Math.sqrt(tr.reduce((a,r)=>a+r.x[j]!**2,0)/tr.length)||1);
  const a=Array.from({length:3},()=>[0,0,0]),b=[0,0,0];
  for(const r of tr){const z=r.x.map((v,j)=>v/scale[j]!);const y=r.labelDelta-r.baseDelta;
    const w=1/(r.se*r.se+100*100);
    for(let i=0;i<3;i++){b[i]!+=w*z[i]!*y;for(let j=0;j<3;j++)a[i]![j]!+=w*z[i]!*z[j]!;}
  }
  // Dimensionless ridge: 25 pseudo-observations at the mean row precision.
  const meanWeight=tr.reduce((v,r)=>v+1/(r.se*r.se+100*100),0)/tr.length;
  for(let i=0;i<3;i++)a[i]![i]!+=25*meanWeight;
  const theta=solve3(a,b).map((v,j)=>v/scale[j]!*0.25);
  const observed=[...tr.flatMap(r=>[r.fB,r.fA])];
  const maxAbs=Math.max(...observed.map(x=>Math.abs(x.reduce((v,f,j)=>v+f*theta[j]!,0))));
  const guard=Math.min(1,150/(maxAbs||1));
  const delta=theta.map(v=>v*guard);
  const weights=[...base.weights];
  for(let p=0;p<base.phases;p++)for(let j=0;j<3;j++)weights[p*base.featureCount+FI[j]!]!+=delta[j]!;
  const candidate:ValueModelData={...base,name:'maze-lin-v1c-independent-close-20261028',version:1,weights,
    provenance:{...base.provenance,trainedAt:new Date().toISOString(),trainSet:'seed 10100001, 48 close decisions, K64 complete B-policy CRN',states:48,rolloutsPerState:64,
      rolloutPolicy:'B 800-node complete continuation; independent validation seed 10110001',notes:'Three-feature ridge correction; frozen plan 5c4dfe9; research only'}};
  const summary={schema:'independent-close-fit/1',inputHash,features:FEATURES,indices:FI,scale,theta,guard,delta,maxLeafCorrection:maxAbs*guard,
    train:tr.map(({returns,fA,fB,...r})=>r),validation:va.map(({returns,fA,fB,...r})=>({...r,candidateDelta:r.baseDelta+r.x.reduce((v,f,j)=>v+f*delta[j]!,0)}))};
  atomic(OUT+'/candidate.json',candidate);atomic(OUT+'/fit-summary.json',summary);
  console.log(JSON.stringify({delta,maxLeafCorrection:summary.maxLeafCorrection,validationMeanLabelDelta:va.reduce((v,r)=>v+r.labelDelta,0)/va.length},null,2));
}
if(phase==='select')select(split);else if(phase==='label')label(split);else if(phase==='fit')fit();else throw new Error('bad phase');
