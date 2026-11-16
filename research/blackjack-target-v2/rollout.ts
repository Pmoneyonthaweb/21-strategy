import { createRng } from '../../src/engine/cards';
import { groupOf, GROUP_ACE, GROUP_TEN } from '../../src/blackjack/cards';
import { handTotal } from '../../src/blackjack/hand';
import { dealerNaturalAllowed, type MatchState } from '../../src/blackjack/match';
import { endPenalty } from '../../src/blackjack/rules';
import { affordable, chart, event, stopped, TARGET, type AuditChoice, type Scenario } from './sim';

const SAMPLES = 64;

/** Unseen ranks, sampled without replacement. Two policies at an identical public state get identical samples. */
export function sampleBetWorld(s: MatchState, random: () => number) {
  const remaining = s.count.unseen.flatMap((count, rank) => Array<number>(count).fill(rank));
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j]!, remaining[i]!];
  }
  return { hole: remaining[0]!, second: remaining[1]!, shoe: remaining.slice(s.count.unknownDealt) };
}

function publicSeed(s: MatchState): number {
  const counts = s.count.unseen;
  let seed = 0x11c090 + s.round!.up! * 13 + s.round!.hands[0]!.cards[0]!;
  for (const n of [...counts, s.count.unknownDealt]) seed = Math.imul(seed ^ n, 0x9e3779b1);
  return seed;
}

export function rolloutBet(s: MatchState, sc: Scenario, elapsed: number, continuation: (cards: number, bankroll: number, time: number) => number, samples = SAMPLES): AuditChoice {
  if (!Number.isSafeInteger(samples) || samples < 2) throw new Error('Invalid sample count');
  const random = createRng(publicSeed(s));
  const stakes = affordable(s);
  const start = s.bankroll;
  const observations = stakes.map(() => [] as number[]);
  const nets = stakes.map(() => [] as number[]);
  const up = s.round!.up!;
  const dealerPeek = groupOf(up) === GROUP_ACE || groupOf(up) === GROUP_TEN;
  for (let i = 0; i < samples; i++) {
    const { hole, second, shoe } = sampleBetWorld(s, random);
    const dealerNatural = dealerPeek && handTotal([up, hole]).total === 21;
    for (const [k, stake] of stakes.entries()) {
      let state = event(event(s, { type: 'BET', stake }), { type: 'SECOND_CARD', rank: second });
      let time = elapsed + sc.decisionSeconds + sc.cardSeconds;
      let pos = 0;
      if (dealerNatural && dealerNaturalAllowed(state)) {
        state = event(event(state, { type: 'PEEK', natural: true }), { type: 'HOLE_CARD', rank: hole });
        time += sc.cardSeconds;
      }
      while (state.phase === 'action' || state.phase === 'card') {
        if (state.phase === 'action') {
          state = event(state, { type: 'ACTION', action: chart(state) });
          time += sc.decisionSeconds;
        } else {
          state = event(state, { type: 'CARD', rank: shoe[pos++]! });
          time += sc.cardSeconds;
        }
      }
      if (state.phase === 'hole') {
        state = event(state, { type: 'HOLE_CARD', rank: hole });
        time += sc.cardSeconds;
      }
      while (state.phase === 'dealer') {
        state = event(state, { type: 'DEALER_CARD', rank: shoe[pos++]! });
        time += sc.cardSeconds;
      }
      if (state.phase !== 'settled' || state.count.undealt + pos !== shoe.length) throw new Error('Rollout settlement invariant');
      const value = stopped(state, sc, time) ? Number(state.bankroll - endPenalty(sc.rules, state.count.undealt) >= TARGET) : continuation(state.count.undealt, state.bankroll, time);
      observations[k]!.push(value);
      nets[k]!.push(state.bankroll - start);
    }
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const values = stakes.map((stake, i) => ({ stake, i, expectedChips: mean(nets[i]!), pTarget: mean(observations[i]!), pWin: mean(nets[i]!.map(x => Number(x > 0))), pPush: mean(nets[i]!.map(x => Number(x === 0))), pLose: mean(nets[i]!.map(x => Number(x < 0))) }));
  const best = values.reduce((a, b) => b.pTarget > a.pTarget + 1e-10 ? b : a);
  const alternatives = values.map(v => {
    const deltas = observations[best.i]!.map((x, i) => x - observations[v.i]![i]!);
    const average = mean(deltas);
    const se = Math.sqrt(deltas.reduce((sum, d) => sum + (d - average) ** 2, 0) / (samples * (samples - 1)));
    return { ...v, pairedDeltaFromBest: average, pairedSimulationSE: se, samples };
  });
  return { choice: best.stake, basis: 'finite-composition current-round rollout with approximate continuation', alternatives };
}
