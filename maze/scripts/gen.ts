/**
 * MAZE DATASET GENERATOR – resumable, sharded, deterministic per unit.
 *
 *   npx tsx maze/scripts/gen.ts --config maze/config/gen-v1.json [--data maze/data] [--workers 3] [--units 0:40]
 *
 * A UNIT is a block of `gamesPerUnit` source games (TRAIN stream of maze/config/seeds.json). Each unit writes ONE
 * gzip-compressed JSONL shard atomically (`unit-00012.jsonl.gz` via a temp file + rename) and a `.done.json` with its
 * sample count, SHA-256 and the config hash. Re-running skips finished units whose config hash matches, so a killed
 * job resumes without repeating or mixing samples. Everything inside a unit is seeded from (config seed, unit index),
 * so the same unit always produces the same file.
 *
 * Per source game: the behaviour policy plays the deck (it sees one card at a time); selected decisions become
 * SAMPLES. For each sample the production move list (Optimal-8's root list: safety filter, dominated Holds pruned) is
 * labelled for EVERY move – exact (small endings), rollout with common random numbers (larger ones), and on a subset
 * also a bounded-search estimate. The source game's deck order is never used for any label.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { F_BUST, RANK_STRIDE } from '../../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { EndgameSolver } from '../../src/engine/endgameSolver';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { createSearchV2, DEEP_DEPTH_SCHEDULE, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { actionLabels, contSearch, exactValues, makeContPolicy, postOf, rolloutReturns, rolloutReturnsCV, searchValues, truncatedReturns } from '../src/labels';

export interface GenConfig {
  schema: 'maze-gen/1';
  dataset: string;
  seedsFile: string;
  gamesPerUnit: number;
  units: number;
  /** behaviour-policy mix over source games (shares sum to 1) */
  sources: { baseline: number; cont: number; explore: number };
  /** probability that a decision becomes a sample, × boost for flagged categories; at most maxPerGame per game */
  sampleRate: number;
  boost: number;
  maxPerGame: number;
  /** label budget */
  exactMaxCards: number;
  exactMaxExpanded: number;
  rolloutK: number;
  searchShare: number;
  searchNodes: number;
  /** continuation policy (π_c) and source policy budgets */
  contNodes: number;
  sourceNodes: number;
  model: string;
  /**
   * Iteration 2 (targeted compute): when set, a decision is only sampled if the deep search's values of its two best
   * moves are within `closeGap` points – the decisions a better evaluator can flip. The search values are stored as the
   * sample's `search` label. Absent in gen-v1/v2 (whose config hash therefore did not change).
   */
  closeGap?: number;
  /** First source-game index of unit 0 (datasets with different offsets use different TRAIN-stream games). Default 0. */
  gameOffset?: number;
  /** When set, rollout labels are TRUNCATED after this many cards and completed with the model's estimate (kind `trunc`). */
  truncH?: number;
  /**
   * v2: luck-corrected labels (control variate, labels.ts rolloutReturnsCV) – kind `trunc-cv` (with truncH) or
   * `rollout-cv`; the uncorrected returns of the same trajectories are stored as `rawReturns` for audit.
   */
  cv?: boolean;
}


const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
export const configHash = (c: GenConfig) => sha(JSON.stringify(c)).slice(0, 16);

function tags(s: CompactState, r: number, moves: Int32Array, k: number, cr = getCompactRules(GAME_RULES)) {
  const T = cr.table;
  let safe = 0;
  let holdMove = false;
  for (let i = 0; i < k; i++) {
    const m = moves[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) safe++;
    if (moveHold(m) >= 0) holdMove = true;
  }
  let four = false;
  let filled = 0;
  for (let c = 0; c < 4; c++) {
    if (T.count[s.cols[c]!] === 4) four = true;
    if (s.cols[c] !== 0) filled++;
  }
  const n = s.n + 1;
  const aces = s.deck[0]! / Math.max(1, s.n);
  const tens = s.deck[9]! / Math.max(1, s.n);
  return {
    stage: n > 36 ? 'early' : n > 20 ? 'mid' : n > 12 ? 'late' : 'end',
    safeMoves: safe,
    forcedBust: safe === 0,
    holdMove,
    holdsLeft: s.holds,
    crowded: filled === 4,
    fiveCardOpp: four,
    streak: s.streak,
    busts: s.busts,
    aceHeavy: aces > 4 / 52 + 0.04,
    tenHeavy: tens > 16 / 52 + 0.08,
  };
}

function decisionKey(s: CompactState, r: number): string {
  const cols = Array.from(s.cols).sort((a, b) => a - b);
  return `${cols.join('.')}|${Array.from(s.deck.subarray(0, 10)).join('.')}|${s.holds}|${s.busts}|${Math.min(s.streak, 4)}|${r}`;
}

interface UnitResult {
  unit: number;
  samples: number;
  games: number;
  seconds: number;
  labelCounts: Record<string, number>;
  msByLabel: Record<string, number>;
}

function runUnit(cfg: GenConfig, unit: number, outDir: string): UnitResult {
  const t0 = performance.now();
  const cr = getCompactRules(GAME_RULES);
  const seeds = JSON.parse(readFileSync(cfg.seedsFile, 'utf8'));
  const model = STRATEGY_MODELS[cfg.model];
  if (!model) throw new Error(`unknown model ${cfg.model}`);
  const vm = loadValueModel(model);
  const baseline = createSearchV2(vm, cr, OPTIMAL_SIM_SEARCH);
  const source = createSearchV2(vm, cr, contSearch(cfg.sourceNodes));
  const cont = makeContPolicy(vm, cr, cfg.contNodes);
  const deep = createSearchV2(vm, cr, { ...contSearch(cfg.searchNodes), depthSchedule: DEEP_DEPTH_SCHEDULE, endgame: undefined });
  const exact = new EndgameSolver(cr, { memoSizeLog2: 20, safeOnly: true });
  const rng = createRng(deriveSeed(seeds.train.seed ^ 0x6d617a65, unit)); // sampling / exploration decisions only
  const lines: string[] = [];
  const labelCounts: Record<string, number> = {};
  const msByLabel: Record<string, number> = {};
  const buf = new Int32Array(64);
  const s = createCompactState(4);
  let sampleNo = 0;
  for (let gi = 0; gi < cfg.gamesPerUnit; gi++) {
    const game = (cfg.gameOffset ?? 0) + unit * cfg.gamesPerUnit + gi;
    const order = shuffledDeckIndices(createRng(deriveSeed(seeds.train.seed, game)), GAME_RULES);
    const u = rng();
    const src = u < cfg.sources.baseline ? 'baseline' : u < cfg.sources.baseline + cfg.sources.cont ? 'cont' : 'explore';
    const policy = src === 'baseline' ? baseline : source;
    // exploration: one burst of 1–3 random legal moves at a random time (25 % of bursts may bust or waste a Hold)
    const burstAt = src === 'explore' ? Math.floor(rng() * 48) : -1;
    const burstLen = 1 + Math.floor(rng() * 3);
    const burstWild = rng() < 0.25;
    let perGame = 0;
    resetCompactForNewGame(s, GAME_RULES);
    for (let i = 0; i < order.length; i++) {
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      // ---- sample this decision? (only on-policy decisions after any burst – labels are values of the NEXT moves)
      const k = baseline.rootMoveList(s, r, buf);
      const moves = Int32Array.from(buf.subarray(0, k));
      const tg = tags(s, r, moves, k, cr);
      const flagged = tg.forcedBust || tg.safeMoves <= 2 || tg.holdMove || tg.fiveCardOpp || tg.crowded || tg.aceHeavy || tg.tenHeavy || tg.stage === 'end';
      const p = Math.min(1, cfg.sampleRate * (flagged ? cfg.boost : 1));
      let pre: ReturnType<typeof searchValues> | null = null;
      let close = true;
      if (cfg.closeGap !== undefined && k >= 2 && perGame < cfg.maxPerGame && rng() < p) {
        pre = searchValues(s, r, moves, deep);
        const sorted = [...pre.values].sort((a, b) => b - a);
        close = sorted[0]! - sorted[1]! < cfg.closeGap;
      }
      if (cfg.closeGap !== undefined ? pre !== null && close : k >= 2 && perGame < cfg.maxPerGame && rng() < p) {
        perGame++;
        const id = `${cfg.dataset}/u${unit}/g${game}/c${i}`;
        const acts = actionLabels(s, r, moves, cr);
        const sample: Record<string, unknown> = {
          schema: 'maze-sample/1',
          id,
          group: `${cfg.dataset}/g${game}`,
          source: src,
          game,
          cardIndex: i,
          sampleProb: p,
          key: decisionKey(s, r),
          rulesVersion: rulesVersion(GAME_RULES),
          state: { ...postOf(s), card: r },
          tags: { ...tg, close: cfg.closeGap !== undefined },
          actions: acts.map((a) => ({ move: a.move, hold: a.hold, target: a.target, reward: a.reward, bust: a.bust, gameOver: a.gameOver, post: a.post })),
          labels: [] as unknown[],
        };
        const labels = sample.labels as unknown[];
        // exact when small enough (and solved within budget), else rollouts
        let haveExact = false;
        if (s.n <= cfg.exactMaxCards) {
          const t1 = performance.now();
          const ex = exactValues(s, r, moves, exact, cfg.exactMaxExpanded);
          msByLabel.exact = (msByLabel.exact ?? 0) + performance.now() - t1;
          if (ex) {
            labels.push({ kind: 'exact', teacher: 'endgameSolver/safeOnly/plain', values: ex.values, expanded: ex.expanded });
            labelCounts.exact = (labelCounts.exact ?? 0) + 1;
            haveExact = true;
          }
        }
        if (!haveExact) {
          const t1 = performance.now();
          const seed = deriveSeed(seeds.rolloutSeed.seed, game * 64 + i);
          if (cfg.cv) {
            const H = cfg.truncH ?? Infinity;
            const { raw, cv } = rolloutReturnsCV(s, r, moves, cfg.rolloutK, seed, cont, vm, cr, H, cfg.truncH !== undefined ? vm : undefined);
            const kind = cfg.truncH !== undefined ? 'trunc-cv' : 'rollout-cv';
            msByLabel[kind] = (msByLabel[kind] ?? 0) + performance.now() - t1;
            labels.push({ kind, teacher: `cont${cfg.contNodes}-reset/${cfg.model}${cfg.truncH !== undefined ? ` h${cfg.truncH} + tail ${cfg.model}` : ''}, luck control variate f = one-ply ${cfg.model}`, K: cfg.rolloutK, H: cfg.truncH, crn: true, returns: cv, rawReturns: raw });
            labelCounts[kind] = (labelCounts[kind] ?? 0) + 1;
          } else if (cfg.truncH !== undefined) {
            const ret = truncatedReturns(s, r, moves, cfg.rolloutK, cfg.truncH, seed, cont, vm, cr);
            msByLabel.trunc = (msByLabel.trunc ?? 0) + performance.now() - t1;
            labels.push({ kind: 'trunc', teacher: `cont${cfg.contNodes}-reset/${cfg.model} h${cfg.truncH} + tail ${cfg.model}`, K: cfg.rolloutK, H: cfg.truncH, crn: true, returns: ret });
            labelCounts.trunc = (labelCounts.trunc ?? 0) + 1;
          } else {
            const ret = rolloutReturns(s, r, moves, cfg.rolloutK, seed, cont, cr);
            msByLabel.rollout = (msByLabel.rollout ?? 0) + performance.now() - t1;
            labels.push({ kind: 'rollout', teacher: `cont${cfg.contNodes}-reset/${cfg.model}`, K: cfg.rolloutK, crn: true, returns: ret });
            labelCounts.rollout = (labelCounts.rollout ?? 0) + 1;
          }
          if (pre) {
            labels.push({ kind: 'search', teacher: `deep${cfg.searchNodes}/${cfg.model}`, values: pre.values, depth: pre.depth, exact: pre.exact, nodes: pre.nodes });
            labelCounts.search = (labelCounts.search ?? 0) + 1;
          } else if (rng() < cfg.searchShare) {
            const t2 = performance.now();
            const sv = searchValues(s, r, moves, deep);
            msByLabel.search = (msByLabel.search ?? 0) + performance.now() - t2;
            labels.push({ kind: 'search', teacher: `deep${cfg.searchNodes}/${cfg.model}`, values: sv.values, depth: sv.depth, exact: sv.exact, nodes: sv.nodes });
            labelCounts.search = (labelCounts.search ?? 0) + 1;
          }
        }
        lines.push(JSON.stringify(sample));
        sampleNo++;
      }
      // ---- play the move: exploration burst or the behaviour policy (which sees only card r + counts)
      let m: number;
      if (i >= burstAt && i < burstAt + burstLen) {
        const kk = enumerateMoves(s, r, burstWild ? 1 : 3, cr, buf);
        m = buf[Math.floor(rng() * kk)]!;
      } else m = policy.chooseForSimulation(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
  }
  const body = gzipSync(Buffer.from(lines.join('\n') + (lines.length ? '\n' : '')));
  const file = `${outDir}/unit-${String(unit).padStart(5, '0')}.jsonl.gz`;
  writeFileSync(file + '.tmp', body);
  renameSync(file + '.tmp', file);
  const res: UnitResult = { unit, samples: sampleNo, games: cfg.gamesPerUnit, seconds: (performance.now() - t0) / 1000, labelCounts, msByLabel };
  const done = { ...res, sha256: sha(body), bytes: body.length, configHash: configHash(cfg), finishedAt: new Date().toISOString() };
  writeFileSync(file.replace('.jsonl.gz', '.done.json.tmp'), JSON.stringify(done) + '\n');
  renameSync(file.replace('.jsonl.gz', '.done.json.tmp'), file.replace('.jsonl.gz', '.done.json'));
  return res;
}

const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
const WORKER_BOOT = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); })`;

if (!isMainThread && parentPort && (workerData as { kind?: string })?.kind === 'mazeGen') {
  const { cfg, units, outDir } = workerData as { cfg: GenConfig; units: number[]; outDir: string };
  for (const u of units) parentPort.postMessage(runUnit(cfg, u, outDir));
  parentPort.postMessage('end');
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
  const cfg = JSON.parse(readFileSync(arg('config')!, 'utf8')) as GenConfig;
  const dataRoot = arg('data', 'maze/data')!;
  const outDir = `${dataRoot}/${cfg.dataset}`;
  mkdirSync(outDir, { recursive: true });
  const cfgFile = `${outDir}/config.json`;
  if (existsSync(cfgFile) && configHash(JSON.parse(readFileSync(cfgFile, 'utf8'))) !== configHash(cfg)) {
    throw new Error(`${cfgFile} holds a DIFFERENT configuration – use a new dataset name instead of mixing configurations`);
  }
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 1) + '\n');
  const [lo, hi] = (arg('units', `0:${cfg.units}`) ?? '').split(':').map(Number) as [number, number];
  const todo: number[] = [];
  for (let u = lo; u < hi; u++) {
    const done = `${outDir}/unit-${String(u).padStart(5, '0')}.done.json`;
    if (existsSync(done) && JSON.parse(readFileSync(done, 'utf8')).configHash === configHash(cfg)) continue;
    todo.push(u);
  }
  const workers = Math.min(Number(arg('workers', String(Math.max(1, availableParallelism() - 1)))), todo.length || 1);
  const log = `${outDir}/progress.log`;
  const note = (msg: string) => {
    const line = `${new Date().toISOString()} ${msg}`;
    console.log(line);
    appendFileSync(log, line + '\n');
  };
  note(`START dataset ${cfg.dataset} config ${configHash(cfg)} · units ${lo}..${hi - 1} · ${todo.length} to do · workers ${workers} · cpu ${cpus()[0]?.model} ×${cpus().length} · free RAM ${(freemem() / 2 ** 30).toFixed(1)}/${(totalmem() / 2 ** 30).toFixed(1)} GiB · pid ${process.pid}`);
  let finished = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: workers }, (_, w) =>
      new Promise<void>((resolve, reject) => {
        const units = todo.filter((_, i) => i % workers === w);
        if (units.length === 0) return resolve();
        const wk = new Worker(WORKER_BOOT, { eval: true, workerData: { kind: 'mazeGen', cfg, units, outDir } });
        wk.on('message', (m: UnitResult | 'end') => {
          if (m === 'end') return resolve();
          finished++;
          const el = (performance.now() - t0) / 1000;
          note(`unit ${m.unit} · ${m.samples} samples · ${m.seconds.toFixed(0)} s · labels ${JSON.stringify(m.labelCounts)} · ${finished}/${todo.length} done · ETA ${((el / finished) * (todo.length - finished) / 60).toFixed(0)} min`);
        });
        wk.on('error', reject);
      }),
    ),
  );
  note(`END ${finished} units in ${((performance.now() - t0) / 60000).toFixed(1)} min`);
}
