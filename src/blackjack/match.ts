/**
 * BLACKJACK ARENA – the match as an event log and a pure reducer.
 *
 * Everything the player enters is an event; the whole match state (count, hands, ledger, phase, history) is rebuilt
 * from the event list by `replayEvents`. Undo = drop the last event and replay. A correction therefore never leaves
 * stale derived state behind, and a saved match is just its events plus the rule profile.
 *
 * DEAL vs REVEAL: the first card entered for a hand (phase `deal`) deals the four initial cards (two of them face
 * down: the player's second card and the dealer's hole card – the deck counter drops by four), then UPCARD /
 * FIRST_CARD / SECOND_CARD / HOLE_CARD reveal cards that are already dealt (the pool shrinks, the deck counter does
 * not). CARD and DEALER_CARD are new cards off the shoe (both counters drop). HOLE_NOT_REVEALED leaves one dealt
 * card unknown for good.
 *
 * ORDER OF THE FIRST TWO CARDS: the player's first card comes first, then the dealer's (FIRST_CARD → UPCARD → bet),
 * as the table deals. The older order (UPCARD → FIRST_CARD, used by the recorded match and earlier saved matches)
 * still replays: whichever of the two is entered first deals the hand.
 */
import { BJ_RANK_COUNT, bjRankAt, groupOf, isTenValueIndex, rankIndexValue, type BjRankIndex } from './cards';
import { countInvariant, dealHidden, dealVisible, initialCount, revealRank, type CountState } from './count';
import { handTotal, isNatural, isPair } from './hand';
import { ARENA_RULES, endPenalty, normaliseRules, type BlackjackRules } from './rules';
import type { Action } from './engine';

export type BjEvent =
  | { readonly type: 'MATCH_START'; readonly rules: BlackjackRules; readonly at: number | null }
  | { readonly type: 'UPCARD'; readonly rank: BjRankIndex; readonly at: number | null }
  | { readonly type: 'FIRST_CARD'; readonly rank: BjRankIndex; readonly at: number | null }
  | { readonly type: 'BET'; readonly stake: number; readonly at: number | null }
  | { readonly type: 'SECOND_CARD'; readonly rank: BjRankIndex; readonly at: number | null }
  /** The dealer checked for a natural (upcard A or ten under the peek rule). */
  | { readonly type: 'PEEK'; readonly natural: boolean; readonly at: number | null }
  | { readonly type: 'ACTION'; readonly action: Action; readonly at: number | null }
  /** A card off the shoe to the active player hand (hit, double, or a split hand's second card). */
  | { readonly type: 'CARD'; readonly rank: BjRankIndex; readonly at: number | null }
  | { readonly type: 'HOLE_CARD'; readonly rank: BjRankIndex; readonly at: number | null }
  | { readonly type: 'HOLE_NOT_REVEALED'; readonly at: number | null }
  | { readonly type: 'DEALER_CARD'; readonly rank: BjRankIndex; readonly at: number | null }
  | { readonly type: 'NEXT_HAND'; readonly at: number | null }
  | { readonly type: 'LAST_HAND'; readonly on: boolean; readonly at: number | null }
  | { readonly type: 'FINISH'; readonly at: number | null }
  /** Repair: `n` cards left the shoe without being seen (a burn card, a mis-deal). */
  | { readonly type: 'BURN'; readonly n: number; readonly at: number | null }
  /** Repair: the rank of an earlier unknown card (never-revealed hole card, burn) became known. */
  | { readonly type: 'SEEN_ELSEWHERE'; readonly rank: BjRankIndex; readonly at: number | null };

export type BjEventType = BjEvent['type'];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An event without its timestamp (the store stamps it). */
export type BjEventInput = DistributiveOmit<BjEvent, 'at'>;

export type Phase =
  | 'deal' // between hands: the first card entered (yours, normally) deals the hand
  | 'upcard' // your first card is in, waiting for the dealer's visible card
  | 'first' // older order: the dealer's card is in, waiting for your first card
  | 'bet'
  | 'second'
  | 'hole-natural' // dealer natural: which card completed it?
  | 'action'
  | 'card' // waiting for the card a hit / double / split produced
  | 'hole' // dealer's hole card (or "not revealed" when every player hand busted)
  | 'dealer' // further dealer draws
  | 'settled'
  | 'finished';

export type HandOutcome = 'win' | 'lose' | 'push' | 'natural' | 'bust' | 'dealer-natural';

export interface PlayerHand {
  readonly cards: readonly BjRankIndex[];
  readonly stake: number;
  readonly doubled: boolean;
  readonly split: boolean;
  /** Finished (stood, doubled, busted, locked split ace, natural). */
  readonly done: boolean;
  readonly natural: boolean;
  readonly outcome: HandOutcome | null;
  /** Net chips of this hand after settlement. */
  readonly net: number | null;
}

export interface Round {
  readonly index: number;
  readonly up: BjRankIndex | null;
  /** Dealer cards in order: upcard, hole card (if revealed), draws. */
  readonly dealer: readonly BjRankIndex[];
  readonly holeUnknown: boolean;
  readonly hands: readonly PlayerHand[];
  readonly active: number;
  readonly awaiting: 'hit' | 'double' | 'split' | null;
  readonly stake: number | null;
  /** null = no check happened (or not yet); true/false = the dealer checked and had / had not a natural. */
  readonly dealerChecked: boolean | null;
  readonly dealerNatural: boolean;
  readonly net: number | null;
  readonly settled: boolean;
}

export interface RoundSummary {
  readonly index: number;
  readonly up: BjRankIndex;
  readonly dealer: readonly BjRankIndex[];
  readonly holeUnknown: boolean;
  readonly hands: readonly PlayerHand[];
  readonly stake: number;
  readonly net: number;
  readonly bankrollAfter: number;
  readonly undealtAfter: number;
}

export interface MatchEnd {
  readonly undealt: number;
  readonly penalty: number;
  readonly bankroll: number;
  readonly score: number;
  /** A hand was in progress: its stakes were returned (assumption – the game's incomplete-hand rule is unconfirmed). */
  readonly incompleteHandRefund: number;
}

export interface MatchState {
  readonly rules: BlackjackRules;
  readonly phase: Phase;
  readonly count: CountState;
  /** Chips not at stake. */
  readonly bankroll: number;
  /** Chips at stake in the current round. */
  readonly committed: number;
  readonly round: Round | null;
  readonly history: readonly RoundSummary[];
  readonly lastHand: boolean;
  readonly end: MatchEnd | null;
  readonly startedAt: number | null;
  readonly events: number;
}

export class MatchError extends Error {}

const MIN_BET = (r: BlackjackRules) => Math.min(...r.betOptions);

export function initialMatch(rules: BlackjackRules, at: number | null): MatchState {
  return {
    rules,
    phase: 'deal',
    count: initialCount(rules.decks),
    bankroll: rules.startingBankroll,
    committed: 0,
    round: null,
    history: [],
    lastHand: false,
    end: null,
    startedAt: at,
    events: 1,
  };
}

function need(cond: boolean, msg: string): void {
  if (!cond) throw new MatchError(msg);
}

/** The initial deal: four cards leave the shoe face down (two of them are revealed by the next two events). */
function dealFour(s: MatchState): CountState {
  need(s.count.undealt >= 4, 'Shoe exhausted: fewer than four cards remain');
  return dealHidden(s.count, 4);
}

function newRound(s: MatchState, up: BjRankIndex | null): Round {
  return {
    index: s.history.length + 1,
    up,
    dealer: up === null ? [] : [up],
    holeUnknown: false,
    hands: [],
    active: -1,
    awaiting: null,
    stake: null,
    dealerChecked: null,
    dealerNatural: false,
    net: null,
    settled: false,
  };
}

function dealerTotal(round: Round): ReturnType<typeof handTotal> {
  return handTotal(round.dealer);
}

/** Legal actions for the active hand, given the rules and the bankroll. */
export function legalActions(s: MatchState): readonly Action[] {
  if (s.phase !== 'action' || !s.round) return [];
  const r = s.round;
  const h = r.hands[r.active]!;
  const out: Action[] = ['STAND'];
  if (s.count.undealt > 0) out.push('HIT');
  const t = handTotal(h.cards);
  const canPayExtra = s.bankroll >= h.stake;
  if (h.cards.length === 2 && canPayExtra && s.count.undealt > 0) {
    const okDas = !h.split || s.rules.doubleAfterSplit;
    const okTotal = s.rules.doubleOn === 'any2' || (!t.soft && (s.rules.doubleOn === '9-11' ? t.total >= 9 && t.total <= 11 : t.total >= 10 && t.total <= 11));
    if (okDas && okTotal) out.push('DOUBLE');
    // a split needs one card for each new hand
    if (isPair(h.cards, s.rules.splitTens === 'same-rank') && r.hands.length < s.rules.maxHands && s.count.undealt >= 2) out.push('SPLIT');
  }
  return out;
}

/** Index of the next hand that still needs play, or -1. */
function nextOpen(hands: readonly PlayerHand[], from: number): number {
  for (let i = from; i < hands.length; i++) if (!hands[i]!.done) return i;
  return -1;
}

function withHand(round: Round, i: number, patch: Partial<PlayerHand>): Round {
  const hands = round.hands.slice();
  hands[i] = { ...hands[i]!, ...patch };
  return { ...round, hands };
}

/** After a player hand finished: move to the next open hand, or into the dealer phase. */
function advance(s: MatchState, round: Round): MatchState {
  const i = nextOpen(round.hands, 0);
  if (i >= 0) {
    const h = round.hands[i]!;
    if (h.cards.length === 1) return { ...s, round: { ...round, active: i, awaiting: 'split' }, phase: 'card' };
    return { ...s, round: { ...round, active: i, awaiting: null }, phase: 'action' };
  }
  return { ...s, round: { ...round, active: -1, awaiting: null }, phase: 'hole' };
}

/** Every player hand busted (nothing for the dealer to play for). */
export function allBusted(round: Round): boolean {
  return round.hands.every((h) => handTotal(h.cards).bust);
}

/** A hand is standing on a total the dealer has to play against (not bust, not a natural). */
export function dealerMustPlay(round: Round): boolean {
  return round.hands.some((h) => !h.natural && !handTotal(h.cards).bust);
}

/** Continue the dealer's play after a card: draw more, or settle. */
function dealerStep(s: MatchState, round: Round): MatchState {
  const t = dealerTotal(round);
  if (!dealerMustPlay(round) || round.dealerNatural) return settle(s, round);
  if (t.bust) return settle(s, round);
  if (t.total >= 17 && !(s.rules.dealerHitsSoft17 && t.soft && t.total === 17)) return settle(s, round);
  if (s.count.undealt === 0) return settle(s, round); // exhausted shoe: dealer stands (assumption)
  return { ...s, round, phase: 'dealer' };
}

function outcomeOf(h: PlayerHand, round: Round, rules: BlackjackRules): { outcome: HandOutcome; net: number } {
  const stake = h.stake * (h.doubled ? 2 : 1);
  const pt = handTotal(h.cards);
  if (round.dealerNatural) return h.natural ? { outcome: 'push', net: 0 } : { outcome: 'dealer-natural', net: -stake };
  if (pt.bust) return { outcome: 'bust', net: -stake };
  if (h.natural) return { outcome: 'natural', net: Math.round(h.stake * rules.naturalPayout) };
  const dt = dealerTotal(round);
  // a two-card dealer 21 is a natural only when the dealer did NOT check (no-peek rule); after a check that found
  // no natural it is a plain 21 – the same rule HOLE_CARD applies when it sets `dealerNatural`
  const dealerIsNatural = round.dealer.length === 2 && !round.holeUnknown && dt.total === 21 && round.dealerChecked !== true;
  if (dealerIsNatural) return { outcome: 'dealer-natural', net: -stake };
  if (round.holeUnknown) return { outcome: 'bust', net: -stake }; // only reachable when every hand busted
  if (dt.bust) return { outcome: 'win', net: stake };
  if (pt.total > dt.total) return { outcome: 'win', net: stake };
  if (pt.total < dt.total) return { outcome: 'lose', net: -stake };
  return { outcome: 'push', net: 0 };
}

function settle(s: MatchState, round: Round): MatchState {
  let net = 0;
  let returned = 0;
  const hands = round.hands.map((h) => {
    const o = outcomeOf(h, round, s.rules);
    net += o.net;
    returned += h.stake * (h.doubled ? 2 : 1);
    return { ...h, done: true, outcome: o.outcome, net: o.net };
  });
  need(returned === s.committed, `ledger mismatch: ${returned} at stake vs ${s.committed} committed`);
  const bankroll = s.bankroll + returned + net;
  const settled: Round = { ...round, hands, net, settled: true, active: -1, awaiting: null };
  const summary: RoundSummary = {
    index: round.index,
    up: round.up!,
    dealer: round.dealer,
    holeUnknown: round.holeUnknown,
    hands,
    stake: round.stake ?? 0,
    net,
    bankrollAfter: bankroll,
    undealtAfter: s.count.undealt,
  };
  return { ...s, round: settled, bankroll, committed: 0, history: [...s.history, summary], phase: 'settled' };
}

/** Why a new hand cannot start, or null when it can. */
export function cannotContinue(s: MatchState): string | null {
  if (s.lastHand) return 'Last hand played – finish the match';
  if (s.bankroll < MIN_BET(s.rules)) return `Out of chips (${s.bankroll} < minimum bet ${MIN_BET(s.rules)}) – finish the match`;
  if (s.count.undealt < 4) return `Shoe exhausted (${s.count.undealt} cards) – finish the match`;
  return null;
}

/** The state after `e`. Throws MatchError (and leaves `s` untouched) when the event is not legal now. */
export function applyEvent(s: MatchState, e: BjEvent): MatchState {
  const out = applyInner(s, e);
  const bad = countInvariant(out.count);
  if (bad) throw new MatchError(`count invariant broken: ${bad}`);
  return { ...out, events: s.events + 1 };
}

function applyInner(s: MatchState, e: BjEvent): MatchState {
  need(s.phase !== 'finished' || e.type === 'MATCH_START', 'The match is finished');
  switch (e.type) {
    case 'MATCH_START':
      return initialMatch(e.rules, e.at);

    case 'UPCARD': {
      need(s.phase === 'deal' || s.phase === 'upcard', 'Not waiting for the dealer card');
      if (s.phase === 'deal') {
        // older order: the dealer's card deals the hand, the player's first card follows
        const count = revealRank(dealFour(s), e.rank);
        return { ...s, count, round: newRound(s, e.rank), phase: 'first' };
      }
      const count = revealRank(s.count, e.rank);
      return { ...s, count, round: { ...s.round!, up: e.rank, dealer: [e.rank] }, phase: 'bet' };
    }

    case 'FIRST_CARD': {
      need(s.phase === 'deal' || s.phase === 'first', 'Not waiting for your first card');
      const hand: PlayerHand = { cards: [e.rank], stake: 0, doubled: false, split: false, done: false, natural: false, outcome: null, net: null };
      if (s.phase === 'deal') {
        // the player's first card deals the hand; the dealer's card comes next
        const count = revealRank(dealFour(s), e.rank);
        return { ...s, count, round: { ...newRound(s, null), hands: [hand], active: 0 }, phase: 'upcard' };
      }
      const count = revealRank(s.count, e.rank);
      return { ...s, count, round: { ...s.round!, hands: [hand], active: 0 }, phase: 'bet' };
    }

    case 'BET': {
      need(s.phase === 'bet' && s.round !== null, 'Not waiting for a bet');
      need(s.rules.betOptions.includes(e.stake), `${e.stake} is not an offered stake`);
      need(e.stake <= s.bankroll, `Insufficient chips: ${s.bankroll} available, ${e.stake} needed`);
      const round = withHand({ ...s.round!, stake: e.stake }, 0, { stake: e.stake });
      return { ...s, round, bankroll: s.bankroll - e.stake, committed: s.committed + e.stake, phase: 'second' };
    }

    case 'SECOND_CARD': {
      need(s.phase === 'second' && s.round !== null, 'Not waiting for your second card');
      const count = revealRank(s.count, e.rank);
      const h0 = s.round!.hands[0]!;
      const cards = [...h0.cards, e.rank];
      const natural = isNatural(cards, false);
      let round = withHand(s.round!, 0, { cards, natural });
      const up = round.up!;
      const peekable = s.rules.dealerPeek === 'peek' && (up === 0 || isTenValueIndex(up));
      // With the peek rule the dealer checks now. "No natural" is assumed and play goes on; a dealer blackjack is
      // declared with PEEK { natural: true } while `dealerNaturalAllowed` (nothing played yet).
      if (peekable) round = { ...round, dealerChecked: true, dealerNatural: false };
      if (natural) {
        round = withHand(round, 0, { done: true });
        return advance({ ...s, count }, round);
      }
      if (handTotal(cards).total === 21) round = withHand(round, 0, { done: true });
      return round.hands[0]!.done ? advance({ ...s, count }, round) : { ...s, count, round: { ...round, active: 0 }, phase: 'action' };
    }

    case 'PEEK': {
      need(dealerNaturalAllowed(s), 'A dealer blackjack can only be declared before your first play, with the dealer showing an Ace or a ten');
      if (!e.natural) return s; // older recordings answered the check explicitly; "no natural" is now the default
      return { ...s, round: { ...s.round!, dealerChecked: true, dealerNatural: true }, phase: 'hole-natural' };
    }

    case 'ACTION': {
      need(s.phase === 'action' && s.round !== null, 'Not waiting for an action');
      need(legalActions(s).includes(e.action), `${e.action} is not legal now`);
      const round = s.round!;
      const i = round.active;
      const h = round.hands[i]!;
      switch (e.action) {
        case 'STAND':
          return advance(s, withHand(round, i, { done: true }));
        case 'HIT':
          return { ...s, round: { ...round, awaiting: 'hit' }, phase: 'card' };
        case 'DOUBLE':
          return { ...s, bankroll: s.bankroll - h.stake, committed: s.committed + h.stake, round: { ...withHand(round, i, { doubled: true }), awaiting: 'double' }, phase: 'card' };
        case 'SPLIT': {
          const [a, b] = h.cards as [BjRankIndex, BjRankIndex];
          const first: PlayerHand = { ...h, cards: [a], split: true, natural: false };
          const second: PlayerHand = { ...h, cards: [b], split: true, natural: false };
          const hands = [...round.hands.slice(0, i), first, second, ...round.hands.slice(i + 1)];
          return { ...s, bankroll: s.bankroll - h.stake, committed: s.committed + h.stake, round: { ...round, hands, active: i, awaiting: 'split' }, phase: 'card' };
        }
      }
      throw new MatchError('Unknown action');
    }

    case 'CARD': {
      need(s.phase === 'card' && s.round !== null && s.round.awaiting !== null, 'Not waiting for a player card');
      const count = dealVisible(s.count, e.rank);
      const round = s.round!;
      const i = round.active;
      const h = round.hands[i]!;
      const cards = [...h.cards, e.rank];
      const t = handTotal(cards);
      let done = false;
      if (round.awaiting === 'double') done = true;
      else if (round.awaiting === 'split') done = (cards[0] === 0 && s.rules.splitAcesOneCard) || t.total === 21;
      else done = t.bust || t.total === 21;
      const next = withHand({ ...round, awaiting: null }, i, { cards, done });
      if (done) return advance({ ...s, count }, next);
      return { ...s, count, round: next, phase: 'action' };
    }

    case 'HOLE_CARD': {
      need((s.phase === 'hole' || s.phase === 'hole-natural') && s.round !== null, 'Not waiting for the dealer hole card');
      const count = revealRank(s.count, e.rank);
      const round: Round = { ...s.round!, dealer: [...s.round!.dealer, e.rank] };
      if (s.phase === 'hole-natural') {
        need(handTotal(round.dealer).total === 21, `${bjRankAt(round.up!)} + ${bjRankAt(e.rank)} is not a natural`);
        return settle({ ...s, count }, round);
      }
      // with the peek rule the dealer cannot hold a natural here; without it a natural now beats everything
      const dt = handTotal(round.dealer);
      const natural = dt.total === 21 && round.dealerChecked !== true;
      return dealerStep({ ...s, count }, { ...round, dealerNatural: natural });
    }

    case 'HOLE_NOT_REVEALED': {
      need(s.phase === 'hole' && s.round !== null, 'Not waiting for the dealer hole card');
      need(allBusted(s.round!), 'The dealer must reveal: a player hand is still standing');
      return settle(s, { ...s.round!, holeUnknown: true });
    }

    case 'DEALER_CARD': {
      need(s.phase === 'dealer' && s.round !== null, 'The dealer is not drawing now');
      const count = dealVisible(s.count, e.rank);
      return dealerStep({ ...s, count }, { ...s.round!, dealer: [...s.round!.dealer, e.rank] });
    }

    case 'NEXT_HAND': {
      need(s.phase === 'settled', 'The current hand is not settled');
      const why = cannotContinue(s);
      need(why === null, why ?? '');
      return { ...s, round: null, phase: 'deal' };
    }

    case 'LAST_HAND':
      return { ...s, lastHand: e.on };

    case 'FINISH': {
      need(s.phase !== 'finished', 'Already finished');
      const refund = s.committed;
      const bankroll = s.bankroll + refund;
      const penalty = endPenalty(s.rules, s.count.undealt);
      return { ...s, bankroll, committed: 0, phase: 'finished', end: { undealt: s.count.undealt, penalty, bankroll, score: bankroll - penalty, incompleteHandRefund: refund } };
    }

    case 'BURN': {
      need(s.phase === 'deal' || s.phase === 'settled', 'Cards can only be marked as burned between hands');
      need(Number.isInteger(e.n) && e.n > 0, 'Burn count must be a positive integer');
      return { ...s, count: dealHidden(s.count, e.n) };
    }

    case 'SEEN_ELSEWHERE': {
      need(deadUnknown(s) >= 1, 'No unknown dealt card outside the current hand to identify');
      return { ...s, count: revealRank(s.count, e.rank) };
    }
  }
}

/**
 * A dealer blackjack can still be declared: peek rule in force, the dealer shows an Ace or a ten, and only the
 * opening two cards are on the table (no hit, double or split yet; a stand or a player natural is fine).
 */
export function dealerNaturalAllowed(s: MatchState): boolean {
  const r = s.round;
  if (!r || r.dealerChecked !== true || r.settled) return false;
  if (s.phase !== 'action' && s.phase !== 'hole') return false;
  const h = r.hands[0];
  return r.dealer.length === 1 && r.hands.length === 1 && h !== undefined && h.cards.length === 2 && !h.doubled && r.awaiting === null;
}

/** Hidden cards that belong to the hand in progress (second card, hole card) – not available for repairs. */

export function liveHidden(s: MatchState): number {
  const r = s.round;
  if (!r) return 0;
  let n = 0;
  if (s.phase === 'first' || s.phase === 'upcard' || s.phase === 'bet' || s.phase === 'second') n++; // player's second card, dealt face down
  if (r.hands.length === 0) n++; // player's first card dealt, not yet entered (older order)
  if (r.up === null) n++; // dealer's card dealt, not yet entered
  if (!r.settled && r.dealer.length < 2) n++; // hole card not yet revealed
  return n;

}

/** Dealt-unknown cards that are not live (never-revealed hole cards, burns). */
export function deadUnknown(s: MatchState): number {
  return s.count.unknownDealt - liveHidden(s);
}

export function replayEvents(events: readonly BjEvent[]): MatchState {
  const first = events[0];
  if (first === undefined || first.type !== 'MATCH_START') throw new MatchError('A match starts with MATCH_START');
  let s = initialMatch(first.rules, first.at);
  for (let i = 1; i < events.length; i++) s = applyEvent(s, events[i]!);
  return s;
}

// -- serialisation ----------------------------------------------------------------------------------------------

export const MATCH_SCHEMA_VERSION = 1;

export interface MatchDocument {
  readonly schema: number;
  readonly id: string;
  readonly events: readonly BjEvent[];
}

const RANK_EVENTS = new Set<BjEventType>(['UPCARD', 'FIRST_CARD', 'SECOND_CARD', 'CARD', 'HOLE_CARD', 'DEALER_CARD', 'SEEN_ELSEWHERE']);

function validRank(x: unknown): x is BjRankIndex {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < BJ_RANK_COUNT;
}

/** TOTAL: one event or null (an unusable event invalidates the document). */
export function normaliseEvent(x: unknown): BjEvent | null {
  if (typeof x !== 'object' || x === null) return null;
  const o = x as Record<string, unknown>;
  const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : null;
  const type = o.type as BjEventType;
  if (RANK_EVENTS.has(type)) return validRank(o.rank) ? ({ type, rank: o.rank, at } as BjEvent) : null;
  switch (type) {
    case 'MATCH_START':
      return { type, rules: normaliseRules(o.rules), at };
    case 'BET':
      return typeof o.stake === 'number' && Number.isFinite(o.stake) ? { type, stake: o.stake, at } : null;
    case 'PEEK':
      return typeof o.natural === 'boolean' ? { type, natural: o.natural, at } : null;
    case 'ACTION':
      return o.action === 'STAND' || o.action === 'HIT' || o.action === 'DOUBLE' || o.action === 'SPLIT' ? { type, action: o.action, at } : null;
    case 'LAST_HAND':
      return typeof o.on === 'boolean' ? { type, on: o.on, at } : null;
    case 'BURN':
      return typeof o.n === 'number' && Number.isInteger(o.n) ? { type, n: o.n, at } : null;
    case 'HOLE_NOT_REVEALED':
    case 'NEXT_HAND':
    case 'FINISH':
      return { type, at };
    default:
      return null;
  }
}

/** TOTAL: a document whose events all parse and REPLAY, or null. Never throws. */
export function normaliseMatch(x: unknown): MatchDocument | null {
  try {
    if (typeof x !== 'object' || x === null) return null;
    const o = x as Record<string, unknown>;
    if (typeof o.schema !== 'number' || o.schema > MATCH_SCHEMA_VERSION) return null;
    if (!Array.isArray(o.events) || o.events.length === 0) return null;
    const events: BjEvent[] = [];
    for (const e of o.events) {
      const n = normaliseEvent(e);
      if (!n) return null;
      events.push(n);
    }
    replayEvents(events);
    const id = typeof o.id === 'string' && o.id.length > 0 && o.id.length < 80 ? o.id : `bj-${events[0]!.at ?? 0}`;
    return { schema: MATCH_SCHEMA_VERSION, id, events };
  } catch {
    return null;
  }
}

export function startEvent(rules: BlackjackRules = ARENA_RULES, at: number | null = Date.now()): BjEvent {
  return { type: 'MATCH_START', rules, at };
}

/** Human-readable one-liner of an event (undo button, replay list). `label` renders a rank (the UI shows tens as "10"). */
export function describeEvent(e: BjEvent, label: (rank: BjRankIndex) => string = bjRankAt): string {
  switch (e.type) {

    case 'MATCH_START':
      return 'New match';
    case 'UPCARD':
      return `Dealer shows ${label(e.rank)}`;
    case 'FIRST_CARD':
      return `Your first card ${label(e.rank)}`;
    case 'BET':
      return `Bet ${e.stake}`;
    case 'SECOND_CARD':
      return `Your second card ${label(e.rank)}`;
    case 'PEEK':
      return e.natural ? 'Dealer has blackjack' : 'Dealer checked: no blackjack';
    case 'ACTION':
      return e.action;
    case 'CARD':
      return `Card ${label(e.rank)}`;
    case 'HOLE_CARD':
      return `Dealer hole card ${label(e.rank)}`;
    case 'HOLE_NOT_REVEALED':
      return 'Dealer did not reveal';
    case 'DEALER_CARD':
      return `Dealer draws ${label(e.rank)}`;
    case 'NEXT_HAND':
      return 'Next hand';
    case 'LAST_HAND':
      return e.on ? 'Last hand on' : 'Last hand off';
    case 'FINISH':
      return 'Finish match';
    case 'BURN':
      return `${e.n} card${e.n === 1 ? '' : 's'} burned`;
    case 'SEEN_ELSEWHERE':
      return `Seen elsewhere: ${label(e.rank)}`;
  }
}

/** The group value of a rank (re-exported for the recommendation glue). */
export { groupOf, rankIndexValue };
