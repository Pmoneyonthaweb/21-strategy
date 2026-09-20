/**
 * Live recommendation with the V2 engine (learned value function + adaptive
 * search). The instant result (depth-1 expectimax over V, ~60 µs) is computed
 * first; the deeper search then refines it under the hard time budget and the
 * deepest fully completed depth wins. The UI never waits longer than the budget.
 */
import type { CandidateEvaluation, CardMove, ChainInfo, GameState, MoveOutcome, Rank, Recommendation, RecommendedAction } from '../types/game';
import { GAME_RULES, streakLabel, type GameRules } from '../config/gameRules';
import { computeChainStats } from './chainReadiness';
import { rankIndex, rankLabel } from './cards';
import { F_BUST, F_CLEARS, NUM_RANKS } from './columnTable';
import { compactApply, compactFromGame, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from './compactGame';
import { scoreTypeLabel } from './scoringEngine';
import { createSearchV2, DEFAULT_LIVE_SEARCH, type SearchConfig, type SearchV2 } from './strategyEngineV2';
import { loadValueModel, valueAfterMove, type ValueModel, type ValueModelData } from './valueModel';

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

const searchers = new Map<string, { vm: ValueModel; search: SearchV2 }>();
const signatures = new WeakMap<object, string>();

/** JSON signature of an (immutable) config object, computed once per object. */
function signature(o: object): string {
  let sig = signatures.get(o);
  if (sig === undefined) {
    sig = JSON.stringify(o);
    signatures.set(o, sig);
  }
  return sig;
}

function searcherFor(model: ValueModelData, rules: GameRules, cfg: SearchConfig): { vm: ValueModel; search: SearchV2 } {
  // The key covers everything that changes search results: model, every scoring constant and the full search config.
  const key = `${model.name}|${model.version}|${signature(rules)}|${signature(cfg)}`;
  let hit = searchers.get(key);
  if (!hit) {
    const vm = loadValueModel(model);
    hit = { vm, search: createSearchV2(vm, getCompactRules(rules), cfg) };
    searchers.set(key, hit);
  }
  return hit;
}

function toCardMove(m: number): CardMove {
  const hold = moveHold(m);
  const column = moveTarget(m);
  return hold >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: hold, column } : { type: 'PLAY', column };
}

function moveLabel(move: CardMove): string {
  return move.type === 'HOLD_AND_PLAY' ? `HOLD C${move.holdColumn + 1} → PLAY C${move.column + 1}` : `PLAY C${move.column + 1}`;
}

interface Imm {
  points: number;
  streakBonus: number;
  tableIndex: number;
  bust: boolean;
  scored: boolean;
  gameOver: boolean;
  clears: boolean;
  usesHold: boolean;
  chain: ChainInfo;
}

/** Chain readiness of the board currently in `s` (after a move has been applied). */
function chainInfoOf(s: CompactState, cr: ReturnType<typeof getCompactRules>): ChainInfo {
  const C = computeChainStats(s.cols, s.deck, s.n, s.streak, cr, 3);
  const T = cr.table;
  let stuck = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const k = s.deck[r]!;
    if (k === 0) continue;
    let safe = false;
    for (let c = 0; c < s.cols.length && !safe; c++) if (s.cols[c] === 0 || !(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) safe = true;
    if (!safe) stuck += k;
  }
  return {
    armedLanes: C.armedLanes,
    scoringOuts: C.scoringOutCards,
    scoringRanks: C.scoringRanks,
    cardsRemaining: s.n,
    pScoreNext: C.p1,
    pChain2: C.p2,
    pChain3: C.p3,
    pNoSafeColumn: s.n > 0 ? stuck / s.n : 0,
    streakAfter: s.streak,
  };
}

function immediateOutcome(s: CompactState, r: number, m: number, cr: ReturnType<typeof getCompactRules>): Imm {
  const hold = moveHold(m);
  const target = moveTarget(m);
  const savedHold = hold >= 0 ? s.cols[hold]! : 0;
  const savedTarget = s.cols[target]!;
  const holds = s.holds;
  const holdsUsed = s.holdsUsed;
  const busts = s.busts;
  const streak = s.streak;
  const score = s.score;
  compactApply(s, r, hold, target, cr);
  const step = {
    points: STEP.points,
    streakBonus: STEP.streakBonus,
    tableIndex: STEP.tableIndex,
    bust: STEP.bust,
    scored: STEP.scored,
    gameOver: STEP.gameOver,
  };
  const imm: Imm = {
    ...step,
    clears: (cr.table.flags[step.tableIndex]! & F_CLEARS) !== 0,
    usesHold: hold >= 0,
    chain: chainInfoOf(s, cr),
  };
  if (hold >= 0) s.cols[hold] = savedHold;
  s.cols[target] = savedTarget;
  s.holds = holds;
  s.holdsUsed = holdsUsed;
  s.busts = busts;
  s.streak = streak;
  s.score = score;
  return imm;
}

export interface RecommendV2Options {
  readonly model: ValueModelData;
  readonly rules?: GameRules;
  readonly timeBudgetMs?: number;
  readonly search?: SearchConfig;
  readonly engineLabel?: string;
}

export function recommendMoveV2(state: GameState, incomingCard: Rank, options: RecommendV2Options): Recommendation {
  const t0 = now();
  const rules = options.rules ?? GAME_RULES;
  const cfg = options.search ?? DEFAULT_LIVE_SEARCH;
  const { vm, search } = searcherFor(options.model, rules, cfg);
  const cr = search.cr;
  const r = rankIndex(incomingCard);
  if ((state.remainingDeck[r] ?? 0) <= 0) throw new Error(`No ${rankLabel(incomingCard)} remaining in the deck`);
  if (state.gameOver) throw new Error('Game is over');

  const s = compactFromGame(state, incomingCard, rules);
  const buf = new Int32Array(64);
  const k = enumerateMoves(s, r, 1, cr, buf);
  const moves = buf.subarray(0, k);

  // Instant result: one-ply value of every move (µs).
  const instant = new Float64Array(k);
  const imms: Imm[] = [];
  for (let i = 0; i < k; i++) {
    instant[i] = valueAfterMove(s, r, moves[i]!, vm, cr);
    imms.push(immediateOutcome(s, r, moves[i]!, cr));
  }

  let values: Float64Array<ArrayBufferLike> = instant;
  let depth = 0;
  let exact = false;
  let telemetry = { nodes: 0, chanceNodes: 0, decisionNodes: 0, leafEvals: k, ttLookups: 0, ttHits: 0, timeMs: 0, timedOut: false, extensions: 0, tactical: false };
  if (k > 1) {
    // Selective deepening: tactical positions (live streak, 2+ armed lanes, premium candidates,
    // late deck, lock danger) get a larger time budget; quiet positions stay fast.
    const baseBudget = options.timeBudgetMs ?? 40;
    const budget = search.isTactical(s) ? baseBudget * cfg.tacticalBudgetFactor : baseBudget;
    const res = search.search(s, r, moves, t0 + budget, Infinity);
    telemetry = res.telemetry;
    if (res.telemetry.depth >= 1) {
      values = res.values;
      depth = res.telemetry.depth;
      exact = res.telemetry.exact;
    }
  }

  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => values[b]! - values[a]! || a - b);
  const bestI = order[0]!;
  const bestMove = toCardMove(moves[bestI]!);
  const bestImm = imms[bestI]!;
  const linear = vm.profile.linear;

  const outcomeOf = (imm: Imm): MoveOutcome => ({
    points: imm.points,
    streakBonus: imm.streakBonus,
    scores: imm.scored ? cr.scoreTypes[imm.tableIndex]! : [],
    busts: imm.bust,
    usesHold: imm.usesHold,
    clearsColumn: imm.clears,
    gameOver: imm.gameOver,
  });

  const alternatives: CandidateEvaluation[] = order.map((i) => {
    const mv = toCardMove(moves[i]!);
    const imm = imms[i]!;
    const v = values[i]!;
    return {
      move: mv,
      label: moveLabel(mv),
      value: v,
      outcome: outcomeOf(imm),
      chain: imm.chain,
      terms: [
        { key: 'immediate', label: 'immediate points', value: imm.points },
        { key: 'future', label: linear ? 'expected future points (est.)' : 'expected future utility (est.)', value: v - (linear ? state.currentScore + imm.points : 0) },
        { key: 'lookahead', label: `search depth ${depth}${exact ? ' (exact)' : ''}`, value: v - instant[i]! },
      ],
    };
  });

  // Reasons.
  const T = cr.table;
  let safePlayExists = false;
  for (let c = 0; c < s.cols.length; c++) if (!(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) safePlayExists = true;
  const reasons: string[] = [];
  if (bestImm.bust) {
    reasons.push(
      s.holds > 0
        ? `Bust accepted in C${bestMove.column + 1} (−1 life): the search values keeping the Hold higher`
        : `No safe column and no Holds left – bust C${bestMove.column + 1} (−1 life)`,
    );
  }
  if (bestMove.type === 'HOLD_AND_PLAY') {
    reasons.push(
      safePlayExists
        ? `Hold C${bestMove.holdColumn + 1}: expected final score is higher than any plain play (${s.holds - 1} Hold${s.holds - 1 === 1 ? '' : 's'} left)`
        : `Every column busts on this ${rankLabel(incomingCard)} – Hold C${bestMove.holdColumn + 1} saves a life`,
    );
  }
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  if (bestImm.scored) {
    const base = bestImm.points - bestImm.streakBonus;
    reasons.push(
      `Completes ${cr.scoreTypes[bestImm.tableIndex]!.map(scoreTypeLabel).join(' + ')} (+${Math.round(base).toLocaleString('en-US')})` +
        (bestImm.streakBonus > 0 ? ` · ${streakLabel(bestImm.chain.streakAfter)} +${bestImm.streakBonus}` : ''),
    );
  } else {
    // BUILD / ARM: was an immediate score available and declined?
    let declined = -1;
    for (let i = 0; i < k; i++) if (imms[i]!.scored && (declined < 0 || imms[i]!.points > imms[declined]!.points)) declined = i;
    if (declined >= 0) {
      const d = imms[declined]!;
      reasons.push(
        `Delays the immediate +${Math.round(d.points).toLocaleString('en-US')} (${moveLabel(toCardMove(moves[declined]!))}): expected final score is ${Math.round(values[bestI]! - values[declined]!)} higher – that line leaves ${d.chain.armedLanes} armed lane${d.chain.armedLanes === 1 ? '' : 's'} / ${d.chain.scoringOuts} outs, P(2-chain) ${pc(d.chain.pChain2)}`,
      );
    }
  }
  const ch = bestImm.chain;
  if (!bestImm.gameOver && ch.cardsRemaining > 0) {
    reasons.push(
      `${ch.armedLanes} armed lane${ch.armedLanes === 1 ? '' : 's'} · ${ch.scoringOuts} of ${ch.cardsRemaining} cards score next (${pc(ch.pScoreNext)}) · 2-card chain ${pc(ch.pChain2)} · 3-card chain ${pc(ch.pChain3)}`,
    );
    if (ch.pNoSafeColumn >= 0.02) reasons.push(`Perfect-run risk: ${(ch.pNoSafeColumn * 100).toFixed(1)}% the next card has no safe column`);
  }
  const runner = order[1];
  if (runner !== undefined) {
    const gap = values[bestI]! - values[runner]!;
    reasons.push(
      linear
        ? `Expected final score ≈ ${Math.round(values[bestI]!).toLocaleString('en-US')} (est.), ${Math.round(gap)} ahead of ${moveLabel(toCardMove(moves[runner]!))}`
        : `Expected utility ${Math.round(values[bestI]!).toLocaleString('en-US')} (est.), ${Math.round(gap)} ahead of ${moveLabel(toCardMove(moves[runner]!))}`,
    );
  }
  reasons.push(exact ? `Exact endgame solve (${s.n} cards left)` : depth > 0 ? `Search depth ${depth} · ${telemetry.nodes.toLocaleString('en-US')} nodes` : 'Instant one-ply value (search did not complete depth 1)');

  const gap = runner !== undefined ? values[bestI]! - values[runner]! : Infinity;
  const confidence = gap === Infinity ? 1 : gap / (gap + 150);
  let action: RecommendedAction = 'PLAY';
  if (bestImm.bust) action = 'BUST_ACCEPTED';
  else if (bestMove.type === 'HOLD_AND_PLAY') action = 'HOLD_AND_PLAY';

  return {
    action,
    move: bestMove,
    columnIndex: bestMove.column,
    holdColumnIndex: bestMove.type === 'HOLD_AND_PLAY' ? bestMove.holdColumn : null,
    incomingCard,
    value: values[bestI]!,
    confidence,
    alternatives,
    reasons,
    outcome: outcomeOf(bestImm),
    engine: 'v2',
    depth,
    decisionMs: now() - t0,
    fellBack: k > 1 && depth === 0,
    search: {
      engineLabel: options.engineLabel ?? `${options.model.name} · ${vm.profile.label}`,
      depth,
      exact,
      nodes: telemetry.nodes,
      chanceNodes: telemetry.chanceNodes,
      decisionNodes: telemetry.decisionNodes,
      leafEvals: telemetry.leafEvals,
      ttHitRate: telemetry.ttLookups > 0 ? telemetry.ttHits / telemetry.ttLookups : 0,
      timeMs: telemetry.timeMs,
      timedOut: telemetry.timedOut,
      extensions: telemetry.extensions,
      tactical: telemetry.tactical,
      valueUnits: linear ? 'score' : 'utility',
    },
  };
}
