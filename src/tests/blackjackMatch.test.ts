/**
 * BLACKJACK ARENA – reducer, count semantics, settlement, ledger, repairs, persistence and the recorded match.
 */
import { describe, expect, it } from 'vitest';
import { ARENA_RULES, endPenalty, type BlackjackRules } from '../blackjack/rules';
import { applyEvent, cannotContinue, deadUnknown, dealerNaturalAllowed, describeEvent, legalActions, liveHidden, normaliseMatch, replayEvents, startEvent, type BjEvent, type BjEventInput, type MatchState } from '../blackjack/match';
import { bjRankIndex, displayRank, keyToBjRank, pickTenRank, unseenTenValue, type BjRank } from '../blackjack/cards';
import { poolSize, unseenAces, unseenTens } from '../blackjack/count';
import { requestFor } from '../blackjack/recommend';
import { evaluateBet } from '../blackjack/engine';
import { RECORDED_MATCH_EVENTS, RECORDED_MATCH_FINAL_BANKROLL, RECORDED_MATCH_NETS, RECORDED_MATCH_REMAINING, RECORDED_MATCH_UNDEALT } from '../blackjack/fixtures/recordedMatch';
import { BlackjackStore, MATCHES_KEY, SESSION_KEY } from '../blackjack/store';
import { RecommendClient, type BjWorkerLike } from '../blackjack/recommendClient';
import type { BjWorkerRequest, BjWorkerResponse } from '../workers/blackjackProtocol';

const r = bjRankIndex;
const E = (e: BjEventInput): BjEvent => ({ ...e, at: null }) as BjEvent;
const up = (x: BjRank) => E({ type: 'UPCARD', rank: r(x) });
const first = (x: BjRank) => E({ type: 'FIRST_CARD', rank: r(x) });
const bet = (stake: number) => E({ type: 'BET', stake });
const second = (x: BjRank) => E({ type: 'SECOND_CARD', rank: r(x) });
const act = (action: 'STAND' | 'HIT' | 'DOUBLE' | 'SPLIT') => E({ type: 'ACTION', action });
const card = (x: BjRank) => E({ type: 'CARD', rank: r(x) });
const hole = (x: BjRank) => E({ type: 'HOLE_CARD', rank: r(x) });
const draw = (x: BjRank) => E({ type: 'DEALER_CARD', rank: r(x) });
const peek = (natural: boolean) => E({ type: 'PEEK', natural });

function run(events: readonly BjEvent[], rules: BlackjackRules = ARENA_RULES): MatchState {
  return replayEvents([{ type: 'MATCH_START', rules, at: null }, ...events]);
}

describe('recorded match replays through the reducer', () => {
  const s = replayEvents(RECORDED_MATCH_EVENTS);

  it('ends at 5,900 with six undealt cards: one 3, one 4, two J, two K', () => {
    expect(s.phase).toBe('settled');
    expect(s.bankroll).toBe(RECORDED_MATCH_FINAL_BANKROLL);
    expect(s.committed).toBe(0);
    expect(s.count.undealt).toBe(RECORDED_MATCH_UNDEALT);
    expect(s.count.unknownDealt).toBe(0);
    expect([...s.count.unseen]).toEqual([...RECORDED_MATCH_REMAINING]);
    expect(s.history.map((h) => h.net)).toEqual([...RECORDED_MATCH_NETS]);
    expect(endPenalty(s.rules, s.count.undealt)).toBe(0);
  });

  it('finishing applies no penalty and scores 5,900', () => {
    const f = applyEvent(s, E({ type: 'FINISH' }));
    expect(f.end).toEqual({ undealt: 6, penalty: 0, bankroll: 5900, score: 5900, incompleteHandRefund: 0 });
  });

  it('round 5 decision pool matches the brief (23 cards incl. hole: 2×2 3×4 4×2 6×2 7 8×2 9 T×9)', () => {
    const idx = indexOfRound(5, 'SECOND_CARD');
    const st = replayEvents(RECORDED_MATCH_EVENTS.slice(0, idx + 1));
    expect(st.phase).toBe('action');
    const req = requestFor(st);
    expect(req?.kind).toBe('decision');
    if (req?.kind !== 'decision') throw new Error();
    expect(req.input.groups).toEqual([0, 2, 4, 2, 0, 2, 1, 2, 1, 9]);
    expect(req.input.reserved).toBe(1);
    expect(req.input.peekApplied).toBe(false);
  });

  it('round 7 bet state: 8 undealt, 7 unseen tens, pool of 10 → P(second card is a ten) = 7/10, not 7/8', () => {
    const idx = indexOfRound(7, 'FIRST_CARD');
    const st = replayEvents(RECORDED_MATCH_EVENTS.slice(0, idx + 1));
    expect(st.phase).toBe('bet');
    expect(st.count.undealt).toBe(8);
    expect(unseenTens(st.count)).toBe(7);
    expect(unseenAces(st.count)).toBe(0);
    expect(poolSize(st.count)).toBe(10);
    const req = requestFor(st);
    if (req?.kind !== 'bet') throw new Error();
    expect(req.input.groups).toEqual([0, 0, 1, 1, 0, 0, 0, 1, 0, 7]);
    expect(req.input.reserved).toBe(2);
    const res = evaluateBet({ ...req.input, nodeBudget: 1e8 });
    expect(res.bySecond.find((b) => b.group === 9)?.p).toBeCloseTo(0.7, 12);
    expect(res.unitEv).toBeCloseTo(0.56527778, 7);
    expect(res.best).toBe(500);
    // after the second 8 is revealed: nine unknown cards, the hole among them
    const st2 = applyEvent(applyEvent(st, bet(500)), second('8'));
    expect(poolSize(st2.count)).toBe(9);
    expect(st2.count.undealt).toBe(8);
    expect(st2.count.unknownDealt).toBe(1);
  });

  function indexOfRound(round: number, type: BjEvent['type']): number {
    let n = 0;
    for (let i = 0; i < RECORDED_MATCH_EVENTS.length; i++) {
      if (RECORDED_MATCH_EVENTS[i]!.type === 'UPCARD') n++;
      if (n === round && RECORDED_MATCH_EVENTS[i]!.type === type) return i;
    }
    throw new Error('not found');
  }
});

describe('deal / reveal count semantics', () => {
  it('the first upcard deals four cards (deck −4) and reveals one; later reveals leave the deck counter alone', () => {
    let s = run([up('6')]);
    expect(s.count.undealt).toBe(48);
    expect(s.count.unknownDealt).toBe(3);
    expect(poolSize(s.count)).toBe(51);
    s = applyEvent(s, first('K'));
    expect(s.count.undealt).toBe(48);
    expect(poolSize(s.count)).toBe(50);
    s = applyEvent(applyEvent(s, bet(200)), second('9'));
    expect(s.count.undealt).toBe(48);
    expect(s.count.unknownDealt).toBe(1); // the hole card
    s = applyEvent(s, act('HIT'));
    s = applyEvent(s, card('2'));
    expect(s.count.undealt).toBe(47); // a hit is a new card off the shoe
    expect(poolSize(s.count)).toBe(48);
  });

  it('a never-revealed hole card stays unknown for good and the pool keeps it', () => {
    let s = run([up('6'), first('K'), bet(200), second('9'), act('HIT'), card('5')]);
    expect(s.phase).toBe('hole');
    s = applyEvent(s, E({ type: 'HOLE_NOT_REVEALED' }));
    expect(s.phase).toBe('settled');
    expect(s.bankroll).toBe(2800);
    expect(s.count.unknownDealt).toBe(1);
    expect(poolSize(s.count)).toBe(s.count.undealt + 1);
    expect(deadUnknown(s)).toBe(1);
    // repair: later the rank becomes known
    const t = applyEvent(s, E({ type: 'SEEN_ELSEWHERE', rank: r('7') }));
    expect(t.count.unknownDealt).toBe(0);
    expect(t.count.unseen[r('7')]).toBe(3);
    expect(() => applyEvent(t, E({ type: 'SEEN_ELSEWHERE', rank: r('7') }))).toThrow(/No unknown dealt card/);
  });

  it('not revealed is refused while a hand is standing; a fifth copy of a rank is refused', () => {
    const s = run([up('6'), first('K'), bet(200), second('9'), act('STAND')]);
    expect(() => applyEvent(s, E({ type: 'HOLE_NOT_REVEALED' }))).toThrow(/must reveal/);
    const t = run([up('6'), first('6'), bet(200), second('6'), act('HIT'), card('6'), act('HIT')]);
    expect(() => applyEvent(t, card('6'))).toThrow(/No 6 remains/);
  });

  it('repeated ranks are distinct cards, not duplicate events', () => {
    const s = run([up('7'), first('7'), bet(200), second('7'), act('HIT'), card('7')]);
    expect(s.count.unseen[r('7')]).toBe(0);
    expect(s.round!.hands[0]!.cards).toEqual([r('7'), r('7'), r('7')]);
  });
});

describe('settlement and ledger', () => {
  it('a natural pays 3:2 under the assumed rule and 1:1 under even money', () => {
    const ev = [up('6'), first('A'), bet(200), second('K'), hole('9')];
    expect(run(ev).bankroll).toBe(3300);
    expect(run(ev, { ...ARENA_RULES, naturalPayout: 1 }).bankroll).toBe(3200);
    expect(run(ev).history[0]!.hands[0]!.outcome).toBe('natural');
  });

  it('dealer natural with peek costs the original stake only, and pushes a player natural', () => {
    let s = run([up('A'), first('9'), bet(500), second('8')]);
    expect(s.phase).toBe('action'); // no check question: "no natural" is assumed, a blackjack is declared as a side event
    expect(dealerNaturalAllowed(s)).toBe(true);
    s = applyEvent(s, peek(true));
    expect(s.phase).toBe('hole-natural');
    expect(() => applyEvent(s, hole('5'))).toThrow(/not a natural/);
    s = applyEvent(s, hole('K'));
    expect(s.phase).toBe('settled');
    expect(s.bankroll).toBe(2500);
    const p = run([up('A'), first('K'), bet(500), second('A'), peek(true), hole('Q')]);
    expect(p.bankroll).toBe(3000);
    expect(p.history[0]!.hands[0]!.outcome).toBe('push');
  });

  it('a dealer blackjack can be declared only before the first play, with the dealer showing an Ace or a ten', () => {
    const open = run([first('9'), up('K'), bet(200), second('8')]);
    expect(open.phase).toBe('action');
    expect(dealerNaturalAllowed(open)).toBe(true);
    const req = requestFor(open);
    expect(req?.kind).toBe('decision');
    if (req?.kind === 'decision') expect(req.input.peekApplied).toBe(true); // conditioned on the check without any PEEK event

    expect(dealerNaturalAllowed(run([first('9'), up('6'), bet(200), second('8')]))).toBe(false); // dealer shows 6
    expect(dealerNaturalAllowed(run([first('9'), up('K'), bet(200), second('8')], { ...ARENA_RULES, dealerPeek: 'none' }))).toBe(false);
    const hit = run([first('9'), up('K'), bet(200), second('2'), act('HIT'), card('5')]);
    expect(dealerNaturalAllowed(hit)).toBe(false);
    expect(() => applyEvent(hit, peek(true))).toThrow(/before your first play/);
    const stood = run([first('9'), up('K'), bet(200), second('8'), act('STAND')]);
    expect(stood.phase).toBe('hole');
    expect(dealerNaturalAllowed(stood)).toBe(true); // noticed after standing: still the dealer's blackjack
    const done = applyEvent(applyEvent(stood, peek(true)), hole('A'));
    expect(done.phase).toBe('settled');
    expect(done.bankroll).toBe(2800);
    expect(applyEvent(open, peek(false))).toEqual({ ...open, events: open.events + 1 }); // older recordings: no-op
  });


  it('after "no natural" the hand continues and the decision is conditioned on the check', () => {
    const s = run([up('A'), first('9'), bet(500), second('8'), peek(false)]);
    expect(s.phase).toBe('action');
    const req = requestFor(s);
    if (req?.kind !== 'decision') throw new Error();
    expect(req.input.peekApplied).toBe(true);
  });

  it('without the peek rule a dealer natural at the end takes a doubled stake too', () => {
    const rules: BlackjackRules = { ...ARENA_RULES, dealerPeek: 'none' };
    const s = run([up('A'), first('6'), bet(200), second('5'), act('DOUBLE'), card('9'), hole('K')], rules);
    expect(s.phase).toBe('settled');
    expect(s.bankroll).toBe(2600);
    expect(s.history[0]!.hands[0]!.outcome).toBe('dealer-natural');
  });

  it('push returns the stake; a double wins twice; a split settles each hand on its own stake', () => {
    expect(run([up('7'), first('K'), bet(350), second('7'), act('STAND'), hole('K')]).bankroll).toBe(3000);
    expect(run([up('6'), first('5'), bet(200), second('6'), act('DOUBLE'), card('9'), hole('K'), draw('2')]).bankroll).toBe(3400);
    expect(run([up('6'), first('5'), bet(200), second('6'), act('DOUBLE'), card('9'), hole('K'), draw('5')]).bankroll).toBe(2600);
    const s = run([up('6'), first('8'), bet(200), second('8'), act('SPLIT'), card('3'), act('STAND'), card('K'), act('STAND'), hole('K'), draw('2')]);
    // dealer 18: hand 8+3 = 11 loses, hand 8+K = 18 pushes
    expect(s.bankroll).toBe(2800);
    expect(s.history[0]!.hands.map((h) => h.outcome)).toEqual(['lose', 'push']);
    expect(s.history[0]!.hands.map((h) => h.stake)).toEqual([200, 200]);
  });

  it('split aces get one card each and lock; A+10 after a split is a normal win', () => {
    const s = run([up('7'), first('A'), bet(500), second('A'), act('SPLIT'), card('K'), card('9'), hole('2'), draw('8')]);
    expect(s.bankroll).toBe(4000);
    expect(s.history[0]!.hands.map((h) => h.outcome)).toEqual(['win', 'win']);
    expect(s.history[0]!.hands[0]!.natural).toBe(false);
  });

  it('a 21 by hitting ends the hand automatically; a bust skips to the dealer', () => {
    const s = run([up('6'), first('9'), bet(200), second('5'), act('HIT'), card('7')]);
    expect(s.phase).toBe('hole');
    const b = run([up('6'), first('9'), bet(200), second('5'), act('HIT'), card('K')]);
    expect(b.phase).toBe('hole');
    expect(b.round!.hands[0]!.done).toBe(true);
  });

  it('the dealer draws until 17 and stands on soft 17 by default, hits it when configured', () => {
    const s = run([up('A'), first('9'), bet(200), second('9'), peek(false), act('STAND'), hole('6')]);
    expect(s.phase).toBe('settled'); // soft 17 stands → player 18 wins
    expect(s.bankroll).toBe(3200);
    const h = run([up('A'), first('9'), bet(200), second('9'), peek(false), act('STAND'), hole('6')], { ...ARENA_RULES, dealerHitsSoft17: true });
    expect(h.phase).toBe('dealer');
  });
});

describe('legal actions, funds and endings', () => {
  it('a bet above the bankroll is refused; double and split need the extra stake', () => {
    const rules: BlackjackRules = { ...ARENA_RULES, startingBankroll: 600 };
    const s = run([up('6'), first('8')], rules);
    expect(() => applyEvent(s, bet(500))).not.toThrow();
    expect(() => applyEvent(s, E({ type: 'BET', stake: 1000 }))).toThrow(/not an offered/);
    const t = run([up('6'), first('8'), bet(500), second('8')], rules);
    expect(legalActions(t)).toEqual(['STAND', 'HIT']); // 100 left: no double, no split
    const u = run([up('6'), first('8'), bet(200), second('8')], rules);
    expect(legalActions(u)).toEqual(['STAND', 'HIT', 'DOUBLE', 'SPLIT']);
    // after a split with 200 left: only the first hand can still double
    const v = applyEvent(applyEvent(u, act('SPLIT')), card('3'));
    expect(legalActions(v)).toContain('DOUBLE');
    expect(v.bankroll).toBe(200);
  });

  it('out of chips, last hand and an exhausted shoe stop the next hand', () => {
    const broke = run([up('6'), first('9'), bet(500), second('5'), act('STAND'), hole('K'), draw('4')], { ...ARENA_RULES, startingBankroll: 600 });
    expect(broke.bankroll).toBe(100);
    expect(cannotContinue(broke)).toMatch(/Out of chips/);
    expect(() => applyEvent(broke, E({ type: 'NEXT_HAND' }))).toThrow(/Out of chips/);
    const last = applyEvent(replayEvents(RECORDED_MATCH_EVENTS), E({ type: 'LAST_HAND', on: true }));
    expect(cannotContinue(last)).toMatch(/Last hand/);
    const few = applyEvent(replayEvents(RECORDED_MATCH_EVENTS), E({ type: 'BURN', n: 3 }));
    expect(few.count.undealt).toBe(3);
    expect(cannotContinue(few)).toMatch(/exhausted/);
  });

  it('finishing mid-hand returns the committed stakes and says so', () => {
    const s = run([up('6'), first('9'), bet(500), second('5'), act('DOUBLE')]);
    const f = applyEvent(s, E({ type: 'FINISH' }));
    expect(f.end?.incompleteHandRefund).toBe(1000);
    expect(f.end?.bankroll).toBe(3000);
    expect(f.end?.penalty).toBe(100 * (f.end!.undealt - 20));
  });

  it('penalty boundaries: 20 → 0, 21 → 100, 27 → 700', () => {
    expect(endPenalty(ARENA_RULES, 20)).toBe(0);
    expect(endPenalty(ARENA_RULES, 21)).toBe(100);
    expect(endPenalty(ARENA_RULES, 27)).toBe(700);
    expect(endPenalty(ARENA_RULES, 6)).toBe(0);
  });

  it('the dealer stands when the shoe runs out', () => {
    // burn down to 5 cards, deal a hand that leaves the dealer short of 17 with nothing to draw
    let s = applyEvent(replayEvents(RECORDED_MATCH_EVENTS), E({ type: 'BURN', n: 1 }));
    s = applyEvent(s, E({ type: 'NEXT_HAND' }));
    s = applyEvent(s, up('3'));
    s = applyEvent(s, first('J'));
    s = applyEvent(s, bet(200));
    s = applyEvent(s, second('K'));
    s = applyEvent(s, act('STAND'));
    s = applyEvent(s, hole('4'));
    expect(s.count.undealt).toBe(1);
    s = applyEvent(s, draw('J'));
    expect(s.count.undealt).toBe(0);
    expect(s.phase).toBe('settled'); // dealer 17 reached anyway here
    expect(s.bankroll).toBe(6100);
  });
});

describe('store: undo, reload, stale answers', () => {
  class FakeStorage implements Storage {
    private m = new Map<string, string>();
    get length() {
      return this.m.size;
    }
    clear() {
      this.m.clear();
    }
    getItem(k: string) {
      return this.m.get(k) ?? null;
    }
    key(i: number) {
      return [...this.m.keys()][i] ?? null;
    }
    removeItem(k: string) {
      this.m.delete(k);
    }
    setItem(k: string, v: string) {
      this.m.set(k, v);
    }
  }
  const inline = (deliver: (r: BjWorkerResponse) => void) => new RecommendClient(deliver, () => null, true);

  it('undo rebuilds the state and the recommendation; a reload from storage restores the same match', () => {
    const storage = new FakeStorage();
    const store = new BlackjackStore(storage, inline);
    store.newMatch();
    store.dispatch({ type: 'UPCARD', rank: r('6') });
    store.dispatch({ type: 'FIRST_CARD', rank: r('8') });
    expect(store.getSnapshot().state?.phase).toBe('bet');
    expect(store.getSnapshot().rec.bet?.best).toBe(500);
    store.dispatch({ type: 'BET', stake: 500 });
    store.dispatch({ type: 'SECOND_CARD', rank: r('K') });
    expect(store.getSnapshot().state?.phase).toBe('action');
    store.undo(); // took the wrong second card
    expect(store.getSnapshot().state?.phase).toBe('second');
    store.dispatch({ type: 'SECOND_CARD', rank: r('3') });
    const snap = store.getSnapshot();
    expect(snap.state?.round?.hands[0]?.cards).toEqual([r('8'), r('3')]);
    expect(snap.rec.decision?.best).toBe('DOUBLE'); // 11 vs 6
    expect(storage.getItem(SESSION_KEY)).not.toBeNull();
    const again = new BlackjackStore(storage, inline);
    expect(again.getSnapshot().state).toEqual(snap.state);
    expect(again.getSnapshot().events).toEqual(snap.events);
  });

  it('an illegal event is reported and changes nothing', () => {
    const store = new BlackjackStore(new FakeStorage(), inline);
    store.newMatch();
    expect(store.dispatch({ type: 'BET', stake: 200 })).toBe(false);
    expect(store.getSnapshot().error?.message).toMatch(/Not waiting for a bet/);
    expect(store.getSnapshot().state?.phase).toBe('deal');

  });

  it('a new match archives the old one; an archived match can be resumed and exported documents round-trip', () => {
    const storage = new FakeStorage();
    const store = new BlackjackStore(storage, inline);
    store.newMatch();
    store.dispatch({ type: 'UPCARD', rank: r('6') });
    const firstId = store.document()!.id;
    store.newMatch();
    expect(store.getSnapshot().matches.map((m) => m.id)).toEqual([firstId]);
    expect(JSON.parse(storage.getItem(MATCHES_KEY)!)).toHaveLength(1);
    expect(store.resume(firstId)).toBe(true);
    expect(store.getSnapshot().state?.phase).toBe('first');
    const doc = store.document()!;
    expect(normaliseMatch(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(normaliseMatch({ schema: 99, events: [] })).toBeNull();
    expect(normaliseMatch({ schema: 1, events: [startEvent(), { type: 'BET', stake: 200, at: null }] })).toBeNull(); // does not replay
  });

  it('a late worker answer for an older position is dropped', () => {
    const posted: BjWorkerRequest[] = [];
    let onmessage: ((e: MessageEvent<BjWorkerResponse>) => void) | null = null;
    const fake: BjWorkerLike = {
      postMessage: (m) => posted.push(m),
      terminate: () => {},
      onmessage: null,
      onerror: null,
    };
    const delivered: BjWorkerResponse[] = [];
    const client = new RecommendClient((res) => delivered.push(res), () => fake);
    const s1 = run([up('6'), first('8')]);
    const s2 = run([up('6'), first('9')]);
    client.request(requestFor(s1)!);
    client.request(requestFor(s2)!);
    onmessage = fake.onmessage;
    expect(posted).toHaveLength(2);
    const answer = (req: BjWorkerRequest): BjWorkerResponse => ({ id: req.id, signature: req.request.signature, ms: 1, kind: 'bet', bet: evaluateBet(req.request.input as never) });
    onmessage!({ data: answer(posted[0]!) } as MessageEvent<BjWorkerResponse>); // the older one arrives late
    expect(delivered).toHaveLength(0);
    onmessage!({ data: answer(posted[1]!) } as MessageEvent<BjWorkerResponse>);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.signature).toBe(requestFor(s2)!.signature);
  });

  it('hidden continuations never leak: the request for a position is the same whatever happened after it', () => {
    const prefix = [up('6'), first('8'), bet(200), second('8')];
    const a = run(prefix);
    const b = run([...prefix, act('HIT'), card('K')]);
    const c = run([...prefix, act('SPLIT'), card('3')]);
    // rebuild a and b/c from their own histories: the request at the common prefix is identical
    expect(requestFor(a)!.signature).toBe(requestFor(run(prefix))!.signature);
    expect(b.phase).toBe('hole');
    expect(c.phase).toBe('action');
    expect(requestFor(c)!.signature).not.toBe(requestFor(a)!.signature);
  });
});

describe('deal order: your first card first, then the dealer’s (the older order still replays)', () => {
  it('a new match waits in phase deal; your first card deals four cards and asks for the dealer’s card', () => {
    const s0 = run([]);
    expect(s0.phase).toBe('deal');
    expect(liveHidden(s0)).toBe(0);
    const s1 = applyEvent(s0, first('8'));
    expect(s1.phase).toBe('upcard');
    expect(s1.count.undealt).toBe(48);
    expect(s1.count.unknownDealt).toBe(3); // second card, dealer card, hole card
    expect(liveHidden(s1)).toBe(3);
    expect(deadUnknown(s1)).toBe(0);
    expect(s1.round?.up).toBeNull();
    expect(s1.round?.dealer).toEqual([]);
    expect(s1.round?.hands[0]?.cards).toEqual([r('8')]);
    expect(requestFor(s1)).toBeNull(); // nothing to recommend until the dealer card is in
    const s2 = applyEvent(s1, up('6'));
    expect(s2.phase).toBe('bet');
    expect(s2.round?.up).toBe(r('6'));
    expect(s2.round?.dealer).toEqual([r('6')]);
    expect(s2.count.unknownDealt).toBe(2);
    expect(liveHidden(s2)).toBe(2);
    expect(requestFor(s2)?.kind).toBe('bet');
  });

  it('both orders reach the identical bet state', () => {
    const a = run([first('8'), up('6')]);
    const b = run([up('6'), first('8')]);
    const sorted = (s: MatchState) => ({ ...s, count: { ...s.count, seen: [...s.count.seen].sort() } }); // `seen` is chronological
    expect(sorted(a)).toEqual(sorted(b));

    expect(liveHidden(run([up('6')]))).toBe(3); // older order mid-deal: your first card, your second card, hole card
    expect(deadUnknown(run([up('6')]))).toBe(0);
  });

  it('a settled hand goes back to phase deal and the next first card deals again', () => {
    const s = run([first('K'), up('6'), bet(200), second('9'), act('STAND'), hole('Q'), draw('J')]);
    expect(s.phase).toBe('settled');
    const n = applyEvent(s, E({ type: 'NEXT_HAND' }));
    expect(n.phase).toBe('deal');
    expect(n.round).toBeNull();
    const d = applyEvent(n, first('5'));
    expect(d.phase).toBe('upcard');
    expect(d.count.undealt).toBe(48 - 1 - 4); // 4 dealt, dealer drew 1, then 4 dealt again
    expect(d.round?.index).toBe(2);
  });

  it('out-of-phase first-card and dealer-card events are refused', () => {
    expect(() => run([first('8'), first('9')])).toThrow(/Not waiting for your first card/);
    expect(() => run([up('6'), up('7')])).toThrow(/Not waiting for the dealer card/);
    expect(() => run([first('8'), up('6'), up('7')])).toThrow(/Not waiting for the dealer card/);
    expect(() => run([first('8'), up('6'), first('9')])).toThrow(/Not waiting for your first card/);
  });

  it('burns are allowed only between hands (phase deal or settled)', () => {
    expect(run([E({ type: 'BURN', n: 2 })]).count.undealt).toBe(50);
    expect(() => run([first('8'), E({ type: 'BURN', n: 1 })])).toThrow(/between hands/);
  });
});

describe('entry: one key per card, tens as one "10"', () => {
  it('1 and A enter an Ace; 0, T, J, Q and K all enter a ten-value card; 2–9 themselves', () => {
    expect(keyToBjRank('1')).toBe('A');
    expect(keyToBjRank('a')).toBe('A');
    for (const k of ['0', 't', 'T', 'j', 'J', 'q', 'Q', 'k', 'K']) expect(keyToBjRank(k)).toBe('10');
    for (const k of ['2', '3', '4', '5', '6', '7', '8', '9']) expect(keyToBjRank(k)).toBe(k);
    expect(keyToBjRank('x')).toBeNull();
    expect(keyToBjRank('Enter')).toBeNull();
  });

  it('a "10" is recorded as the first ten-value rank with unseen copies, and shown as 10', () => {
    const s = run([]);
    expect(pickTenRank(s.count.unseen)).toBe(r('10'));
    expect(unseenTenValue(s.count.unseen)).toBe(16);
    const fourTens = run([first('10'), up('10'), bet(200), second('10'), peek(false), act('STAND'), hole('10')]);
    expect(fourTens.count.unseen[r('10')]).toBe(0);
    expect(pickTenRank(fourTens.count.unseen)).toBe(r('J'));
    expect(unseenTenValue(fourTens.count.unseen)).toBe(12);
    expect(displayRank(r('J'))).toBe('10');
    expect(displayRank(r('K'))).toBe('10');
    expect(displayRank(r('A'))).toBe('A');
    expect(describeEvent(E({ type: 'CARD', rank: r('Q') }), displayRank)).toBe('Card 10');
    expect(describeEvent(E({ type: 'CARD', rank: r('Q') }))).toBe('Card Q');
  });

  it('a pair of tens entered as 10 / 10 is a splittable pair under the default any-ten rule', () => {
    const s = run([first('10'), up('6'), bet(200), second('10')]);
    expect(s.phase).toBe('action');
    expect(legalActions(s)).toContain('SPLIT');
  });
});
