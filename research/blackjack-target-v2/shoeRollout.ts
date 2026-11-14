import { createRng } from '../../src/engine/cards';
import { groupOf, GROUP_ACE, GROUP_TEN } from '../../src/blackjack/cards';
import { handTotal } from '../../src/blackjack/hand';
import { dealerNaturalAllowed, type MatchState } from '../../src/blackjack/match';
import { endPenalty } from '../../src/blackjack/rules';
import { affordable, chart, event, researchActions, stopped, TARGET, type AuditChoice, type Scenario } from './sim';
import type { Action } from '../../src/blackjack/engine';

const SAMPLES = 48;
const MAX_UNSEEN = 24;

function publicWorld(s: MatchState, rng: () => number) {
  const ranks = s.count.unseen.flatMap((n, rank) => Array<number>(n).fill(rank));
  const r = s.round!;
  const up = groupOf(r.up!);
  const checked = s.phase === 'action' && r.dealerChecked === true;
  const banned = checked ? up === GROUP_ACE ? GROUP_TEN : GROUP_ACE : -1;
  const eligible = ranks.flatMap((x, i) => groupOf(x) === banned ? [] : [i]);
  if (!eligible.length || s.count.unknownDealt < (s.phase === 'bet' ? 2 : 1)) throw new Error('Impossible public shoe distribution');
  const hole = ranks.splice(eligible[Math.floor(rng() * eligible.length)]!, 1)[0]!;
  for (let i = ranks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [ranks[i], ranks[j]] = [ranks[j]!, ranks[i]!];
  }
  return { hole, second: s.phase === 'bet' ? ranks[0]! : null, deck: ranks.slice(s.count.unknownDealt - 1) };
}

/** Simulates complete matches from a public decision. Later decisions use a fixed public-state policy. */
export function shoeRollout(s: MatchState, sc: Scenario, elapsed: number): AuditChoice | null {
  if (s.count.undealt + s.count.unknownDealt > MAX_UNSEEN || (s.phase !== 'bet' && s.phase !== 'action')) return null;
  const options = s.phase === 'bet' ? affordable(s) : researchActions(s);
  if (options.length <= 1) return null;
  const seed = [...s.count.unseen, s.count.unknownDealt, s.round!.up!, ...s.round!.hands[s.round!.active < 0 ? 0 : s.round!.active]!.cards].reduce((h, n) => Math.imul(h ^ n, 0x85ebca6b), 0x2abb19);
  const rng = createRng(seed);
  const start = s.bankroll + s.committed;
  const values = options.map(() => ({ hit: [] as number[], net: [] as number[] }));
  for (let i = 0; i < SAMPLES; i++) {
    const w = publicWorld(s, rng);
    for (const [k, option] of options.entries()) {
      let state = s;
      let time = elapsed;
      let pos = 0;
      let hole = w.hole;
      let firstRoundNet: number | null = null;
      const draw = () => {
        if (pos >= w.deck.length) throw new Error('Sampled shoe exhausted');
        return w.deck[pos++]!;
      };
      const show = (type: 'UPCARD' | 'FIRST_CARD' | 'SECOND_CARD' | 'HOLE_CARD' | 'DEALER_CARD' | 'CARD', rank: number) => {
        state = event(state, { type, rank });
        time += sc.cardSeconds;
      };
      const bet = (stake: number, second: number) => {
        state = event(state, { type: 'BET', stake });
        time += sc.decisionSeconds;
        show('SECOND_CARD', second);
        if (dealerNaturalAllowed(state) && handTotal([state.round!.up!, hole]).total === 21) {
          state = event(state, { type: 'PEEK', natural: true });
          show('HOLE_CARD', hole);
        }
      };
      const act = (action: Action) => {
        state = event(state, { type: 'ACTION', action });
        time += sc.decisionSeconds;
      };
      if (typeof option === 'number') bet(option, w.second!);
      else act(option);
      for (;;) {
        while (state.phase === 'action' || state.phase === 'card') {
          if (state.phase === 'action') act(chart(state));
          else show('CARD', draw());
        }
        if (state.phase === 'hole') show('HOLE_CARD', hole);
        while (state.phase === 'dealer') show('DEALER_CARD', draw());
        if (state.phase !== 'settled' || pos + state.count.undealt !== w.deck.length) throw new Error('Invalid sampled settlement');
        firstRoundNet ??= state.bankroll - start;
        if (stopped(state, sc, time)) break;
        state = event(state, { type: 'NEXT_HAND' });
        const first = draw();
        const up = draw();
        const second = draw();
        hole = draw();
        show('UPCARD', up);
        show('FIRST_CARD', first);
        const legal = affordable(state);
        const gap = TARGET - state.bankroll;
        const stake = gap <= 0 ? legal[0]! : legal.find(b => b >= gap) ?? legal.at(-1)!;
        bet(stake, second);
      }
      values[k]!.hit.push(Number(state.bankroll - endPenalty(sc.rules, state.count.undealt) >= TARGET));
      values[k]!.net.push(firstRoundNet);
    }
  }
  const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / SAMPLES;
  const marks = options.map((choice, i) => ({ choice, i, expectedChips: mean(values[i]!.net), pTarget: mean(values[i]!.hit), pWin: mean(values[i]!.net.map(x => Number(x > 0))), pPush: mean(values[i]!.net.map(x => Number(x === 0))), pLose: mean(values[i]!.net.map(x => Number(x < 0))) }));
  const best = marks.reduce((a, b) => b.pTarget > a.pTarget || b.pTarget === a.pTarget && b.expectedChips > a.expectedChips ? b : a);
  const alternatives = marks.map(mark => {
    const delta = values[best.i]!.hit.map((x, i) => x - values[mark.i]!.hit[i]!);
    const pairedDeltaFromBest = mean(delta);
    const pairedSimulationSE = Math.sqrt(delta.reduce((sum, x) => sum + (x - pairedDeltaFromBest) ** 2, 0) / (SAMPLES * (SAMPLES - 1)));
    return { ...mark, pairedDeltaFromBest, pairedSimulationSE, samples: SAMPLES };
  });
  return { choice: best.choice, basis: 'finite-shoe full-match rollout with a fixed public continuation policy', alternatives };
}
