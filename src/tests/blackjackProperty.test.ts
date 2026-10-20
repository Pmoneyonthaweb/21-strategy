/**
 * BLACKJACK ARENA – property tests: random legal event sequences through the reducer.
 *
 *  - count invariants against an INDEPENDENT tally (cards physically dealt, ranks seen);
 *  - ledger: chips + chips in play = start + Σ settled nets, every stake returned exactly once;
 *  - settlement of every round recomputed by an independent function from the cards alone;
 *  - replaying any prefix of the event list gives exactly the state that was observed at that point (undo = replay);
 *  - the serialised document round-trips.
 */
import { describe, expect, it } from 'vitest';
import { ARENA_RULES, type BlackjackRules } from '../blackjack/rules';
import { allBusted, applyEvent, cannotContinue, deadUnknown, dealerNaturalAllowed, legalActions, normaliseMatch, replayEvents, type BjEvent, type BjEventInput, type MatchState, type Round } from '../blackjack/match';
import { BJ_RANK_COUNT, rankIndexValue } from '../blackjack/cards';
import { sumArray } from '../blackjack/cards';
import { createRng } from '../engine/cards';

function myTotal(cards: readonly number[]): number {
  let hard = 0;
  let ace = false;
  for (const c of cards) {
    hard += rankIndexValue(c);
    if (c === 0) ace = true;
  }
  return ace && hard + 10 <= 21 ? hard + 10 : hard;
}

/** Independent settlement from the cards: the dealer-natural flag is an input fact (the dealer's declared check). */
function independentNet(round: Round, rules: BlackjackRules): number {
  const dealerTotal = round.holeUnknown ? null : myTotal(round.dealer);
  let net = 0;
  for (const h of round.hands) {
    const stake = h.stake * (h.doubled ? 2 : 1);
    const pt = myTotal(h.cards);
    const playerNatural = !h.split && h.cards.length === 2 && pt === 21;
    if (round.dealerNatural) {
      net += playerNatural ? 0 : -stake;
      continue;
    }
    if (pt > 21) {
      net -= stake;
      continue;
    }
    if (playerNatural) {
      net += Math.round(h.stake * rules.naturalPayout);
      continue;
    }
    if (dealerTotal === null) throw new Error('a standing hand needs a dealer total');
    // a two-card dealer 21 counts as a natural only when the dealer did NOT check (no-peek rule)
    const dealerNatural = round.dealer.length === 2 && dealerTotal === 21 && round.dealerChecked !== true;
    if (dealerNatural || (dealerTotal <= 21 && dealerTotal > pt)) net -= stake;
    else if (dealerTotal > 21 || pt > dealerTotal) net += stake;
  }
  return net;
}

interface Tally {
  dealt: number;
  seen: number;
}

function pick(rng: () => number, xs: number[]): number {
  return xs[Math.floor(rng() * xs.length)]!;
}

function unseenRanks(s: MatchState): number[] {
  const out: number[] = [];
  for (let r = 0; r < BJ_RANK_COUNT; r++) if ((s.count.unseen[r] ?? 0) > 0) out.push(r);
  return out;
}

/** A rank that completes 21 with the dealer's upcard, if one is unseen. */
function naturalRank(s: MatchState): number | null {
  const up = s.round?.up;
  if (up === null || up === undefined) return null;
  const want = up === 0 ? [9, 10, 11, 12] : rankIndexValue(up) === 10 ? [0] : [];
  const avail = want.filter((r) => (s.count.unseen[r] ?? 0) > 0);
  return avail.length > 0 ? avail[0]! : null;
}

/** One random legal event for the state, or null when the match is over. Updates the independent tally. */
function randomEvent(s: MatchState, rng: () => number, tally: Tally): BjEventInput | null {
  const rank = () => pick(rng, unseenRanks(s));
  switch (s.phase) {
    case 'deal':
      tally.dealt += 4;
      tally.seen += 1;
      return rng() < 0.5 ? { type: 'FIRST_CARD', rank: rank() } : { type: 'UPCARD', rank: rank() };
    case 'upcard':
      tally.seen += 1;
      return { type: 'UPCARD', rank: rank() };
    case 'first':
      tally.seen += 1;
      return { type: 'FIRST_CARD', rank: rank() };
    case 'bet': {
      const legal = s.rules.betOptions.filter((b) => b <= s.bankroll);
      return { type: 'BET', stake: pick(rng, legal) };
    }
    case 'second':
      tally.seen += 1;
      return { type: 'SECOND_CARD', rank: rank() };
    case 'action': {
      if (dealerNaturalAllowed(s) && naturalRank(s) !== null && rng() < 0.15) return { type: 'PEEK', natural: true };
      return { type: 'ACTION', action: pick(rng, [...legalActions(s)] as never[]) as never };
    }
    case 'card':
      tally.dealt += 1;
      tally.seen += 1;
      return { type: 'CARD', rank: rank() };
    case 'hole': {
      if (allBusted(s.round!) && rng() < 0.5) return { type: 'HOLE_NOT_REVEALED' };
      if (dealerNaturalAllowed(s) && naturalRank(s) !== null && rng() < 0.15) return { type: 'PEEK', natural: true };
      tally.seen += 1;
      return { type: 'HOLE_CARD', rank: rank() };
    }
    case 'hole-natural':
      tally.seen += 1;
      return { type: 'HOLE_CARD', rank: naturalRank(s)! };
    case 'dealer':
      tally.dealt += 1;
      tally.seen += 1;
      return { type: 'DEALER_CARD', rank: rank() };
    case 'settled': {
      if (cannotContinue(s) !== null || rng() < 0.03) return { type: 'FINISH' };
      const u = rng();
      if (u < 0.08 && s.count.undealt >= 5) {
        const n = 1 + Math.floor(rng() * 2);
        tally.dealt += n;
        return { type: 'BURN', n };
      }
      if (u < 0.2 && deadUnknown(s) >= 1) {
        tally.seen += 1;
        return { type: 'SEEN_ELSEWHERE', rank: rank() };
      }
      if (u < 0.25) return { type: 'LAST_HAND', on: !s.lastHand };
      return { type: 'NEXT_HAND' };
    }
    case 'finished':
      return null;
    default:
      throw new Error(`unexpected phase ${s.phase}`);
  }
}

function runMatch(seed: number, rules: BlackjackRules): { events: BjEvent[]; states: MatchState[] } {
  const rng = createRng(seed);
  const events: BjEvent[] = [{ type: 'MATCH_START', rules, at: null }];
  let s = replayEvents(events);
  const states: MatchState[] = [s];
  const tally: Tally = { dealt: 0, seen: 0 };
  const deckSize = 52 * rules.decks;
  let settledSeen = 0;
  for (let step = 0; step < 400; step++) {
    const e = randomEvent(s, rng, tally);
    if (e === null) break;
    const ev = { ...e, at: null } as BjEvent;
    const next = applyEvent(s, ev);
    events.push(ev);
    s = next;
    states.push(s);
    // independent count tally
    expect(s.count.undealt).toBe(deckSize - tally.dealt);
    expect(sumArray(s.count.unseen)).toBe(deckSize - tally.seen);
    expect(s.count.unknownDealt).toBe(tally.dealt - tally.seen);
    expect(s.count.seen.length).toBe(tally.seen);
    // ledger
    const nets = s.history.reduce((a, h) => a + h.net, 0);
    if (s.phase !== 'finished') expect(s.bankroll + s.committed).toBe(rules.startingBankroll + nets);
    else expect(s.end!.bankroll).toBe(rules.startingBankroll + nets);
    // every new settlement recomputed independently
    if (s.history.length > settledSeen) {
      settledSeen = s.history.length;
      const round = s.round!;
      expect(round.settled).toBe(true);
      const indep = independentNet(round, rules);
      if (round.net !== indep) throw new Error(`settlement mismatch: reducer ${round.net}, independent ${indep}, rules ${JSON.stringify({ peek: rules.dealerPeek, nat: rules.naturalPayout })}, round ${JSON.stringify(round)}`);
      expect(s.history[s.history.length - 1]!.net).toBe(round.net);
      expect(s.committed).toBe(0);
    }
  }
  return { events, states };
}

describe('random legal matches through the reducer', () => {
  const RULE_SETS: BlackjackRules[] = [ARENA_RULES, { ...ARENA_RULES, dealerPeek: 'none' }, { ...ARENA_RULES, dealerHitsSoft17: true, naturalPayout: 1, doubleAfterSplit: false, maxHands: 3 }, { ...ARENA_RULES, startingBankroll: 700, doubleOn: '9-11' }];

  it('count tally, ledger and settlement hold on 240 random matches across four rule sets', () => {
    let hands = 0;
    let finished = 0;
    for (let i = 0; i < 240; i++) {
      const rules = RULE_SETS[i % RULE_SETS.length]!;
      const { states } = runMatch(1000 + i, rules);
      const last = states[states.length - 1]!;
      hands += last.history.length;
      if (last.phase === 'finished') finished++;
    }
    expect(hands).toBeGreaterThan(800);
    expect(finished).toBeGreaterThan(100);
  });

  it('replaying any prefix reproduces the observed state exactly (undo = replay), and documents round-trip', () => {
    const rng = createRng(7);
    for (let i = 0; i < 40; i++) {
      const rules = RULE_SETS[i % RULE_SETS.length]!;
      const { events, states } = runMatch(5000 + i, rules);
      for (let k = 0; k < 6; k++) {
        const n = 1 + Math.floor(rng() * events.length);
        expect(replayEvents(events.slice(0, n))).toEqual(states[n - 1]);
      }
      const doc = { schema: 1, id: `p-${i}`, events };
      const back = normaliseMatch(JSON.parse(JSON.stringify(doc)));
      expect(back).toEqual(doc);
    }
  });

  it('impossible inputs are refused and leave the state untouched', () => {
    let refused = 0;
    let tried = 0;
    for (let seed = 99; seed < 140 && tried < 60; seed++) {
      const { states } = runMatch(seed, ARENA_RULES);
      for (const s of states) {
        if (s.phase === 'finished') break;
        // a rank with no unseen copy, offered wherever a card is expected: never applied, never mutating
        const gone = s.count.unseen.findIndex((c) => c === 0);
        if (gone < 0) continue;
        const before = JSON.stringify(s);
        for (const type of ['CARD', 'DEALER_CARD', 'HOLE_CARD', 'SECOND_CARD', 'FIRST_CARD', 'UPCARD', 'SEEN_ELSEWHERE'] as const) {
          tried++;
          try {
            applyEvent(s, { type, rank: gone, at: null });
          } catch {
            refused++;
          }
        }
        expect(JSON.stringify(s)).toBe(before);
      }
    }
    expect(tried).toBeGreaterThan(20);
    expect(refused).toBe(tried);
  });
});
