/**
 * Training-data generation: sample game states from play, estimate each
 * state's value by Monte-Carlo rollouts, and emit (features, target) rows.
 *
 * A state is a CHANCE node (before the next card is drawn) – the same kind of
 * node the search evaluates with V. The target is the mean utility of the
 * FINAL score over K completions of the game from that state (remaining cards
 * shuffled uniformly, played by the rollout policy). For the linear SCORE
 * profile the stored target is the mean FUTURE score (final − banked).
 *
 * Runs inside worker threads (see scripts/train.ts); everything here is
 * allocation-light and deterministic given the seed.
 */
import type { StrategyProfile } from '../config/strategyProfiles';
import type { GameRules } from '../config/gameRules';
import { createRng, deriveSeed, shuffledDeckIndices } from '../engine/cards';
import { RANK_STRIDE } from '../engine/columnTable';
import { compactApply, copyCompact, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from '../engine/compactGame';
import { extractFeatures, NF } from '../engine/features';
import { makeEvalContext } from '../engine/boardEvaluator';
import { chooseMoveFast } from '../engine/strategyEngineFast';
import { chooseMoveValueD1, chooseMoveValueGreedy, loadValueModel, type ValueModel, type ValueModelData } from '../engine/valueModel';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { resetCompactForNewGame } from '../engine/simulator';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../engine/strategyEngineV2';

export type Chooser = (s: CompactState, r: number) => number;

export interface GenerationConfig {
  readonly seed: number;
  /** Number of source games to play. */
  readonly games: number;
  /** Probability of sampling each chance node of a source game. */
  readonly sampleRate: number;
  readonly rolloutsPerState: number;
  /** ε for exploration moves in the source games (random non-busting play). */
  readonly epsilon: number;
  /** Value model for the model-based policies below (null = V1 fast heuristic everywhere). */
  readonly model: ValueModelData | null;
  /**
   * Rollout policy that produces the value targets.
   *  'v1'     – V1 fast heuristic (careful, consistent, very cheap – the recommended choice)
   *  'greedy' – one-ply greedy over `model`
   *  'd1'     – depth-1 expectimax over `model`
   *  'search' – the V2 search over `model` with a small node budget (`rolloutNodes`): targets that
   *             follow (a cheap version of) the deployed policy – expensive, use fewer rollouts
   */
  readonly rolloutPolicy?: 'v1' | 'greedy' | 'd1' | 'search';
  readonly rolloutNodes?: number;
  /**
   * Behaviour policy that generates the source games (which states get sampled).
   *  'v1'     – V1 fast heuristic
   *  'search' – the V2 search over `model` with `behaviourNodes` (matches deployment)
   *  'same'   – the rollout policy
   */
  readonly behaviourPolicy?: 'v1' | 'search' | 'same';
  readonly behaviourNodes?: number;
  /** FEATURE_GROUP bitmask of feature groups left at zero (ablation models). */
  readonly disabledGroups?: number;
  readonly profile: StrategyProfile;
  readonly rules: GameRules;
}

export interface Dataset {
  /** Row-major features, rows × NF. */
  readonly x: Float32Array;
  /** Target per row (mean utility of final score, or mean future score for linear profiles). */
  readonly y: Float32Array;
  /** Sample variance of the rollout outcomes per row. */
  readonly variance: Float32Array;
  readonly cardsRemaining: Uint8Array;
  readonly rows: number;
}

export function policyFor(model: ValueModelData | null, rules: GameRules, kind: 'v1' | 'greedy' | 'd1' | 'search' = 'v1', nodes = 2000): { choose: Chooser; cr: CompactRules; vm: ValueModel | null } {
  const cr = getCompactRules(rules);
  if (!model || kind === 'v1') {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, rules);
    return { choose: (s, r) => chooseMoveFast(s, r, ctx), cr, vm: null };
  }
  const vm = loadValueModel(model);
  if (kind === 'd1') return { choose: (s, r) => chooseMoveValueD1(s, r, vm, cr), cr, vm };
  if (kind === 'search') {
    const searcher = createSearchV2(vm, cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes });
    return { choose: (s, r) => searcher.chooseForSimulation(s, r), cr, vm };
  }
  return { choose: (s, r) => chooseMoveValueGreedy(s, r, vm, cr), cr, vm };
}

const MOVES = new Int32Array(64);

/** ε-greedy behaviour: a random move that does not bust (if any), else the policy's move. */
function exploringMove(s: CompactState, r: number, choose: Chooser, epsilon: number, rng: () => number, cr: CompactRules): number {
  if (epsilon > 0 && rng() < epsilon) {
    const k = enumerateMoves(s, r, 1, cr, MOVES);
    // Filter to non-busting moves.
    let count = 0;
    for (let i = 0; i < k; i++) {
      const m = MOVES[i]!;
      const hold = moveHold(m);
      const target = moveTarget(m);
      const code = hold === target ? 0 : s.cols[target]!;
      if (!(cr.table.flags[code * RANK_STRIDE + r]! & 1)) MOVES[count++] = m;
    }
    if (count > 0) return MOVES[Math.floor(rng() * count)]!;
  }
  return choose(s, r);
}

/**
 * Play the rest of the game from `root` with a uniformly random order of the
 * remaining cards. Returns the final score. `work` and `order` are scratch.
 */
export function rolloutFrom(root: CompactState, choose: Chooser, cr: CompactRules, rng: () => number, work: CompactState, order: Uint8Array): number {
  copyCompact(root, work);
  let k = 0;
  for (let r = 0; r < cr.nr; r++) for (let i = 0; i < work.deck[r]!; i++) order[k++] = r;
  for (let i = k - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = order[i]!;
    order[i] = order[j]!;
    order[j] = t;
  }
  for (let i = 0; i < k; i++) {
    const r = order[i]!;
    work.deck[r]!--;
    work.n--;
    const m = choose(work, r);
    compactApply(work, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
  return work.score;
}

/** Generate a dataset. Deterministic for a given config. */
export function generateDataset(cfg: GenerationConfig, onProgress?: (game: number) => void): Dataset {
  const rolloutKind = cfg.rolloutPolicy ?? 'v1';
  const { choose, cr } = policyFor(cfg.model, cfg.rules, rolloutKind, cfg.rolloutNodes ?? 400);
  const behaviourKind = cfg.behaviourPolicy ?? 'same';
  const behave: Chooser = behaviourKind === 'same' ? choose : policyFor(cfg.model, cfg.rules, behaviourKind, cfg.behaviourNodes ?? 2000).choose;
  const rules = cfg.rules;
  const s = createCompactState(rules.columnCount);
  const work = createCompactState(rules.columnCount);
  const order = new Uint8Array(cr.deckSize);
  const deck = new Uint8Array(cr.deckSize);
  const feat = new Float64Array(NF);
  const xs: number[] = [];
  const ys: number[] = [];
  const vars: number[] = [];
  const ns: number[] = [];
  const useBanked = cfg.profile.usesBankedScore;
  const K = cfg.rolloutsPerState;

  for (let g = 0; g < cfg.games; g++) {
    const gameRng = createRng(deriveSeed(cfg.seed, g));
    shuffledDeckIndices(createRng(deriveSeed(cfg.seed ^ 0x51ed27, g)), rules, deck);
    resetCompactForNewGame(s, rules);
    for (let i = 0; i < deck.length; i++) {
      // Chance node: sample before the card is revealed (skip the trivial empty board).
      if (i > 0 && gameRng() < cfg.sampleRate) {
        let sum = 0;
        let sumSq = 0;
        for (let j = 0; j < K; j++) {
          const fin = rolloutFrom(s, choose, cr, gameRng, work, order);
          const u = cfg.profile.utility(fin) - (cfg.profile.linear ? s.score : 0);
          sum += u;
          sumSq += u * u;
        }
        const mean = sum / K;
        extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, useBanked, cr, feat, cfg.disabledGroups ?? 0);
        for (let f = 0; f < NF; f++) xs.push(feat[f]!);
        ys.push(mean);
        vars.push(Math.max(0, sumSq / K - mean * mean));
        ns.push(s.n);
      }
      const r = deck[i]!;
      s.deck[r]!--;
      s.n--;
      const m = exploringMove(s, r, behave, cfg.epsilon, gameRng, cr);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    if (onProgress && (g + 1) % 50 === 0) onProgress(g + 1);
  }
  return { x: Float32Array.from(xs), y: Float32Array.from(ys), variance: Float32Array.from(vars), cardsRemaining: Uint8Array.from(ns), rows: ys.length };
}

export function mergeDatasets(parts: readonly Dataset[]): Dataset {
  const rows = parts.reduce((n, p) => n + p.rows, 0);
  const x = new Float32Array(rows * NF);
  const y = new Float32Array(rows);
  const variance = new Float32Array(rows);
  const cardsRemaining = new Uint8Array(rows);
  let o = 0;
  for (const p of parts) {
    x.set(p.x.subarray(0, p.rows * NF), o * NF);
    y.set(p.y.subarray(0, p.rows), o);
    variance.set(p.variance.subarray(0, p.rows), o);
    cardsRemaining.set(p.cardsRemaining.subarray(0, p.rows), o);
    o += p.rows;
  }
  return { x, y, variance, cardsRemaining, rows };
}
