import { groupOf, GROUP_ACE, GROUP_TEN } from '../../src/blackjack/cards';
import { dealerNaturalAllowed, type MatchState } from '../../src/blackjack/match';
import { endPenalty } from '../../src/blackjack/rules';
import { affordable, chart, event, researchActions, stopped, TARGET, type Scenario } from './sim';
import type { Action } from '../../src/blackjack/engine';

interface Outcome {
  target: number;
  chips: number;
  win: number;
  push: number;
  lose: number;
}
export const ENDGAME_LIMIT = 12;
const NODE_LIMIT = 12_000;
class NodeLimit extends Error {}
const EMPTY: Outcome = { target: 0, chips: 0, win: 0, push: 0, lose: 0 };
const FIELDS = Object.keys(EMPTY) as (keyof Outcome)[];

/** The physical draw is exchangeable with all unseen cards after accounting for any live peek. */
export function revealProbabilities(s: MatchState, purpose: 'draw' | 'hole' | 'second'): [number, number][] {
  const counts = s.count.unseen;
  const pool = s.count.undealt + s.count.unknownDealt;
  const up = groupOf(s.round!.up!);
  const checked = s.round!.dealerChecked === true && !s.round!.dealerNatural && s.round!.dealer.length === 1;
  const banned = !checked ? -1 : up === GROUP_ACE ? GROUP_TEN : GROUP_ACE;
  const allowed = pool - counts.reduce((sum, count, rank) => sum + (groupOf(rank) === banned ? count : 0), 0);
  if (pool < 1 || purpose === 'draw' && s.count.undealt < 1 || allowed < 1) throw new Error('Impossible information state');
  return counts.flatMap((count, rank) => {
    if (!count) return [];
    const holeP = groupOf(rank) === banned ? 0 : count / allowed;
    const p = purpose === 'hole' ? holeP : purpose === 'draw' && checked ? (count - holeP) / (pool - 1) : count / pool;
    return p > 0 ? [[rank, p] as [number, number]] : [];
  });
}

export function rankActions<T extends string | number>(values: readonly { choice: T; pTarget: number; expectedChips: number }[], objective: 'target' | 'ev'): T {
  const metric = objective === 'target' ? 'pTarget' : 'expectedChips';
  return values.reduce((best, a) => a[metric] > best[metric] + 1e-12 || (objective === 'target' && Math.abs(a.pTarget - best.pTarget) <= 1e-12 && a.expectedChips > best.expectedChips + 1e-10) ? a : best).choice;
}

interface SearchOptions {
  readonly exactFutureRounds?: boolean;
  readonly preserveChartUntilCut?: boolean;
  readonly maxNodes?: number;
  /** Research-only override for a budgeted approximate continuation search. */
  readonly maxUnseen?: number;
}

/** Exhaustive public-state solver for small shoes. Optional continuation prices post-round bankrolls. */
export function endgame(s: MatchState, sc: Scenario, elapsed: number, objective: 'target' | 'ev', continuation?: (cards: number, bankroll: number, elapsed: number) => number, options: SearchOptions = {}) {
  if (s.count.undealt + s.count.unknownDealt > (options.maxUnseen ?? ENDGAME_LIMIT)) return null;
  if (!continuation && !options.exactFutureRounds && s.count.undealt > Math.max(3, sc.cut) && !(sc.clock && elapsed >= sc.clock)) return null;
  if (s.phase !== 'bet' && s.phase !== 'action') return null;
  const openingBankroll = s.bankroll + s.committed;
  const memo = new Map<string, Outcome>();
  const futureMemo = new Map<string, number>();
  const nodeLimit = options.maxNodes ?? NODE_LIMIT;
  let nodes = 0;
  function spendNode() {
    if (++nodes > nodeLimit) throw new NodeLimit();
  }
  function future(state: MatchState, time: number) {
    const key = JSON.stringify([state.bankroll, state.count.unseen, state.count.undealt, sc.clock ? time : 0]);
    const hit = futureMemo.get(key);
    if (hit !== undefined) return hit;
    spendNode();
    const next = event(state, { type: 'NEXT_HAND' });
    const unseen = next.count.unseen;
    const pool = next.count.undealt + next.count.unknownDealt;
    let total = 0;
    for (let first = 0; first < unseen.length; first++) {
      if (!unseen[first]) continue;
      const showingFirst = event(next, { type: 'FIRST_CARD', rank: first });
      for (let up = 0; up < unseen.length; up++) {
        const count = showingFirst.count.unseen[up]!;
        if (!count) continue;
        const offer = event(showingFirst, { type: 'UPCARD', rank: up });
        const values = alternatives(offer, time + 2 * sc.cardSeconds, affordable(offer));
        total += unseen[first]! / pool * count / (pool - 1) * values.find(a => a.choice === rankActions(values, objective))!.out.target;
      }
    }
    futureMemo.set(key, total);
    return total;
  }
  function terminal(state: MatchState, time: number): Outcome {
    const net = state.bankroll - openingBankroll;
    const terminalScore = state.bankroll - endPenalty(sc.rules, state.count.undealt);
    const target = stopped(state, sc, time) || !options.exactFutureRounds && !continuation
      ? Number(terminalScore >= TARGET)
      : options.exactFutureRounds ? future(state, time) : continuation!(state.count.undealt, state.bankroll, time);
    return { target, chips: net, win: Number(net > 0), push: Number(net === 0), lose: Number(net < 0) };
  }
  function combine(outcomes: readonly (readonly [number, Outcome])[]): Outcome {
    const result = { ...EMPTY };
    for (const [p, out] of outcomes) for (const key of FIELDS) result[key] += p * out[key];
    return result;
  }
  function draw(state: MatchState, time: number, purpose: 'draw' | 'hole' | 'second', type: 'CARD' | 'HOLE_CARD' | 'SECOND_CARD' | 'DEALER_CARD') {
    return combine(revealProbabilities(state, purpose).map(([rank, p]) => [p, visit(event(state, { type, rank }), time + sc.cardSeconds, type === 'SECOND_CARD')]));
  }
  function applyChoice(state: MatchState, time: number, choice: Action | number): Outcome {
    return visit(typeof choice === 'number' ? event(state, { type: 'BET', stake: choice }) : event(state, { type: 'ACTION', action: choice }), time + sc.decisionSeconds, false);
  }
  function alternatives<T extends number | Action>(state: MatchState, time: number, choices: readonly T[]) {
    return choices.map(choice => {
      const out = applyChoice(state, time, choice);
      return { choice, pTarget: out.target, expectedChips: out.chips, pWin: out.win, pPush: out.push, pLose: out.lose, out };
    });
  }
  function visit(state: MatchState, time: number, pendingPeek: boolean): Outcome {
    if (state.phase === 'settled') return terminal(state, time);
    const r = state.round!;
    const key = JSON.stringify([state.phase, state.bankroll, state.count.unseen, state.count.undealt, r.active, r.awaiting, r.dealer, r.dealerChecked, r.dealerNatural, r.hands.map(h => [h.cards.slice().sort((a, b) => a - b), h.stake, h.done, h.doubled, h.split, h.natural]), pendingPeek, sc.clock ? time : 0]);
    const prior = memo.get(key);
    if (prior) return prior;
    spendNode();
    let out: Outcome;
    if (pendingPeek && dealerNaturalAllowed(state)) {
      // The no-natural flag in the reducer is provisional until the simulator applies the peek event.
      const up = groupOf(r.up!);
      const banned = up === GROUP_ACE ? GROUP_TEN : GROUP_ACE;
      const n = state.count.undealt + state.count.unknownDealt;
      const natural = state.count.unseen.flatMap((count, rank) => groupOf(rank) === banned && count > 0 ? [[rank, count / n] as const] : []);
      const pNatural = natural.reduce((sum, [, p]) => sum + p, 0);
      const peek = event(state, { type: 'PEEK', natural: true });
      const outcomes: [number, Outcome][] = natural.map(([rank, p]) => [p, terminal(event(peek, { type: 'HOLE_CARD', rank }), time + sc.cardSeconds)]);
      if (pNatural < 1 - 1e-12) outcomes.push([1 - pNatural, visit(state, time, false)]);
      out = combine(outcomes);
    } else if (state.phase === 'second') out = draw(state, time, 'second', 'SECOND_CARD');
    else if (state.phase === 'card') out = draw(state, time, 'draw', 'CARD');
    else if (state.phase === 'hole') out = draw(state, time, 'hole', 'HOLE_CARD');
    else if (state.phase === 'dealer') out = draw(state, time, 'draw', 'DEALER_CARD');
    else if (state.phase === 'action') {
      if (options.preserveChartUntilCut && state.count.undealt > Math.max(3, sc.cut)) {
        out = applyChoice(state, time, chart(state));
      } else {
        const values = alternatives(state, time, researchActions(state));
        out = values.find(a => a.choice === rankActions(values, objective))!.out;
      }
    } else throw new Error(`Unexpected search phase ${state.phase}`);
    memo.set(key, out);
    return out;
  }
  try {
    const values = alternatives<number | Action>(s, elapsed, s.phase === 'bet' ? affordable(s) : researchActions(s));
    const choice = rankActions(values, objective);
    return { choice, basis: options.exactFutureRounds ? 'exact late-shoe betting' : continuation ? 'exact round with approximate continuation' : 'exact final round', nodes, alternatives: values.map(({ out: _out, ...a }) => a) };
  } catch (error) {
    if (!(error instanceof NodeLimit)) throw error;
    return null;
  }
}
