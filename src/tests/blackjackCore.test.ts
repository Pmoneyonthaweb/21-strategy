import { describe, expect, it } from 'vitest';
import { apply, check, handTotal, newMatch, replay, type Event, type Rank } from '../blackjack/core';

function round(player: Rank[], dealer: Rank[], bet: number, actions: Event[]): Event[] {
  return [
    { type: 'OPEN', player: player[0], dealer: dealer[0] },
    { type: 'BET', amount: bet },
    { type: 'SECOND', rank: player[1] },
    ...actions,
    { type: 'HOLE', rank: dealer[1] },
    ...dealer.slice(2).map(rank => ({ type: 'DEALER_DRAW', rank }) as Event),
    { type: 'SETTLE' },
  ];
}
const stand = (): Event => ({ type: 'ACTION', action: 'STAND' });
const draw = (rank: Rank): Event => ({ type: 'DRAW', rank });
const hit = (): Event => ({ type: 'ACTION', action: 'HIT' });
const split = (): Event => ({ type: 'ACTION', action: 'SPLIT' });
const historical: Event[][] = [
  round(['K', '9'], ['6', 'Q', 'J'], 200, [stand()]),
  round(['6', '5'], ['5', '4', '4', 'A', 'A', '7'], 500, [{ type: 'ACTION', action: 'DOUBLE' }, draw('Q')]),
  round(['9', 'Q'], ['5', '5', 'J'], 500, [stand()]),
  round(['A', 'A'], ['7', '2', '8'], 500, [split(), draw('10'), draw('9')]),
  round(['2', '8'], ['7', '10'], 200, [hit(), draw('10'), stand()]),
  round(['4', '6'], ['3', '3', '2', '3', '2', '6'], 200, [hit(), draw('9'), stand()]),
  round(['8', '8'], ['7', 'K'], 500, [split(), draw('10'), stand(), draw('Q'), stand()]),
];

describe('Blackjack Arena core', () => {
  it('handles hard/soft ace transitions', () => {
    expect(handTotal(['A', '6'])).toEqual({ total: 17, soft: true });
    expect(handTotal(['A', '6', '9'])).toEqual({ total: 16, soft: false });
    expect(handTotal(['A', 'A', '9'])).toEqual({ total: 21, soft: true });
  });

  it('records hidden deals and reveals without consuming a second physical card', () => {
    let s = apply(newMatch(), { type: 'OPEN', player: '8', dealer: '7' });
    expect([s.physicalUndealt, s.hiddenSlots, s.unseen['8'], s.unseen['7']]).toEqual([48, 2, 3, 3]);
    s = apply(s, { type: 'BET', amount: 500 });
    s = apply(s, { type: 'SECOND', rank: '8' });
    expect([s.physicalUndealt, s.hiddenSlots, s.unseen['8']]).toEqual([48, 1, 2]);
    expect(s.available).toBe(2500);
    expect(() => apply(s, { type: 'DRAW', rank: 'K' })).toThrow('No pending draw');
  });

  it('replays the seven observed rounds with exact bankroll and remaining ranks', () => {
    let s = newMatch();
    const bankrolls: number[] = [];
    for (const events of historical) {
      for (const e of events) { s = apply(s, e); check(s); }
      bankrolls.push(s.bankroll);
    }
    expect(bankrolls).toEqual([3200, 4200, 3700, 4700, 4900, 4900, 5900]);
    expect(s.physicalUndealt).toBe(6);
    expect(s.hiddenSlots).toBe(0);
    expect(Object.entries(s.unseen).filter(([, n]) => n > 0)).toEqual([['3', 1], ['4', 1], ['J', 2], ['K', 2]]);
    expect(replay(s.history)).toEqual(s);
  });

  it('rejects impossible reveals and leaves prior state intact', () => {
    const initial = newMatch();
    expect(() => apply(initial, { type: 'OPEN', player: 'X' as Rank, dealer: '7' })).toThrow();
    expect(initial.physicalUndealt).toBe(52);
    expect(initial.history).toEqual([]);
  });

  it('keeps an unrevealed dealer hole latent after every player hand busts', () => {
    let s = newMatch();
    for (const e of [
      { type: 'OPEN', player: '10', dealer: '6' },
      { type: 'BET', amount: 200 },
      { type: 'SECOND', rank: '9' },
      { type: 'ACTION', action: 'HIT' },
      { type: 'DRAW', rank: 'K' },
      { type: 'HOLE', rank: null },
      { type: 'SETTLE' },
    ] as Event[]) s = apply(s, e);
    expect(s.bankroll).toBe(2800);
    expect(s.physicalUndealt).toBe(47);
    expect(s.hiddenSlots).toBe(1);
    expect(s.unseen['K']).toBe(3);
    check(s);
  });

  it('refuses a split that cannot be funded', () => {
    const s = replay([
      { type: 'OPEN', player: '8', dealer: '7' },
      { type: 'BET', amount: 500 },
      { type: 'SECOND', rank: '8' },
    ], 500);
    expect(() => apply(s, { type: 'ACTION', action: 'SPLIT' })).toThrow('Insufficient available chips');
    expect(s.available).toBe(0);
    expect(s.round?.hands).toHaveLength(1);
  });
});

