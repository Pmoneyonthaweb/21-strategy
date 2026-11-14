import { groupOf } from '../../src/blackjack/cards';
import type { MatchState } from '../../src/blackjack/match';
import { endPenalty } from '../../src/blackjack/rules';
import { affordable, chart, play, TARGET, trueCountTier, type AuditChoice, type RoundRecord, type Scenario } from './sim';

export interface Bin {
  units: number;
  cards: number;
  time: number;
  n: number;
  natural: boolean;
}
export interface Model {
  fingerprint: string;
  start: number;
  games: number;
  bins: Record<string, Bin[]>;
}

function tags(r: RoundRecord): string[] {
  return ['all', `${r.first}:${r.up}`, `${r.first}:${r.up}:${r.countTier}`];
}

export function fingerprint(sc: Scenario): string { return JSON.stringify(sc); }

export function train(sc: Scenario, start: number, games: number): Model {
  const counts = new Map<string, Map<string, Bin>>();
  const calibration = { ...sc, rules: { ...sc.rules, startingBankroll: 100_000 } };
  const add = (round: RoundRecord) => {
    const units = round.net / round.stake;
    const natural = round.natural;
    const time = Math.round(round.seconds * 100) / 100;
    const cards = round.consumed;
    const k = JSON.stringify([units, cards, sc.clock ? time : 0, natural]);
    for (const tag of tags(round)) {
      let hist = counts.get(tag);
      if (!hist) counts.set(tag, hist = new Map());
      const bin = hist.get(k);
      if (bin) bin.n++;
      else hist.set(k, { units, cards, time: sc.clock ? time : 0, n: 1, natural });
    }
  };
  for (let i = start; i < start + games; i++) play(i, calibration, { bet: s => s.rules.betOptions[0]!, act: chart }, { onRound: add });
  return { fingerprint: fingerprint(sc), start, games, bins: Object.fromEntries([...counts].map(([k, bins]) => [k, [...bins.values()]])) };
}

function handNet(bin: Bin, bet: number, sc: Scenario): number {
  return bin.natural ? Math.round(bet * sc.rules.naturalPayout) : bin.units * bet;
}

function bestBy<T>(values: T[], score: (value: T) => number): T {
  return values.reduce((best, next) => score(next) > score(best) + 1e-10 ? next : best);
}

export function buildModelPolicy(sc: Scenario, model: Model) {
  if (model.fingerprint !== fingerprint(sc)) throw new Error('Model scenario differs from simulation');
  const min = sc.rules.betOptions[0]!;
  const bins = model.bins.all!;
  const cache = new Map<string, number>();
  const normalized = new Map<Bin[], number>();
  const weighted = (hist: Bin[], f: (b: Bin) => number): number => {
    let total = normalized.get(hist);
    if (total === undefined) {
      total = hist.reduce((n, b) => n + b.n, 0);
      normalized.set(hist, total);
    }
    return hist.reduce((sum, b) => sum + b.n * f(b), 0) / total;
  };
  const dead = (cards: number, bankroll: number, time: number) => cards <= Math.max(3, sc.cut) || bankroll < min || sc.clock > 0 && time >= sc.clock;
  // Continuation bets are chosen before seeing the upcards in this approximation. Today's bet uses both.
  const value = (cards: number, bankroll: number, time: number): number => {
    if (dead(cards, bankroll, time)) return Number(bankroll - endPenalty(sc.rules, cards) >= TARGET);
    // Continuous input times otherwise give almost identical paths distinct cache keys.
    const bucket = sc.clock ? Math.round(time / 5) * 5 : 0;
    const key = `${cards}|${bankroll}|${bucket}`;
    const previous = cache.get(key);
    if (previous !== undefined) return previous;
    const stakes = sc.rules.betOptions.filter(b => b <= bankroll);
    const total = Math.max(...stakes.map(bet => weighted(bins, b => transition(b, cards, bankroll, bucket, bet))));
    cache.set(key, total);
    return total;
  };
  function transition(b: Bin, cards: number, bankroll: number, time: number, bet: number): number {
    const net = handNet(b, bet, sc);
    // Calibration allows every extra wager. Cap losses to chips available, then fall back to continuation.
    return value(Math.max(0, cards - b.cards), Math.max(0, bankroll + net), time + b.time);
  }
  function offer(s: MatchState) {
    const first = groupOf(s.round!.hands[0]!.cards[0]!);
    const up = groupOf(s.round!.up!);
    const unconditioned = model.bins[`${first}:${up}`] ?? bins;
    return model.bins[`${first}:${up}:${trueCountTier(s)}`] ?? unconditioned;
  }
  return {
    evaluate(s: MatchState, elapsed: number) {
      const hist = offer(s);
      const cards = s.count.undealt + 4;
      const time = Math.max(0, elapsed - sc.cardSeconds * 2);
      return affordable(s).map(stake => ({
        stake,
        expectedChips: weighted(hist, b => handNet(b, stake, sc)),
        pWin: weighted(hist, b => Number(b.units > 0)),
        pPush: weighted(hist, b => Number(b.units === 0)),
        pLose: weighted(hist, b => Number(b.units < 0)),
        pTarget: weighted(hist, b => transition(b, cards, s.bankroll, time, stake)),
        quality: 'empirical approximation',
      }));
    },
    choose(s: MatchState, elapsed: number, mode: 'dp' | 'edge' | 'kelly' | 'hybrid'): AuditChoice {
      const hist = offer(s);
      const values = this.evaluate(s, elapsed);
      const dp = bestBy(values, v => v.pTarget);
      const edge = bestBy(values, v => v.expectedChips);
      const stake = mode === 'edge' ? edge.stake : mode === 'kelly' ? bestBy(values, v => weighted(hist, b => Math.log(Math.max(1, s.bankroll + 2 * handNet(b, v.stake, sc))))).stake
        : mode === 'hybrid' && dp.pTarget - edge.pTarget < 0.02 ? edge.stake : dp.stake;
      return { choice: stake, basis: mode, alternatives: values };
    },
    value,
  };
}
