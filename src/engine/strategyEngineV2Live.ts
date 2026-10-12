/**
 * Live recommendation with the V2 engine (learned value function + adaptive
 * search). The instant result (depth-1 expectimax over V, ~60 µs) is computed
 * first; the deeper search then refines it under the hard time budget and the
 * deepest fully completed depth wins. The UI never waits longer than the budget.
 */
import type { CandidateEvaluation, CardMove, ChainInfo, GameState, MoveOutcome, Rank, Recommendation, RecommendedAction } from '../types/game';
import { GAME_RULES, streakLabel, type GameRules } from '../config/gameRules';
import { computeChainStats } from './chainReadiness';
import { rankAt, rankIndex, rankLabel } from './cards';
import { F_BUST, F_CLEARS, RANK_STRIDE } from './columnTable';
import { compactApply, compactFromGame, encodeMove, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from './compactGame';
import { planUndoRecovery, type UndoRecoveryPlan } from './blitzPlanning';
import { BLITZ_RECOVERY_BUDGET, type BlitzRecoveryBudget } from '../config/blitzEngine';
import { perfectProbability } from './perfectModel';
import { scoreTypeLabel } from './scoringEngine';
import { createSearchV2, createSharedBudget, DEFAULT_LIVE_SEARCH, type SearchConfig, type SearchV2 } from './strategyEngineV2';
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
  for (let r = 0; r < cr.nr; r++) {
    const k = s.deck[r]!;
    if (k === 0) continue;
    let safe = false;
    for (let c = 0; c < s.cols.length && !safe; c++) if (s.cols[c] === 0 || !(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safe = true;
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

/** What one live recovery evaluation cost and whether a limit stopped it (filled into `options.telemetry`). */
export interface RecoveryTelemetry {
  ms: number;
  nodesUsed: number;
  statesUsed: number;
  /** The first limit that stopped a computation (an exact solve may still be followed by a bounded search), or null. */
  exhausted: 'deadline' | 'nodes' | 'states' | null;
  /** True when the alternatives were valued (a null plan then means: no alternative beats accepting the bust). */
  completed: boolean;
  /** True when a recovery was offered (a plan was returned). `completed`, `exhausted` and `offered` can all hold at once. */
  offered: boolean;
  /** Number of alternatives the previous card could be re-placed with (0 = nothing to evaluate). */
  alternatives: number;
}

export function emptyRecoveryTelemetry(): RecoveryTelemetry {
  return { ms: 0, nodesUsed: 0, statesUsed: 0, exhausted: null, completed: false, offered: false, alternatives: 0 };
}

/**
 * 21 Blitz UNDO RECOVERY on real game states: when every placement of `card` busts, is undoing the previous card
 * (`prevCard`, placed with `prevMove` on `prevState`) and putting it elsewhere – knowing `card` follows – worth more
 * than accepting the bust (`acceptValue` = the expected final score of the best busting move now)? `costPoints` is the
 * time price of undo + re-place. The caller checks that the previous placement is still undoable in the client
 * (latest action, no clear / bust / game end since). Returns null when nothing beats accepting the bust.
 *
 * BOUNDED (2026-10-12): the whole evaluation – every alternative, the exact solve inside the endgame window and the
 * search it falls back to – shares one budget (`options.budget`, default BLITZ_RECOVERY_BUDGET: 50 ms, 8,000 nodes,
 * 40,000 solver states). When the budget runs out first, the answer is null: no offer, and the caller keeps the legal
 * base recommendation it already has. The searcher is the live one (same memo and table as the recommendation).
 */
export function planUndoRecoveryLive(
  prevState: GameState,
  prevCard: Rank,
  prevMove: CardMove,
  card: Rank,
  acceptValue: number,
  costPoints: number,
  options: Pick<RecommendV2Options, 'model' | 'rules' | 'search'> & { readonly budget?: BlitzRecoveryBudget; readonly telemetry?: RecoveryTelemetry },
): (UndoRecoveryPlan & { readonly replace: CardMove }) | null {
  const t0 = now();
  const rules = options.rules ?? GAME_RULES;
  const cfg = options.search ?? DEFAULT_LIVE_SEARCH;
  const b = options.budget ?? BLITZ_RECOVERY_BUDGET;
  const budget = createSharedBudget(t0 + b.deadlineMs, b.nodes, b.states);
  const { search } = searcherFor(options.model, rules, cfg);
  const prev = compactFromGame(prevState, prevCard, rules);
  const prevCode = prevMove.type === 'HOLD_AND_PLAY' ? encodeMove(prevMove.holdColumn, prevMove.column) : encodeMove(-1, prevMove.column);
  let plan: UndoRecoveryPlan | null = null;
  let alternatives = 0;
  try {
    const buf = new Int32Array(64);
    alternatives = search.rootMoveList(prev, rankIndex(prevCard), buf) - 1; // minus the move actually played
    plan = planUndoRecovery(search, prev, rankIndex(prevCard), prevCode, rankIndex(card), acceptValue, costPoints, budget);
  } finally {
    const t = options.telemetry;
    if (t) {
      t.ms = now() - t0;
      t.nodesUsed = budget.nodesUsed;
      t.statesUsed = budget.statesUsed;
      t.exhausted = budget.exhausted;
      t.completed = budget.completed;
      t.offered = plan !== null;
      t.alternatives = Math.max(0, alternatives);
    }
  }
  return plan ? { ...plan, replace: toCardMove(plan.replaceMove) } : null;
}

/**
 * Share of the decision's time budget the exact endgame solver may use before the normal search
 * takes over (so the total stays inside the same latency ceiling whether or not the solve finishes).
 */
const ENDGAME_BUDGET_SHARE = 0.6;

/**
 * IDLE-TIME PONDERING. Between two cards the player is busy placing the last one and reading the
 * next – the engine is idle. `ponderEndgame` spends one short slice (a few ms, on the main thread,
 * called from a timer) pre-solving the position that the next card will be played on. The work
 * accumulates in the solver's persistent memo, so when the card is entered the exact answer is a
 * lookup. Returns true when the position is completely solved (nothing left to ponder).
 */
export function ponderEndgame(state: GameState, options: Pick<RecommendV2Options, 'model' | 'rules' | 'search'>, sliceMs: number): boolean {
  const rules = options.rules ?? GAME_RULES;
  const cfg = options.search ?? DEFAULT_LIVE_SEARCH;
  if (!cfg.endgame || state.gameOver) return true;
  const { search } = searcherFor(options.model, rules, cfg);
  const s = compactFromGame(state, null, rules);
  return search.ponderSlice(s, now() + sliceMs);
}

/**
 * Root values prepared in the background (ponder worker) for exactly this state and this card.
 * IDENTITY IS THE CALLER'S JOB: the producer and the consumer must key results on the COMPLETE state
 * (lanes in their actual order, all ten deck counts, STAYs, busts, streak, banked score, the card) plus the
 * model, the rules version and the search configuration – see engine/ponderCore.ts. The check done here
 * (same move codes in the same order, finite values) is only a last sanity net: move codes are lane pairs
 * and look the same in many different positions.
 */
export interface PrecomputedSearch {
  readonly moves: ArrayLike<number>;
  /** Expected FINAL score per move (banked score included), same order as `moves`. */
  readonly values: ArrayLike<number>;
  readonly depth: number;
  readonly nodes: number;
  readonly timeMs: number;
  /** True when `values` are the exact endgame solver's (phase 13): the live path takes them as the EXACT endgame. */
  readonly exact?: boolean;
}

export interface RecommendV2Options {
  readonly model: ValueModelData;
  readonly rules?: GameRules;
  readonly timeBudgetMs?: number;
  readonly search?: SearchConfig;
  readonly engineLabel?: string;
  /** Background pre-search of this exact decision (see PrecomputedSearch); used instead of searching now. */
  readonly precomputed?: PrecomputedSearch | null;
  /**
   * 21 Blitz: the NEXT card when the player has looked at it. The root decision is then conditioned on it (the exact
   * solver and the search branch deterministically on that rank after the incoming card); a background pre-search –
   * computed without that knowledge – is ignored. Null / absent = the next card is unknown.
   */
  readonly knownNext?: Rank | null;
}

function usablePrecomputed(p: PrecomputedSearch | null | undefined, moves: Int32Array): p is PrecomputedSearch {
  if (!p || p.depth < 1 || p.moves.length !== moves.length || p.values.length !== moves.length) return false;
  for (let i = 0; i < moves.length; i++) {
    if (p.moves[i] !== moves[i]) return false;
    const v = p.values[i]!;
    if (!(v === v) || v === Infinity || v === -Infinity) return false;
  }
  return true;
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
  // known next card: must still be in the deck once the incoming card is removed (a second copy when it is the same rank)
  const known = options.knownNext ? rankIndex(options.knownNext) : -1;
  if (known >= 0 && !(s.deck[known]! > 0)) throw new Error(`The next card cannot be a ${rankLabel(options.knownNext!)}: none remain in the deck`);
  const buf = new Int32Array(64);
  // the search's own root enumeration: without the provably dominated STAYs, and – safety-first – without the
  // immediately busting moves whenever a non-busting play or STAY-then-play exists
  const k = search.rootMoveList(s, r, buf);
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
  let endgameExact = false;
  let source: 'ponder' | 'search' | 'endgame' | 'instant' = 'instant';
  if (k > 1) {
    // Selective deepening: tactical positions (live streak, 2+ armed lanes, premium candidates,
    // late deck, lock danger) get a larger time budget; quiet positions stay fast.
    const baseBudget = options.timeBudgetMs ?? 40;
    let budget = search.isTactical(s) ? baseBudget * cfg.tacticalBudgetFactor : baseBudget;
    // late-game deepening: more time when the end of the deck is within a deeper search's reach
    if (cfg.lateBoost && s.n + 1 <= cfg.lateBoost.cards) budget *= cfg.lateBoost.factor;
    // EXACT ENDGAME: inside its range the specialised solver decides. It usually answers from its
    // memo (the previous decision and the idle-time pondering already solved this position); when it
    // cannot finish in its share of the budget, the normal search takes the rest of the time, and
    // everything the solver did stays memoised for the next card.
    const eg = cfg.endgame;
    const expandedBefore = search.endgameStats.expanded;
    // a pre-search never knows the next card: with one known, the decision is searched now, conditioned on it
    const pre = known >= 0 ? null : options.precomputed;
    // the worker already solved this decision exactly (phase 13): no solve on the input path at all
    const preExact = usablePrecomputed(pre, moves) && pre.exact === true && eg !== undefined && s.n + 1 <= eg.maxCards;
    const egValues = !preExact && eg && s.n + 1 <= eg.maxCards ? search.solveEndgame(s, r, moves, t0 + budget * ENDGAME_BUDGET_SHARE, undefined, known) : null;
    if (preExact) {
      values = Float64Array.from(pre!.values);
      depth = s.n + 1;
      exact = true;
      endgameExact = true;
      telemetry = { ...telemetry, nodes: pre!.nodes, timeMs: pre!.timeMs, tactical: true };
      source = 'endgame';
    } else if (egValues) {
      values = egValues;
      depth = s.n + 1;
      exact = true;
      endgameExact = true;
      telemetry = { ...telemetry, nodes: search.endgameStats.expanded - expandedBefore, timeMs: now() - t0, tactical: true };
      source = 'endgame';
    } else if (usablePrecomputed(pre, moves)) {
      // BACKGROUND PONDERING: this exact decision (state + card) was already searched while the previous
      // card was being placed – with a larger budget than the input path could ever afford. No waiting.
      values = Float64Array.from(pre.values);
      depth = pre.depth;
      telemetry = { ...telemetry, nodes: pre.nodes, timeMs: pre.timeMs };
      source = 'ponder';
    } else {
      // a close decision in a quiet position may use the time up to the same hard ceiling a tactical one gets
      const res = search.search(s, r, moves, t0 + budget, Infinity, t0 + baseBudget * cfg.tacticalBudgetFactor, known);
      telemetry = res.telemetry;
      if (res.telemetry.depth >= 1) {
        values = res.values;
        depth = res.telemetry.depth;
        exact = res.telemetry.exact;
        source = 'search';
      }
    }
  }

  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => values[b]! - values[a]! || a - b);
  // near-ties: the safety-first tie-break (keep the STAY, then the more flexible board) – plain argmax otherwise.
  // Research knobs act here too (the one root choke point): with SearchConfig.rolloutTieBreak (phase 15, in no shipped
  // configuration) this call would run the paired playouts synchronously ON THE INPUT PATH – measured 4–38 s per
  // tie-break decision (N = 16–128) against the 49 ms ceiling. Never set it on a live configuration.
  const bestI = search.pickBest(s, r, moves, values);
  if (bestI !== order[0]) order.splice(order.indexOf(bestI), 1), order.unshift(bestI);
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
        {
          key: 'future',
          label: !linear ? 'expected future utility (est.)' : endgameExact && cfg.endgameTarget ? `expected future points + ${cfg.endgameTarget.bonus.toLocaleString('en-US')} × P(≥ ${cfg.endgameTarget.score.toLocaleString('en-US')}) (planning value)` : 'expected future points (est.)',
          value: v - (linear ? state.currentScore + imm.points : 0),
        },
        { key: 'lookahead', label: `search depth ${depth}${exact ? ' (exact)' : ''}`, value: v - instant[i]! },
      ],
    };
  });

  // Reasons.
  const T = cr.table;
  let safePlayExists = false;
  for (let c = 0; c < s.cols.length; c++) if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safePlayExists = true;
  const reasons: string[] = [];
  if (bestImm.bust) {
    // A configuration without the safety rule (research engines, the frozen optimal-7) can bust DELIBERATELY while a
    // safe column exists: say so, instead of claiming there was no safe column. Production never does (phase 14).
    reasons.push(
      safePlayExists
        ? `Bust C${bestMove.column + 1} on purpose (−1 life): emptying this column is valued above every safe placement${s.holds > 0 ? ' and above spending a Hold' : ''}`
        : s.holds > 0
          ? `Bust accepted in C${bestMove.column + 1} (−1 life): every column busts on this card and the search values keeping the Hold higher`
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
    if (ch.pNoSafeColumn >= 0.02) reasons.push(`${rules.blitz ? 'Bust risk' : 'Perfect-run risk'}: ${(ch.pNoSafeColumn * 100).toFixed(1)}% the next card has no safe column`);
    // calibrated P(the deck is finished with the Perfect bonus) after this move – information only. Triumph only: the
    // calibration is Triumph's, and the Blitz "perfect" (an empty board) is a different event.
    if (!rules.blitz && state.perfectRunStillPossible && !bestImm.bust) {
      const afterBest = compactFromGame(state, incomingCard, rules);
      compactApply(afterBest, r, moveHold(moves[bestI]!), moveTarget(moves[bestI]!), cr);
      const pPerfect = perfectProbability(afterBest, cr);
      if (pPerfect !== null && pPerfect < 0.995) reasons.push(`Perfect bonus: ≈ ${Math.round(pPerfect * 100)} % chance to keep it to the end (calibrated)`);
    }
  }
  const runner = order[1];
  const safetyFirst = search.bustPenalty > 0;
  if (runner !== undefined && safetyFirst) {
    const gap = values[bestI]! - values[runner]!;
    reasons.push(
      `Safety first: lowest estimated risk of a bust, then the highest expected score – ${Math.round(gap)} safety-adjusted points ahead of ${moveLabel(toCardMove(moves[runner]!))} (one expected bust counts ${search.bustPenalty.toLocaleString('en-US')})`,
    );
  } else if (runner !== undefined) {
    const gap = values[bestI]! - values[runner]!;
    reasons.push(
      linear
        ? `Expected final score ${endgameExact ? '=' : '≈'} ${Math.round(values[bestI]!).toLocaleString('en-US')} (${endgameExact ? 'EXACT' : 'est.'}), ${Math.round(gap)} ahead of ${moveLabel(toCardMove(moves[runner]!))}`
        : `Expected utility ${Math.round(values[bestI]!).toLocaleString('en-US')} (est.), ${Math.round(gap)} ahead of ${moveLabel(toCardMove(moves[runner]!))}`,
    );
  }
  reasons.push(
    endgameExact
      ? safetyFirst
        ? `EXACT endgame (${s.n} cards left after this one): the safest line under the rules, then the highest expected score`
        : `EXACT endgame (${s.n} cards left after this one): expected remaining +${Math.round(values[bestI]! - state.currentScore).toLocaleString('en-US')} with perfect play from here`
      : exact
        ? `Full-depth search (${s.n} cards left)`
        : depth > 0
          ? `Search depth ${depth} · ${telemetry.nodes.toLocaleString('en-US')} nodes${source === 'ponder' ? ' (prepared in the background before the card arrived)' : ''}`
          : 'Instant one-ply value (search did not complete depth 1)',
  );

  // TERMINAL-DECK PLANNING (exact endgame): the projected sequence – what each possible next card will do.
  let endgame: Recommendation['endgame'];
  if (endgameExact && !bestImm.gameOver && s.n > 0) {
    const after = compactFromGame(state, incomingCard, rules);
    compactApply(after, r, moveHold(moves[bestI]!), moveTarget(moves[bestI]!), cr);
    const plan = search.endgamePlan(after, t0 + (options.timeBudgetMs ?? 40) * cfg.tacticalBudgetFactor);
    if (plan) {
      endgame = {
        expectedRemaining: values[bestI]! - state.currentScore,
        plan: plan.map((row) => ({ rank: rankAt(row.rank), copies: row.copies, move: toCardMove(row.move), reward: row.reward, expectedRemaining: row.value })),
      };
      const line = plan
        .slice()
        .sort((a, b) => b.copies - a.copies)
        .map((row) => `${rankLabel(rankAt(row.rank))}→${moveLabel(toCardMove(row.move)).replace('PLAY ', '')}${row.reward > 0 ? ` +${row.reward}` : row.busts ? ' BUST' : ''}`)
        .join(' · ');
      reasons.push(`Plan for the next card: ${line}`);
    }
  }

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
    endgame,
    knownNext: options.knownNext ?? null,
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
      source,
    },
  };
}
