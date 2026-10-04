/**
 * PHASE 15 / LINE 1 – ROLLOUT-LABELLED ROOT DECISIONS OF PRODUCTION'S OWN PLAY (the training data of the re-ranker).
 *
 *   npx tsx scripts/labelPositions.ts --start 200000 --games 100 --out sim-results/opponent/p15-rerank-labels-00.jsonl
 *       [--gap 200] [--rollouts 32] [--top 3] [--min-cards 13] [--engine optimal] [--policy optimal@nodes=2000+eg=8]
 *   npx tsx scripts/labelPositions.ts --selfcheck            (the labeller's game loop must reproduce production bit for bit)
 *
 * Production (`--engine optimal`, chooserFor / SearchV2 as the benchmark runs it) plays TRAIN decks from `--start`. At every
 * decision with at least `--min-cards` (13) cards still to come AFTER the card and at least two root moves, the root values
 * of every move come from the searcher itself (SearchV2.search with the production budget – the same call
 * chooseForSimulation makes outside the exact window, so the game is production's game bit for bit; --selfcheck proves it on
 * the opponent's five recorded decks). When the best two values are within `--gap` points the decision is CLOSE: the top
 * `--top` moves within the gap are labelled with PAIRED causal rollouts – `--rollouts` continuations sampled from the cards
 * still unseen (createRng seeded from deck index and card number, the same orders for every candidate), each played out
 * from the candidate's resulting state under the continuation policy `--policy` (optimal@nodes=2000+eg=8, phase 13's
 * labeller), scored to the end with the perfect bonus (compactApply adds it) – exactly opponentRollout.ts's playOut /
 * remainingOrder. The game then continues with PRODUCTION's move, not the rollout winner: the sample is production's own
 * distribution of positions, unbiased by the labels.
 *
 * OUTPUT (JSON lines, append-only, resumable): a `header` line (command line, deck range, seeds, settings, commit), one
 * `pos` line per close decision (deck index, card number, cards to come, streak, holds, busts, banked score, the compact
 * state before the card – column codes AND rank strings – the card, every root move with its search value, the rollout
 * scores / mean / SE of each candidate, the production choice), one `game` line per finished game (decisions, decisions
 * past the gate, close decisions, final score, seconds) and a `summary` line at the end. On a restart with the same --out
 * the finished games are skipped and the lines of an unfinished game are dropped.
 *
 * SHARDING: one process per deck range (--start/--games); scripts/mergeLabels.ts (or fitReranker.ts directly) reads any
 * number of files. Cost: one production game plus (close decisions × candidates × rollouts) playouts – measure with a
 * 20-game trial before launching shards.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Rank, RankIndex } from '../src/types/game';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../src/engine/cards';
import { F_CLEARS, F_T5, F_T521, NUM_RANKS } from '../src/engine/columnTable';
import { compactApply, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { createSearchV2, SEARCH_COUNTERS, type SearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { RECORD_SIZE, runSimulation } from '../src/engine/simulator';
import { DECK_SETS } from '../src/training/seeds';
import { chooserFor, engineSpec } from './engines';
import { arg, gitCommit } from './simulate';

const cr = getCompactRules(GAME_RULES);
const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];

const startIndex = Number(arg('start', '200000'));
const games = Number(arg('games', '20'));
const out = arg('out');
const GAP = Number(arg('gap', '200'));
const N = Number(arg('rollouts', '32'));
const TOP = Number(arg('top', '3'));
const MIN_CARDS = Number(arg('min-cards', '13'));
const engineName = arg('engine', 'optimal')!;
const policyName = arg('policy', 'optimal@nodes=2000+eg=8')!;
const selfCheck = process.argv.includes('--selfcheck');
const SET = DECK_SETS.TRAIN;

const engine = engineSpec(engineName);
if (engine.search?.endgame && MIN_CARDS <= engine.search.endgame.maxCards) throw new Error(`--min-cards must exceed the engine's exact window (${engine.search.endgame.maxCards}): at and below it production's idle pre-solve is part of the decision path`);
if (!engine.search || !engine.model || engine.policy !== 'value-search') throw new Error(`engine "${engineName}" is not a value-search engine`);
/** Production's searcher, built exactly as makeChooser('value-search') builds it (chooserFor → simulator.makeChooser). */
const policyCtxRules = engine.policyRules ?? GAME_RULES;
const searcher: SearchV2 = createSearchV2(loadValueModel(engine.model), getCompactRules(policyCtxRules), engine.search);
const { choose: policy } = chooserFor(engineSpec(policyName));

/** Play `order` (rank indices) out from `from` with `choose`; returns the final score (perfect bonus included by compactApply). */
function playOut(from: CompactState, order: readonly number[], choose: (s: CompactState, r: number) => number): number {
  const s = createCompactState(GAME_RULES.columnCount);
  copyCompact(from, s);
  for (const r of order) {
    s.deck[r]!--;
    s.n--;
    const m = choose(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
  return s.score;
}

/** A random order of the cards still in `s.deck` (the card being decided is already removed). */
function remainingOrder(s: CompactState, rng: () => number): number[] {
  const pool: number[] = [];
  for (let r = 0; r < NUM_RANKS; r++) for (let k = 0; k < s.deck[r]!; k++) pool.push(r);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool;
}

interface MoveRow {
  m: number;
  hold: number;
  target: number;
  value: number;
  /** what the move does now */
  scores: boolean;
  points: number;
  five: boolean;
  bust: boolean;
  /** rollout label (candidates only) */
  cand: boolean;
  roll?: number[];
  mean?: number;
  se?: number;
}
interface PosRow {
  t: 'pos';
  deck: number;
  card: number;
  n: number;
  streak: number;
  holds: number;
  holdsUsed: number;
  busts: number;
  score: number;
  cols: number[];
  lanes: string[];
  left: number[];
  r: number;
  rank: Rank;
  depth: number;
  nodes: number;
  k: number;
  gap: number;
  moves: MoveRow[];
  prod: number;
  best: number;
  rollBest: number;
  /** rollout mean of the rollout-best candidate minus production's (0 when production is the rollout-best) */
  rollAdv: number;
  /** paired SE of that advantage */
  rollAdvSe: number;
}

/**
 * Production's decision for card `r` in position `s` (card already removed), with the root values when the search decided.
 * Outside the exact window (s.n + 1 > endgame.maxCards) chooseForSimulation = search + pickBest, reproduced here so the
 * values are available; inside it, chooseForSimulation itself (solver, memo and idle pre-solve included).
 */
const buf = new Int32Array(64);
function decide(s: CompactState, r: number): { m: number; moves: Int32Array | null; values: Float64Array | null; pick: number; depth: number; nodes: number } {
  // At or below the window's edge (s.n ≤ endgame.maxCards) chooseForSimulation also runs the idle pre-solve of the position
  // after the move (SearchV2.ponder, 2,000,000 states into the solver's memo), which decides whether LATER solves finish
  // within their per-decision budget – so production's own path is used there, values or not (the gate is above it anyway).
  const eg = searcher.cfg.endgame;
  if (eg && s.n <= eg.maxCards) return { m: searcher.chooseForSimulation(s, r), moves: null, values: null, pick: -1, depth: 0, nodes: 0 };
  const k = searcher.rootMoveList(s, r, buf);
  if (k <= 1) return { m: searcher.chooseForSimulation(s, r), moves: null, values: null, pick: -1, depth: 0, nodes: 0 };
  const moves = buf.slice(0, k);
  const before = SEARCH_COUNTERS.fallbacks;
  const res = searcher.search(s, r, moves, Infinity);
  if (res.telemetry.depth === 0) {
    // never with the production budget; if it happens, let production's own path decide (its depth-0 greedy) and skip the record
    SEARCH_COUNTERS.fallbacks = before;
    return { m: searcher.chooseForSimulation(s, r), moves: null, values: null, pick: -1, depth: 0, nodes: res.telemetry.nodes };
  }
  const pick = searcher.pickBest(s, r, moves, res.values);
  return { m: moves[pick]!, moves, values: res.values, pick, depth: res.telemetry.depth, nodes: res.telemetry.nodes };
}

interface GameSummary { t: 'game'; deck: number; score: number; decisions: number; pastGate: number; close: number; labelled: number; playouts: number; seconds: number; moves?: number[] }

/** One production game on `order`; close decisions are labelled when `label` is true. */
function playGame(deckIndex: number, order: Uint8Array, label: boolean, emit: (row: PosRow) => void): GameSummary {
  const t0 = performance.now();
  const s = createCompactState(GAME_RULES.columnCount);
  s.deck.set(GAME_RULES.deckComposition);
  s.n = order.length;
  s.holds = GAME_RULES.maxHolds;
  const lanes: string[][] = Array.from({ length: GAME_RULES.columnCount }, () => []);
  let decisions = 0;
  let pastGate = 0;
  let close = 0;
  let labelled = 0;
  let playouts = 0;
  const playedMoves: number[] | undefined = selfCheck ? [] : undefined;
  const after = createCompactState(GAME_RULES.columnCount);
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    decisions++;
    const d = decide(s, r);
    playedMoves?.push(d.m);
    if (d.moves && d.values && s.n >= MIN_CARDS) {
      pastGate++;
      const k = d.moves.length;
      const idx = Array.from({ length: k }, (_, j) => j).sort((a, b) => d.values![b]! - d.values![a]! || a - b);
      const top = d.values[idx[0]!]!;
      const gap = top - d.values[idx[1]!]!;
      if (gap <= GAP) {
        close++;
        const rows: MoveRow[] = [];
        for (let j = 0; j < k; j++) {
          const m = d.moves[j]!;
          copyCompact(s, after);
          compactApply(after, r, moveHold(m), moveTarget(m), cr);
          rows.push({ m, hold: moveHold(m), target: moveTarget(m), value: d.values[j]!, scores: STEP.scored && !STEP.bust, points: STEP.points, five: (STEP.flags & (F_T5 | F_T521)) !== 0 && !STEP.bust, bust: STEP.bust, cand: false });
        }
        // candidates: the top `TOP` moves within GAP of the best, never a busting move; production's choice is always one
        const cands: number[] = [];
        for (const j of idx) {
          if (cands.length >= TOP) break;
          if (top - d.values[j]! > GAP) break;
          if (rows[j]!.bust) continue;
          cands.push(j);
        }
        if (!cands.includes(d.pick) && !rows[d.pick]!.bust) cands.push(d.pick);
        if (cands.length >= 2 && label) {
          const rng = createRng(deriveSeed(0x15_0000 + deckIndex, i + 1));
          const froms = cands.map((j) => {
            const st = createCompactState(GAME_RULES.columnCount);
            copyCompact(s, st);
            compactApply(st, r, moveHold(d.moves![j]!), moveTarget(d.moves![j]!), cr);
            return st;
          });
          const scores = cands.map(() => new Array<number>(N));
          for (let t = 0; t < N; t++) {
            const future = remainingOrder(s, rng); // the same multiset for every candidate (the placed card is gone in all)
            for (let c = 0; c < cands.length; c++) {
              scores[c]![t] = playOut(froms[c]!, future, policy);
              playouts++;
            }
          }
          for (let c = 0; c < cands.length; c++) {
            const row = rows[cands[c]!]!;
            const xs = scores[c]!;
            const mean = xs.reduce((a, b) => a + b, 0) / N;
            const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, N - 1));
            row.cand = true;
            row.roll = xs;
            row.mean = mean;
            row.se = sd / Math.sqrt(N);
          }
          let rollBest = cands[0]!;
          for (const j of cands) if (rows[j]!.mean! > rows[rollBest]!.mean!) rollBest = j;
          const pr = rows[d.pick]!.roll!;
          const br = rows[rollBest]!.roll!;
          const diffs = br.map((x, t) => x - pr[t]!);
          const adv = diffs.reduce((a, b) => a + b, 0) / N;
          const advSd = Math.sqrt(diffs.reduce((a, x) => a + (x - adv) ** 2, 0) / Math.max(1, N - 1));
          labelled++;
          emit({
            t: 'pos', deck: deckIndex, card: i + 1, n: s.n, streak: s.streak, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, score: s.score,
            cols: Array.from(s.cols), lanes: lanes.map((l) => l.join('')), left: Array.from(s.deck), r, rank: rankAt(r as RankIndex),
            depth: d.depth, nodes: d.nodes, k, gap, moves: rows, prod: d.pick, best: idx[0]!, rollBest, rollAdv: adv, rollAdvSe: advSd / Math.sqrt(N),
          });
        }
      }
    }
    // continue with PRODUCTION's move
    const hold = moveHold(d.m);
    const target = moveTarget(d.m);
    if (hold >= 0) lanes[hold] = [];
    lanes[target]!.push(RANKS[r]!);
    compactApply(s, r, hold, target, cr);
    if (STEP.bust || STEP.flags & F_CLEARS) lanes[target] = [];
    if (STEP.gameOver) break;
  }
  return { t: 'game', deck: deckIndex, score: s.score, decisions, pastGate, close, labelled, playouts, seconds: (performance.now() - t0) / 1000, ...(playedMoves ? { moves: playedMoves } : {}) };
}

if (selfCheck) {
  // Compare against the CURRENT engine, including every move, on deterministic
  // train decks. Historic opponent-game scores belong to an older engine.
  const orders = Array.from({ length: 2 }, (_, i) => shuffledDeckIndices(createRng(deriveSeed(SET.seed, startIndex + i)), GAME_RULES));
  const actual = orders.map((order, i) => playGame(startIndex + i, order, false, () => {}));
  const reference = runSimulation({ ...engine, games: orders.length, seed: SET.seed, decks: orders, rules: GAME_RULES, keepRecords: true, keepReplays: true });
  let ok = true;
  for (let v = 0; v < orders.length; v++) {
    const g = actual[v]!;
    const expected = reference.records![v * RECORD_SIZE]!;
    const expectedMoves = reference.replays![v]!.moves;
    const pass = g.score === expected && g.moves!.length === expectedMoves.length && g.moves!.every((m, i) => m === expectedMoves[i]);
    ok &&= pass;
    console.log(`deck ${startIndex + v}: labeller ${g.score} · current engine ${expected} · moves ${g.moves!.length}/${expectedMoves.length} · ${pass ? 'OK' : 'MISMATCH'}`);
  }
  if (!ok) {
    console.error('SELF-CHECK FAILED: the labeller does not reproduce production');
    process.exit(1);
  }
  console.log('self-check passed: the labeller matches the current engine move for move');
  process.exit(0);
}

if (!out) throw new Error('--out <file.jsonl> is required');
mkdirSync(dirname(out), { recursive: true });

const revision = gitCommit();
const sourceHash = createHash('sha256');
for (const url of [new URL(import.meta.url), new URL('./engines.ts', import.meta.url), new URL('../src/engine/strategyEngineV2.ts', import.meta.url), new URL('../src/engine/compactGame.ts', import.meta.url), new URL('../src/config/gameRules.ts', import.meta.url), new URL('../src/engine/valueModel.ts', import.meta.url)]) {
  sourceHash.update(url.href).update('\0').update(readFileSync(fileURLToPath(url))).update('\0');
}
const resumeSettings = {
  schema: 2, revision, sourceHash: sourceHash.digest('hex'), rulesVersion: rulesVersion(GAME_RULES),
  set: SET.name, seed: SET.seed, startIndex, games, engine: engineName, policy: policyName,
  engineSearch: engine.search, engineModel: [engine.model.name, engine.model.version],
  gap: GAP, rollouts: N, top: TOP, minCards: MIN_CARDS,
};
const resumeSignature = createHash('sha256').update(JSON.stringify(resumeSettings)).digest('hex');

// resume: keep the lines of finished games, drop the rest
const done = new Set<number>();
if (existsSync(out)) {
  const lines = readFileSync(out, 'utf8').split('\n').filter((l) => l.trim().length > 0);
  const header = JSON.parse(lines[0] ?? '{}') as { t?: string; resumeSignature?: string };
  if (header.t !== 'header' || header.resumeSignature !== resumeSignature)
    throw new Error(`resume refused: ${out} has different source, engine settings, deck range or rules`);
  for (const l of lines) {
    const row = JSON.parse(l) as { t: string; deck?: number };
    if (row.t === 'game') done.add(row.deck!);
  }
  const kept = lines.filter((l) => {
    const row = JSON.parse(l) as { t: string; deck?: number };
    return row.t === 'header' || (row.t !== 'summary' && done.has(row.deck!));
  });
  const tmp = `${out}.tmp`;
  writeFileSync(tmp, kept.map((l) => `${l}\n`).join(''));
  renameSync(tmp, out);
  console.log(`resuming ${out}: ${done.size} finished games kept`);
} else {
  const header = {
    t: 'header', generatedAt: new Date().toISOString(), commit: revision, resumeSettings, resumeSignature, commandLine: process.argv.slice(1).join(' '),
    set: SET.name, seed: SET.seed, startIndex, games, deckRange: [startIndex, startIndex + games - 1],
    engine: engineName, policy: policyName, gap: GAP, rollouts: N, top: TOP, minCards: MIN_CARDS,
    rolloutSeed: 'createRng(deriveSeed(0x150000 + deckIndex, cardNumber))',
  };
  writeFileSync(out, `${JSON.stringify(header)}\n`);
}

const tAll = performance.now();
const totals = { games: 0, decisions: 0, pastGate: 0, close: 0, labelled: 0, playouts: 0, seconds: 0, scoreSum: 0, rollAdvSum: 0 };
for (let g = 0; g < games; g++) {
  const deckIndex = startIndex + g;
  if (done.has(deckIndex)) continue;
  const order = shuffledDeckIndices(createRng(deriveSeed(SET.seed, deckIndex)), GAME_RULES);
  const pending: string[] = [];
  const game = playGame(deckIndex, order, true, (row) => {
    totals.rollAdvSum += row.rollAdv;
    pending.push(JSON.stringify(row));
  });
  pending.push(JSON.stringify(game));
  appendFileSync(out, `${pending.join('\n')}\n`);
  totals.games++;
  totals.decisions += game.decisions;
  totals.pastGate += game.pastGate;
  totals.close += game.close;
  totals.labelled += game.labelled;
  totals.playouts += game.playouts;
  totals.seconds += game.seconds;
  totals.scoreSum += game.score;
  console.log(
    `deck ${deckIndex}: score ${game.score} · decisions ${game.decisions} · past gate ${game.pastGate} · close ${game.close} · labelled ${game.labelled} · playouts ${game.playouts} · ${game.seconds.toFixed(1)}s   (running: ${totals.labelled} labelled in ${((performance.now() - tAll) / 1000).toFixed(0)}s)`,
  );
}
// Summarise the whole file, including previously completed games on a resume.
for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] = 0;
for (const line of readFileSync(out, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const row = JSON.parse(line) as PosRow | GameSummary | { t: string };
  if (row.t === 'pos') totals.rollAdvSum += (row as PosRow).rollAdv;
  if (row.t !== 'game') continue;
  const game = row as GameSummary;
  totals.games++;
  totals.decisions += game.decisions;
  totals.pastGate += game.pastGate;
  totals.close += game.close;
  totals.labelled += game.labelled;
  totals.playouts += game.playouts;
  totals.seconds += game.seconds;
  totals.scoreSum += game.score;
}
const summary = {
  t: 'summary', ...totals, meanScore: totals.games ? totals.scoreSum / totals.games : 0,
  closePerGame: totals.games ? totals.close / totals.games : 0, labelledPerGame: totals.games ? totals.labelled / totals.games : 0,
  meanRollAdv: totals.labelled ? totals.rollAdvSum / totals.labelled : 0, secondsPerGame: totals.games ? totals.seconds / totals.games : 0,
  wallSeconds: (performance.now() - tAll) / 1000,
};
appendFileSync(out, `${JSON.stringify(summary)}\n`);
console.log(`\n${JSON.stringify(summary)}`);
