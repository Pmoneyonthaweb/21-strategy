import { describe, expect, it } from 'vitest';
import { countInvariant } from '../blackjack/count';
import { handTotal } from '../blackjack/hand';
import { initialMatch, type MatchState } from '../blackjack/match';
import { endgame, revealProbabilities } from '../../research/blackjack-target-v2/endgame';
import { buildModelPolicy, fingerprint, train } from '../../research/blackjack-target-v2/model';
import { policies } from '../../research/blackjack-target-v2/policies';
import { sampleBetWorld } from '../../research/blackjack-target-v2/rollout';
import { shoeRollout } from '../../research/blackjack-target-v2/shoeRollout';
import { chart, DEFAULT_SCENARIO, event, play, researchActions, TARGET } from '../../research/blackjack-target-v2/sim';

const scenario = DEFAULT_SCENARIO;
function position(player: number[], up: number, unseen: number[], chips: number, reserve: number, stake = 200): MatchState {
  const base = initialMatch(scenario.rules, null);
  const state = event(event(base, { type: 'UPCARD', rank: up }), { type: 'FIRST_CARD', rank: player[0]! });
  const after = player.length === 1 ? state : event(event(state, { type: 'BET', stake }), { type: 'SECOND_CARD', rank: player[1]! });
  const pool = Array.from({ length: 13 }, (_, rank) => unseen.filter(x => x === rank).length);
  return { ...after, bankroll: chips - after.committed, count: { unseen: pool, undealt: unseen.length - reserve, unknownDealt: reserve, seen: after.count.seen } };
}

describe('Blackjack 5,000 target research', () => {
  it('keeps a peek-conditioned hole and dead unknowns in the unseen pool', () => {
    const s = position([5, 8], 9, [0, 1, 8, 9], 4_000, 2);
    expect(countInvariant(s.count)).toBeNull();
    expect(revealProbabilities(s, 'hole')).toEqual([[1, 1 / 3], [8, 1 / 3], [9, 1 / 3]]);
    const draw = new Map(revealProbabilities(s, 'draw'));
    expect(draw.get(0)).toBeCloseTo(1 / 3);
    expect(draw.get(1)).toBeCloseTo(2 / 9);
    expect([...draw.values()].reduce((a, b) => a + b)).toBeCloseTo(1);
  });

  it('can select a lower EV double that exclusively reaches the finish target', () => {
    // Hard 18 vs 10 with a seen-negative peek. The remaining distinct values are 2 and 7.
    // Stand always wins or pushes, but the 200 win cannot reach target. Double wins 400 on 2 only.
    const s = position([8, 8], 9, [1, 6], 4_700, 1);
    const target = endgame(s, scenario, 0, 'target')!;
    const ev = endgame(s, scenario, 0, 'ev')!;
    const a = target.alternatives.find(x => x.choice === 'DOUBLE')!;
    expect(a.pTarget).toBe(0.5);
    expect(a.pWin + a.pPush + a.pLose).toBe(1);
    expect(a.expectedChips).toBe(0);
    expect(target.choice).toBe('DOUBLE');
    expect(ev.choice).toBe('STAND');
  });

  it('checks a dealer natural before playing and includes equality at the threshold', () => {
    const s = position([0], 9, [0, 9, 10, 11], 4_700, 2);
    const out = endgame(s, scenario, 0, 'target')!;
    const min = out.alternatives.find(a => a.choice === 200)!;
    expect(min.pTarget).toBeCloseTo(0.75); // naturals plus the winning A-A split path
    expect(min.pPush).toBeCloseTo(0.25);
    expect(min.pWin + min.pPush + min.pLose).toBeCloseTo(1);
  });

  it('reconciles multiple Aces without treating a soft 18 as hard 8', () => {
    expect(handTotal([0, 0, 5])).toMatchObject({ total: 18, hard: 8, soft: true });
    expect(handTotal([0, 0, 5, 9])).toMatchObject({ total: 18, hard: 18, soft: false });
    const s = position([0, 5], 9, [0, 6, 9, 10], 5_000, 1);
    expect(endgame(s, scenario, 0, 'target')!.alternatives.every(a => a.pTarget >= 0 && a.pTarget <= 1 + 1e-12)).toBe(true);
  });

  it('does not count a penalty-adjusted miss or a temporary peak as a target finish', () => {
    const model = train(scenario, 8_400_000, 20);
    const altered = { ...scenario, cut: 21 };
    const p = buildModelPolicy(altered, { ...model, fingerprint: fingerprint(altered) });
    expect(p.value(21, TARGET, 0)).toBe(0);
    expect(p.value(21, TARGET + 100, 0)).toBe(1);
    const game = play(8_410_000, { ...scenario, clock: 1 }, { bet: () => 200, act: chart });
    expect(game.hands).toBe(1);
    expect(game.score).toBe(game.bankroll - game.penalty);
    expect(game.penalty).toBeGreaterThan(0);
  });

  it('reserves a physical card for the second split hand', () => {
    const s = position([7, 7], 5, [0, 1, 2], 4_000, 1);
    const split = event(s, { type: 'ACTION', action: 'SPLIT' });
    const first = event(split, { type: 'CARD', rank: 1 });
    expect(first.count.undealt).toBe(1);
    expect(researchActions(first)).toEqual(['STAND']);
    expect(endgame(first, scenario, 0, 'target')?.choice).toBe('STAND');
  });

  it('samples both hidden cards and the physical shoe without duplication', () => {
    const s = position([0], 9, [1, 3, 4, 6, 7, 8], 4_000, 3);
    const world = sampleBetWorld(s, () => 0.5);
    expect(world.shoe.length).toBe(s.count.undealt);
    expect(new Set([world.hole, world.second, ...world.shoe]).size).toBe(5);
  });

  it('uses paired sampled full shoes without consulting an actual deck', () => {
    const s = position([8, 7], 9, [0, 1, 6, 8, 9], 4_700, 1);
    const first = shoeRollout(s, scenario, 0)!;
    expect(first).toEqual(shoeRollout(s, scenario, 0));
    expect(researchActions(s)).toContain(first.choice);
    expect(first.alternatives!.length).toBe(researchActions(s).length);
  });

  it('replays the same shuffled shoe with reproducible outcomes and public audit records', () => {
    const model = train(scenario, 8_400_000, 50);
    const p = policies(scenario, model).endgame!;
    const a = play(8_410_000, scenario, p, { audit: true });
    const b = play(8_410_000, scenario, p, { audit: true });
    expect(a.score).toBe(b.score);
    expect(a.drawdown).toBe(b.drawdown);
    expect(a.audit!.map(({ ms: _ms, ...row }) => row)).toEqual(b.audit!.map(({ ms: _ms, ...row }) => row));
    expect(a.audit!.every(row => row.legal.includes(row.choice) && row.state.unseen.reduce((sum, x) => sum + x, 0) === row.state.undealt + row.state.unknown)).toBe(true);
  });
});
