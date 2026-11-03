/**
 * GROUNDED EXPLANATIONS and LOWER-TAIL ANALYSIS – every number comes from an evaluation, none from a story.
 *
 * Reference values for a decision (every legal move, including dominated STAYs):
 *   · ≤ 10 cards remaining  → the EXACT endgame solver (expected final score under optimal play);
 *   · otherwise             → the engine's search WITHOUT root pruning, early stops or depth caps, at
 *                              --ref-nodes nodes (default 120,000 = 15 × the engine's 8,000). Its completed
 *                              depth is reported next to the engine's. It is a deeper estimate that SHARES THE
 *                              VALUE MODEL – it cannot see that model's blind spots – not ground truth.
 *
 *   npx tsx scripts/explainDecisions.ts --engine p5@m=optimal-lin-v1 --examples --set validation --start 102000 --games 60
 *   npx tsx scripts/explainDecisions.ts --engine p5@m=optimal-lin-v1 --tail --from sim-results/optimal/final.json --name <engine> --count 20
 *
 * --examples: the FIRST decisions (in deck order – not hand-picked) of each kind that are genuine choices
 *   (the two best moves within 300 points): taking an immediate 21, delaying one, using a STAY, and a
 *   special-hand (five-card / five-card 21 / 7-7-7) decision.
 * --tail: for the lowest-scoring and for median-scoring games of a saved run, replays each game and sums
 *   the reference regret of every decision (reference best − reference value of the move played). If the
 *   low games do not show more regret than the median games, they were lost to the cards, not to decisions.
 */
import { readFileSync } from 'node:fs';
import { rankAt, rankLabel } from '../src/engine/cards';
import { compactApply, copyCompact, createCompactState, enumerateMoves, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { scoreTypeLabel } from '../src/engine/scoringEngine';
import { deckSetByName } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';
import { GAME_RULES as NR_RULES } from '../src/config/gameRules';
const NR = NR_RULES.deckComposition.length;

const engineName = arg('engine', 'p4')!;
const spec = engineSpec(engineName);
if (!spec.model || !spec.search) throw new Error('needs a value-search engine');
const { choose, ctx } = chooserFor(spec);
const cr = ctx.cr;
const T = cr.table;
const refNodes = Number(arg('ref-nodes', '120000'));
const refSearch = createSearchV2(loadValueModel(spec.model), cr, {
  ...spec.search,
  depthSchedule: [[52, 99]], // no depth caps: iterative deepening until the node budget is used up
  rootPruneKeep: 99,
  rootPruneMargin: 1e9,
  confidence: undefined,
  pruneDominatedStays: false,
  persistentTable: false,
  endgame: undefined,
  tacticalBudgetFactor: 1,
  ponderModel: undefined,
});
const solver = new EndgameSolver(cr, { memoSizeLog2: 21 });
const EG = 10;

// the engine's own search, to report ITS completed depth next to the reference's (same config as the chooser)
const engineSearch = createSearchV2(loadValueModel(spec.model), cr, { ...spec.search, endgame: undefined, persistentTable: false, ponderModel: undefined });

interface Eval { moves: number[]; values: number[]; exact: boolean; refDepth: number; engineDepth: number }
/**
 * `mode` 3 (display): every move except the provably dominated STAYs ("STAY h, play t ≠ h", or any STAY while a
 * lane is empty – they can always be postponed at no cost; verified against brute force in the endgame tests).
 * `mode` 1 (regret): every move, so that whatever the engine played is valued.
 */
function reference(s: CompactState, r: number, mode: 1 | 3 = 3): Eval {
  const buf = new Int32Array(64);
  const k = enumerateMoves(s, r, mode, cr, buf);
  const moves = Array.from(buf.subarray(0, k));
  if (k === 1) return { moves, values: [s.score], exact: true, refDepth: 0, engineDepth: 0 };
  if (s.n + 1 <= EG) {
    const res = solver.solve(s, r, moves, Infinity, Infinity);
    return { moves, values: Array.from(res.values, (v) => v + s.score), exact: true, refDepth: s.n + 1, engineDepth: s.n + 1 };
  }
  const res = refSearch.search(s, r, moves, Infinity, refNodes);
  const eb = new Int32Array(64);
  const ek = enumerateMoves(s, r, engineSearch.allHolds, cr, eb);
  const engineDepth = engineSearch.search(s, r, eb.subarray(0, ek), Infinity, spec.search!.nodeBudget).telemetry.depth;
  return { moves, values: Array.from(res.values), exact: false, refDepth: res.telemetry.depth, engineDepth };
}

const colText = (code: number) => (code === 0 ? '–' : `${T.soft[code] ? 'soft ' : ''}${T.total[code]}${T.count[code]! > 1 ? `(${T.count[code]}c)` : ''}`);
const board = (s: CompactState) => Array.from(s.cols, colText).join(' · ');
const moveText = (m: number) => (moveHold(m) >= 0 ? `STAY C${moveHold(m) + 1} → C${moveTarget(m) + 1}` : `PLAY C${moveTarget(m) + 1}`);
function outcome(s: CompactState, r: number, m: number): { text: string; points: number; scored: boolean; premium: boolean; bust: boolean } {
  const w = createCompactState(s.cols.length);
  copyCompact(s, w);
  const pts = compactApply(w, r, moveHold(m), moveTarget(m), cr);
  const types = STEP.scored ? cr.scoreTypes[STEP.tableIndex]! : [];
  const premium = types.some((t) => t !== 'TWENTY_ONE');
  const text = STEP.bust ? 'BUST' : STEP.scored ? `${types.map(scoreTypeLabel).join('+')} +${STEP.basePoints}${STEP.streakBonus ? ` streak +${STEP.streakBonus}` : ''}` : `→ ${colText(w.cols[moveTarget(m)]!)}`;
  return { text, points: pts, scored: STEP.scored, premium, bust: STEP.bust };
}
const deckText = (s: CompactState) => Array.from({ length: NR }, (_, r) => (s.deck[r]! > 0 ? `${rankLabel(rankAt(r))}×${s.deck[r]}` : '')).filter(Boolean).join(' ');

function printDecision(title: string, deckIdx: number, cardNo: number, s: CompactState, r: number, ref: Eval, chosen: number) {
  const order = ref.moves.map((_, i) => i).sort((a, b) => ref.values[b]! - ref.values[a]!);
  console.log(`\n### ${title} — deck #${deckIdx}, card ${cardNo} (${rankLabel(rankAt(r))}), ${s.n + 1} cards left incl. this one, score ${s.score}, streak ${s.streak}, STAYs ${s.holds}, busts ${s.busts}`);
  console.log(`board ${board(s)} · still to come: ${deckText(s)}`);
  console.log(`| move | immediate | ${ref.exact ? 'EXACT expected final score' : `expected final score (reference: ${refNodes.toLocaleString('en-US')} nodes, no pruning, no depth cap – completed depth ${ref.refDepth}; the engine's search completes depth ${ref.engineDepth})`} | vs best |`);
  console.log('|---|---|---|---|');
  const best = ref.values[order[0]!]!;
  const shown = order.slice(0, 8);
  if (!shown.some((i) => ref.moves[i] === chosen)) shown.push(ref.moves.indexOf(chosen));
  for (const i of shown) {
    const m = ref.moves[i]!;
    const o = outcome(s, r, m);
    console.log(`| ${moveText(m)}${m === chosen ? ' **← engine**' : ''} | ${o.text} | ${Math.round(ref.values[i]!).toLocaleString('en-US')} | ${i === order[0] ? '—' : Math.round(ref.values[i]! - best)} |`);
  }
  if (order.length > shown.length) console.log(`| … ${order.length - shown.length} more moves, all lower | | | |`);
}

const set = deckSetByName(arg('set', 'validation')!);

if (process.argv.includes('--examples')) {
  const start = Number(arg('start', '102000'));
  const games = Number(arg('games', '60'));
  const want = Number(arg('per-kind', '2'));
  const found: Record<string, number> = { 'takes an immediate 21': 0, 'delays an immediate 21': 0, 'uses a STAY': 0, 'special hand (five-card / five-card 21 / 7-7-7)': 0 };
  const s = createCompactState(4);
  for (let g = 0; g < games && Object.values(found).some((v) => v < want); g++) {
    const deck = deckOf(set.seed, start + g);
    resetCompactForNewGame(s, REAL_RULES);
    for (let i = 0; i < deck.length; i++) {
      const r = deck[i]!;
      s.deck[r]!--;
      s.n--;
      const m = choose(s, r);
      const buf = new Int32Array(64);
      const k = enumerateMoves(s, r, 3, cr, buf);
      let kind: string | null = null;
      if (k > 1) {
        const outs = Array.from(buf.subarray(0, k), (mv) => ({ mv, o: outcome(s, r, mv) }));
        const chosenO = outcome(s, r, m);
        const scoreAvailable = outs.some((x) => x.o.scored && !x.o.premium);
        if (moveHold(m) >= 0) kind = 'uses a STAY';
        else if (chosenO.premium || (outs.some((x) => x.o.premium) && !chosenO.scored)) kind = 'special hand (five-card / five-card 21 / 7-7-7)';
        else if (scoreAvailable && chosenO.scored) kind = 'takes an immediate 21';
        else if (scoreAvailable && !chosenO.scored && !chosenO.bust) kind = 'delays an immediate 21';
      }
      if (kind && found[kind]! < want) {
        const ref = reference(s, r);
        const sorted = [...ref.values].sort((a, b) => b - a);
        if (sorted.length > 1 && sorted[0]! - sorted[1]! <= 300) {
          found[kind]!++;
          printDecision(`Engine ${kind}`, start + g, i + 1, s, r, ref, m);
        }
      }
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
  }
  console.log(`\nfound: ${JSON.stringify(found)}`);
}

if (process.argv.includes('--tail')) {
  const from = arg('from');
  if (!from) throw new Error('--from <paired benchmark json> is required');
  const j = JSON.parse(readFileSync(from, 'utf8')) as { set: string; startIndex: number; engines: { name: string; scores: number[] }[] };
  const saved = j.engines.find((e) => e.name === (arg('name') ?? engineName));
  if (!saved) throw new Error('engine not found in the file');
  const tailSet = deckSetByName(j.set);
  const count = Number(arg('count', '20'));
  const idx = saved.scores.map((sc, i) => ({ sc, i })).sort((a, b) => a.sc - b.sc);
  const low = idx.slice(0, count);
  const mid = idx.slice(Math.floor(idx.length / 2) - count / 2, Math.floor(idx.length / 2) + count / 2);
  const analyse = (games: { sc: number; i: number }[], label: string) => {
    let regretSum = 0;
    let exactRegret = 0;
    let mistakes = 0;
    let decisions = 0;
    let bustGames = 0;
    let stays = 0;
    let refDepthSum = 0;
    let engDepthSum = 0;
    let depthN = 0;
    let deeper = 0;
    let deeperRegret = 0;
    const rows: string[] = [];
    for (const { sc, i } of games) {
      const deck = deckOf(tailSet.seed, j.startIndex + i);
      const s = createCompactState(4);
      resetCompactForNewGame(s, REAL_RULES);
      let regret = 0;
      let worst = { v: 0, at: 0, n: 0 };
      for (let c = 0; c < deck.length; c++) {
        const r = deck[c]!;
        s.deck[r]!--;
        s.n--;
        const m = choose(s, r);
        const ref = reference(s, r, 1);
        const bestV = Math.max(...ref.values);
        const mi = ref.moves.indexOf(m);
        if (mi < 0) throw new Error('the move played is missing from the reference move list');
        const reg = bestV - ref.values[mi]!;
        if (!ref.exact && ref.moves.length > 1) {
          refDepthSum += ref.refDepth;
          engDepthSum += ref.engineDepth;
          depthN++;
          if (ref.refDepth > ref.engineDepth) {
            deeper++;
            deeperRegret += reg;
          }
        }
        if (ref.moves.length > 1) decisions++;
        if (reg > 1) mistakes++;
        regret += reg;
        if (ref.exact) exactRegret += reg;
        if (reg > worst.v) worst = { v: reg, at: c + 1, n: s.n + 1 };
        if (moveHold(m) >= 0) stays++;
        compactApply(s, r, moveHold(m), moveTarget(m), cr);
        if (STEP.gameOver) break;
      }
      if (s.busts > 0) bustGames++;
      if (s.score !== sc) rows.push(`  deck #${j.startIndex + i}: replay ${s.score} ≠ saved ${sc} (endgame budget depends on memo warmth – see README) `);
      regretSum += regret;
      rows.push(`  deck #${j.startIndex + i}: ${sc.toLocaleString('en-US')} · busts ${s.busts} · reference regret ${Math.round(regret)} (largest ${Math.round(worst.v)} at card ${worst.at}, ${worst.n} cards left)`);
    }
    console.log(`\n${label}: ${games.length} games · mean score ${Math.round(games.reduce((a, g) => a + g.sc, 0) / games.length)} · games with a bust ${bustGames} · STAYs ${stays} · decisions ${decisions} · regret > 1 point in ${mistakes} · mean reference regret per game ${Math.round(regretSum / games.length)} (of which exact endgame ${Math.round(exactRegret / games.length)}; from mid-game decisions where the reference searched strictly deeper than the engine ${Math.round(deeperRegret / games.length)}) · mid-game completed depth: engine ${(engDepthSum / Math.max(1, depthN)).toFixed(2)}, reference ${(refDepthSum / Math.max(1, depthN)).toFixed(2)}, reference deeper in ${deeper} of ${depthN}`);
    for (const row of rows) console.log(row);
  };
  analyse(low, `LOWEST ${count}`);
  analyse(mid, `MEDIAN ${count}`);
  analyse(idx.slice(-count), `HIGHEST ${count}`);
}
