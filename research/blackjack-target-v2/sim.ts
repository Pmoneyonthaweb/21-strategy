import { createRng, deriveSeed } from '../../src/engine/cards';
import { fullShoe, groupOf, rankIndexValue } from '../../src/blackjack/cards';
import { handTotal, isPair } from '../../src/blackjack/hand';
import { applyEvent, dealerNaturalAllowed, initialMatch, legalActions, type BjEvent, type BjEventInput, type MatchState } from '../../src/blackjack/match';
import { ARENA_RULES, endPenalty, type BlackjackRules } from '../../src/blackjack/rules';
import type { Action } from '../../src/blackjack/engine';

export const SEED_BASE = 2_000_003;
export const TARGET = 5_000;
export const PROFILE = { ...ARENA_RULES, startingBankroll: 4_000 } satisfies BlackjackRules;
export interface Scenario {
  rules: BlackjackRules;
  cut: number;
  clock: number;
  cardSeconds: number;
  decisionSeconds: number;
}
export const DEFAULT_SCENARIO: Scenario = { rules: PROFILE, cut: 12, clock: 0, cardSeconds: 2, decisionSeconds: 1.5 };

export function event(s: MatchState, e: BjEventInput): MatchState {
  return applyEvent(s, { ...e, at: null } as BjEvent);
}

export function stopped(s: MatchState, sc: Scenario, elapsed: number): boolean {
  return s.count.undealt <= Math.max(3, sc.cut) || s.bankroll < sc.rules.betOptions[0]! || (sc.clock > 0 && elapsed >= sc.clock);
}

export function dealOrder(index: number, decks: number): number[] {
  const deck = fullShoe(decks).flatMap((n, r) => Array<number>(n).fill(r));
  const rng = createRng(deriveSeed(SEED_BASE, index));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

export interface AuditChoice {
  choice: string | number;
  basis: string;
  alternatives?: readonly unknown[];
}
export interface Policy {
  bet(s: MatchState, seconds: number): number | AuditChoice;
  act(s: MatchState, seconds: number): Action | AuditChoice;
}
export interface AuditRecord {
  state: { bankroll: number; committed: number; undealt: number; unknown: number; unseen: readonly number[]; up: number | null; hands: readonly (readonly number[])[] };
  legal: readonly (number | string)[];
  choice: number | string;
  basis: string;
  alternatives?: readonly unknown[];
  ms: number;
  roundNet?: number;
  score?: number;
}
export interface RoundRecord {
  first: number;
  up: number;
  stake: number;
  countTier: number;
  natural: boolean;
  net: number;
  consumed: number;
  seconds: number;
}
export interface GameRecord {
  index: number;
  score: number;
  bankroll: number;
  penalty: number;
  drawdown: number;
  peak: number;
  bankrupt: boolean;
  hands: number;
  elapsed: number;
  latency: { bets: number[]; actions: number[] };
  audit?: AuditRecord[];
}

export function play(index: number, sc: Scenario, policy: Policy, options: { audit?: boolean; onRound?: (round: RoundRecord) => void; onPeek?: (state: MatchState, hole: number, next: number | null) => void } = {}): GameRecord {
  const deck = dealOrder(index, sc.rules.decks);
  let pos = 0;
  const draw = () => {
    if (pos >= deck.length) throw new Error(`Shoe overrun at seed index ${index}`);
    return deck[pos++]!;
  };
  let s = initialMatch(sc.rules, null);
  let elapsed = 0;
  let peak = s.bankroll;
  let drawdown = 0;
  const latency: GameRecord['latency'] = { bets: [], actions: [] };
  const audit = options.audit ? [] as AuditRecord[] : undefined;
  const apply = (e: BjEventInput) => { s = event(s, e); };
  const choose = (kind: 'bet' | 'act', legal: readonly (string | number)[]) => {
    const start = performance.now();
    const value = policy[kind](s, elapsed);
    const ms = performance.now() - start;
    const decision = typeof value === 'object' ? value : { choice: value, basis: 'policy' };
    if (!legal.includes(decision.choice)) throw new Error(`Illegal ${kind} ${decision.choice} at seed index ${index}`);
    latency[kind === 'bet' ? 'bets' : 'actions'].push(ms);
    if (audit) {
      const { bankroll, committed, count, round } = s;
      audit.push({ ...decision, legal, ms, state: { bankroll, committed, undealt: count.undealt, unknown: count.unknownDealt, unseen: count.unseen, up: round!.up, hands: round!.hands.map(h => h.cards) } });
    }
    elapsed += sc.decisionSeconds;
    return decision.choice;
  };
  const reveal = (type: 'CARD' | 'HOLE_CARD' | 'DEALER_CARD' | 'SECOND_CARD' | 'UPCARD' | 'FIRST_CARD', rank: number) => {
    apply({ type, rank });
    elapsed += sc.cardSeconds;
  };
  while (!stopped(s, sc, elapsed)) {
    const priorPos = pos;
    const priorTime = elapsed;
    const priorAudit = audit?.length ?? 0;
    const p1 = draw();
    const up = draw();
    const p2 = draw();
    const hole = draw();
    reveal('UPCARD', up);
    reveal('FIRST_CARD', p1);
    const countTier = trueCountTier(s);
    const stake = choose('bet', affordable(s)) as number;
    apply({ type: 'BET', stake });
    reveal('SECOND_CARD', p2);
    if (dealerNaturalAllowed(s)) options.onPeek?.(s, hole, deck[pos] ?? null);
    if (dealerNaturalAllowed(s) && handTotal([up, hole]).total === 21) {
      apply({ type: 'PEEK', natural: true });
      reveal('HOLE_CARD', hole);
    }
    while (s.phase === 'action' || s.phase === 'card') {
      if (s.phase === 'action') apply({ type: 'ACTION', action: choose('act', researchActions(s)) as Action });
      else reveal('CARD', draw());
    }
    if (s.phase === 'hole') reveal('HOLE_CARD', hole);
    while (s.phase === 'dealer') reveal('DEALER_CARD', draw());
    if (s.phase !== 'settled' || pos + s.count.undealt !== deck.length) throw new Error(`Settlement invariant at seed index ${index}`);
    const net = s.history.at(-1)!.net;
    if (audit) for (let i = priorAudit; i < audit.length; i++) audit[i]!.roundNet = net;
    options.onRound?.({ first: groupOf(p1), up: groupOf(up), stake, countTier, natural: s.history.at(-1)!.hands.some(h => h.outcome === 'natural'), net, consumed: pos - priorPos, seconds: elapsed - priorTime });
    peak = Math.max(peak, s.bankroll);
    drawdown = Math.max(drawdown, peak - s.bankroll);
    if (stopped(s, sc, elapsed)) break;
    apply({ type: 'NEXT_HAND' });
  }
  const penalty = endPenalty(sc.rules, s.count.undealt);
  const end = event(s, { type: 'FINISH' }).end!;
  if (end.penalty !== penalty || end.incompleteHandRefund !== 0) throw new Error('Unexpected settlement');
  if (audit) for (const item of audit) item.score = end.score;
  return { index, score: end.score, bankroll: end.bankroll, penalty, drawdown, peak, bankrupt: end.bankroll < sc.rules.betOptions[0]!, hands: s.history.length, elapsed, latency, audit };
}

export function affordable(s: MatchState): number[] {
  return s.rules.betOptions.filter(bet => bet <= s.bankroll);
}

/** A deterministic single-deck strategy proxy used for training and inexpensive candidate screening. */
export function researchActions(s: MatchState): readonly Action[] {
  const legal = legalActions(s);
  if (s.phase !== 'action') return legal;
  const round = s.round!;
  const queued = round.hands.filter((h, index) => index !== round.active && !h.done && h.cards.length === 1).length;
  if (!queued || s.count.undealt > queued) return legal;
  // The reducer can otherwise offer a draw that strands an unfinished split hand.
  return legal.filter(a => a === 'STAND');
}

export function chart(s: MatchState): Action {
  const r = s.round!;
  const h = r.hands[r.active]!;
  const d = r.up === 0 ? 11 : rankIndexValue(r.up!);
  const t = handTotal(h.cards);
  const legal = researchActions(s);
  if (legal.includes('SPLIT') && isPair(h.cards, s.rules.splitTens === 'same-rank')) {
    const x = rankIndexValue(h.cards[0]!);
    if (x === 1 || x === 8 || x === 9 && d !== 7 && d <= 9 || x === 7 && d <= 7 || x === 6 && d <= 6 || x === 4 && s.rules.doubleAfterSplit && d >= 4 && d <= 6 || (x === 2 || x === 3) && d <= 7) return 'SPLIT';
  }
  const double = t.soft ? t.total === 19 ? d === 6 : t.total === 18 ? d >= 3 && d <= 6 : t.total === 17 ? d >= 2 && d <= 6 : t.total >= 13 && d >= 4 && d <= 6
    : t.total === 11 || t.total === 10 && d <= 9 || t.total === 9 && d <= 6 || t.total === 8 && d >= 5 && d <= 6;
  if (double && legal.includes('DOUBLE')) return 'DOUBLE';
  if (t.soft ? t.total >= 19 || t.total === 18 && d <= 8 : t.total >= 17 || t.total >= 13 && d <= 6 || t.total === 12 && d >= 4 && d <= 6) return 'STAND';
  return legal.includes('HIT') ? 'HIT' : 'STAND';
}

/** Public Hi-Lo, normalized by the unseen pool so hidden cards stay in the denominator. */
export function trueCountTier(s: MatchState): number {
  const c = s.count.unseen;
  const running = c[0]! + c.slice(9).reduce((a, b) => a + b, 0) - c.slice(1, 6).reduce((a, b) => a + b, 0);
  const tc = running * 52 / (s.count.undealt + s.count.unknownDealt);
  return tc <= -3 ? -1 : tc >= 3 ? 1 : 0;
}
