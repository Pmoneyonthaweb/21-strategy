/**
 * PHASE 5 training data: Monte-Carlo RETURNS of the search policy itself (+ exact endgame values).
 *
 *   npx tsx scripts/genReturns.ts --out training-data/gen1 --games 20000 --engine p4
 *
 * Every worker plays complete TRAIN games with the given benchmark engine (scripts/engines.ts – by
 * default the frozen phase-4 production engine `p4`, the TEACHER) and writes one row per chance node
 * (the state before a card is revealed – what the search evaluates at its leaves):
 *
 *   inputs[NET_INPUTS] · y = final score − banked score (one unbiased sample of V^policy(state))
 *   · exact = V*(state) from the exact endgame solver when ≤ 10 cards remain (NaN otherwise)
 *   · cards remaining · game index · flags
 *
 * OFF-POLICY STATES. A search evaluates leaves that the policy itself would never reach (a wasted STAY,
 * a needless bust, a clogged board). A model that has only seen on-policy states extrapolates there –
 * the phase-2 failure ("lives and STAYs look cheap"). So half of the games contain ONE short burst of
 * random moves (1–2 cards, at a uniformly random time, 25 % of them allowed to bust). Rows are recorded
 * only AFTER the burst: from there on the game is on-policy again, so the return is still an unbiased
 * sample of the policy's value of that (unusual) state. States before the burst are discarded – their
 * return would be contaminated by the random move.
 *
 * NO LEAKAGE: TRAIN decks only (own seed stream); the policy sees ranks one at a time; whole games go
 * to either the fitting or the hold-out part (split by game index in scripts/trainNet.ts).
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { F_BUST, RANK_STRIDE } from '../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { extractFeatures, NF } from '../src/engine/features';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { canonicalLanes, laneInputs, NET_BASE_FEATURES, NET_INPUTS, NET_INPUT_LAYOUT } from '../src/engine/valueNet';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { DECK_SETS } from '../src/training/seeds';
import { arg, gitCommit } from './simulate';
import { chooserFor, engineSpec } from './engines';

/** Row layout (Float32): inputs…, y, exact, n, game, flags, banked. */
export const ROW_EXTRA = 6;
export const ROW_SIZE = NET_INPUTS + ROW_EXTRA;
export const COL_Y = NET_INPUTS;
export const COL_EXACT = NET_INPUTS + 1;
export const COL_N = NET_INPUTS + 2;
export const COL_GAME = NET_INPUTS + 3;
export const COL_FLAGS = NET_INPUTS + 4;
export const COL_BANKED = NET_INPUTS + 5;
export const FLAG_EXPLORED = 1;

interface GenJob {
  readonly kind: 'genReturns';
  readonly engine: string;
  readonly seed: number;
  readonly firstGame: number;
  readonly games: number;
  readonly exploreShare: number;
  readonly bustShare: number;
  readonly exactCards: number;
  readonly exactCapStates: number;
  readonly file: string;
}

interface GenResult {
  readonly rows: number;
  readonly games: number;
  readonly exploredGames: number;
  readonly scoreSumOnPolicy: number;
  readonly onPolicyGames: number;
  readonly exactRows: number;
  readonly exactSkipped: number;
}

function generate(job: GenJob): GenResult {
  const rules = GAME_RULES;
  const cr = getCompactRules(rules);
  const { choose } = chooserFor(engineSpec(job.engine));
  // the labeller has its OWN solver: sharing the teacher's memo would let the labels finish endgame solves the
  // benchmark teacher could not, i.e. make the teacher stronger than p4 (the gen1 data was produced that way –
  // see sim-results/optimal/NOTES.md); labels are capped by expanded states, not wall time, so they are reproducible
  const solver = EndgameSolver.supports(cr) ? new EndgameSolver(cr, { memoSizeLog2: 20 }) : null;
  const s = createCompactState(rules.columnCount);
  const deck = new Uint8Array(cr.deckSize);
  const feat = new Float64Array(NF);
  const lanes = new Int32Array(rules.columnCount);
  const input = new Float32Array(NET_INPUTS);
  const moves = new Int32Array(64);
  const T = cr.table;
  const rowsOfGame = new Float32Array(cr.deckSize * ROW_SIZE);
  const chunks: Float32Array[] = [];
  let rows = 0;
  let exploredGames = 0;
  let scoreSumOnPolicy = 0;
  let onPolicyGames = 0;
  let exactRows = 0;
  let exactSkipped = 0;

  for (let g = 0; g < job.games; g++) {
    const game = job.firstGame + g;
    const rng = createRng(deriveSeed(job.seed ^ 0x2545f491, game));
    shuffledDeckIndices(createRng(deriveSeed(job.seed, game)), rules, deck);
    resetCompactForNewGame(s, rules);
    const explore = rng() < job.exploreShare;
    const burstStart = explore ? Math.floor(rng() * 45) : -1;
    const burstLen = explore ? (rng() < 0.7 ? 1 : 2) : 0;
    const allowBust = explore && rng() < job.bustShare;
    if (explore) exploredGames++;
    let k = 0;
    for (let i = 0; i < deck.length; i++) {
      // chance node before card i (skip the empty opening board and everything up to the end of the burst)
      if (i > 0 && (!explore || i >= burstStart + burstLen)) {
        const o = k * ROW_SIZE;
        canonicalLanes(s.cols, T, lanes);
        extractFeatures(lanes, s.deck, s.n, s.holds, s.busts, s.streak, 0, false, cr, feat, 0, NET_BASE_FEATURES);
        for (let f = 0; f < NET_BASE_FEATURES; f++) input[f] = feat[f]!;
        laneInputs(lanes, s.deck, s.n, s.streak, cr, input);
        rowsOfGame.set(input, o);
        let exact = NaN;
        if (solver && s.n <= job.exactCards && s.n >= 1) {
          exact = solver.stateValue(s, Infinity, job.exactCapStates);
          if (exact === exact) exactRows++;
          else exactSkipped++;
        }
        rowsOfGame[o + COL_EXACT] = exact;
        rowsOfGame[o + COL_N] = s.n;
        rowsOfGame[o + COL_GAME] = game;
        rowsOfGame[o + COL_FLAGS] = explore ? FLAG_EXPLORED : 0;
        rowsOfGame[o + COL_BANKED] = s.score;
        k++;
      }
      const r = deck[i]!;
      s.deck[r]!--;
      s.n--;
      let m: number;
      if (explore && i >= burstStart && i < burstStart + burstLen) {
        const cnt = enumerateMoves(s, r, 3, cr, moves);
        let usable = 0;
        if (!allowBust) {
          for (let j = 0; j < cnt; j++) {
            const mv = moves[j]!;
            const code = moveHold(mv) === moveTarget(mv) ? 0 : s.cols[moveTarget(mv)]!;
            if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) moves[usable++] = mv;
          }
        }
        m = usable > 0 ? moves[Math.floor(rng() * usable)]! : allowBust ? moves[Math.floor(rng() * cnt)]! : choose(s, r);
      } else m = choose(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    const final = s.score;
    for (let j = 0; j < k; j++) rowsOfGame[j * ROW_SIZE + COL_Y] = final - rowsOfGame[j * ROW_SIZE + COL_BANKED]!;
    if (k > 0) chunks.push(rowsOfGame.slice(0, k * ROW_SIZE));
    rows += k;
    if (!explore) {
      scoreSumOnPolicy += final;
      onPolicyGames++;
    }
  }
  const all = new Float32Array(rows * ROW_SIZE);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  writeFileSync(job.file, Buffer.from(all.buffer, all.byteOffset, all.byteLength));
  return { rows, games: job.games, exploredGames, scoreSumOnPolicy, onPolicyGames, exactRows, exactSkipped };
}

if (!isMainThread && parentPort && (workerData as { kind?: string })?.kind === 'genReturns') {
  parentPort.postMessage(generate(workerData as GenJob));
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = arg('out');
  if (!out) throw new Error('--out <dir> is required');
  const engine = arg('engine', 'p4')!;
  const games = Number(arg('games', '20000'));
  const first = Number(arg('first', '0'));
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const exploreShare = Number(arg('explore', '0.5'));
  const bustShare = Number(arg('bust-share', '0.25'));
  const exactCards = Number(arg('exact-cards', '10'));
  const exactCapStates = Number(arg('exact-cap-states', '2000000'));
  // A seed stream of its own inside TRAIN (never VALIDATION / TEST).
  const seed = (DECK_SETS.TRAIN.seed ^ 0x05a1c3d7) >>> 0;
  mkdirSync(out, { recursive: true });
  engineSpec(engine); // fail early on an unknown engine
  console.log(`\n=== genReturns · engine ${engine} · TRAIN games ${first}…${first + games - 1} · explore ${exploreShare} (bust ${bustShare}) · exact labels ≤ ${exactCards} cards · ${threads} threads`);
  const t0 = performance.now();
  // many small shards: bounded memory per worker, progress on disk, deterministic regardless of thread count
  const shardGames = Number(arg('shard-games', '500'));
  const shards: { firstGame: number; games: number; file: string }[] = [];
  for (let g = 0; g < games; g += shardGames) shards.push({ firstGame: first + g, games: Math.min(shardGames, games - g), file: `${out}/shard-${String(first + g).padStart(7, '0')}.f32` });
  let next = 0;
  const results: (GenResult & { file: string; firstGame: number })[] = [];
  await Promise.all(
    Array.from({ length: Math.min(threads, shards.length) }, async () => {
      while (next < shards.length) {
        const sh = shards[next++]!;
        const job: GenJob = { kind: 'genReturns', engine, seed, firstGame: sh.firstGame, games: sh.games, exploreShare, bustShare, exactCards, exactCapStates, file: sh.file };
        const res = await new Promise<GenResult>((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: job, execArgv: ['--import', 'tsx'] });
          w.once('message', resolve);
          w.once('error', reject);
        });
        results.push({ ...res, file: sh.file, firstGame: sh.firstGame });
        const done = results.reduce((a, r) => a + r.games, 0);
        if (results.length % 4 === 0 || done === games) console.log(`  ${done.toLocaleString()} / ${games.toLocaleString()} games · ${results.reduce((a, r) => a + r.rows, 0).toLocaleString()} rows · ${((performance.now() - t0) / 60000).toFixed(1)} min`);
      }
    }),
  );
  results.sort((a, b) => a.firstGame - b.firstGame);
  const rows = results.reduce((a, r) => a + r.rows, 0);
  const onPolicyGames = results.reduce((a, r) => a + r.onPolicyGames, 0);
  const meta = {
    generatedAt: new Date().toISOString(),
    commit: gitCommit(),
    engine,
    rulesVersion: rulesVersion(GAME_RULES),
    layout: NET_INPUT_LAYOUT,
    rowSize: ROW_SIZE,
    inputs: NET_INPUTS,
    columns: { y: COL_Y, exact: COL_EXACT, n: COL_N, game: COL_GAME, flags: COL_FLAGS, banked: COL_BANKED },
    seed,
    set: 'TRAIN',
    firstGame: first,
    games,
    exploreShare,
    bustShare,
    exactCards,
    rows,
    exactRows: results.reduce((a, r) => a + r.exactRows, 0),
    exactSkipped: results.reduce((a, r) => a + r.exactSkipped, 0),
    onPolicyGames,
    onPolicyMeanScore: results.reduce((a, r) => a + r.scoreSumOnPolicy, 0) / Math.max(1, onPolicyGames),
    minutes: (performance.now() - t0) / 60000,
    shards: results.map((r) => ({ file: r.file.split('/').pop(), firstGame: r.firstGame, games: r.games, rows: r.rows })),
  };
  writeFileSync(`${out}/meta-${String(first).padStart(7, '0')}.json`, JSON.stringify(meta, null, 1));
  console.log(`\n${rows.toLocaleString()} rows (${meta.exactRows.toLocaleString()} with an exact value, ${meta.exactSkipped} solver time-outs) · on-policy mean score ${meta.onPolicyMeanScore.toFixed(1)} over ${onPolicyGames} games · ${meta.minutes.toFixed(1)} min → ${out}`);
}
