import { evaluateBet, evaluateDecision, Evaluator, payoff } from '../../src/blackjack/engine';
import { requestFor, recommendedStake } from '../../src/blackjack/recommend';
import { type MatchState } from '../../src/blackjack/match';
import { totalOf } from '../../src/blackjack/hand';
import { affordable, chart, researchActions, TARGET, trueCountTier, type Policy, type Scenario } from './sim';
import { endgame } from './endgame';
import { rolloutBet } from './rollout';
import { shoeRollout } from './shoeRollout';
import { buildModelPolicy, type Model } from './model';

const min = (s: MatchState) => affordable(s)[0]!;
const max = (s: MatchState) => affordable(s).at(-1)!;
const gap = (s: MatchState) => {
  const options = affordable(s);
  return s.bankroll >= TARGET ? options[0]! : options.find(b => b >= TARGET - s.bankroll) ?? options.at(-1)!;
};
const lock = (s: MatchState) => s.bankroll >= TARGET ? min(s) : max(s);

export function exactAct(s: MatchState) {
  const req = requestFor(s);
  if (req?.kind !== 'decision') throw new Error('Expected action request');
  const legal = researchActions(s);
  const out = evaluateDecision(req.input);
  const alternatives = out.actions.filter(a => legal.includes(a.action)).map(a => ({ ...a, expectedChips: a.ev * s.round!.stake! }));
  const best = alternatives.reduce((a, b) => b.ev > a.ev + 1e-12 ? b : a);
  return { choice: best.action, basis: best.quality, alternatives };
}

function exactBet(s: MatchState, preserve: boolean) {
  const req = requestFor(s);
  if (req?.kind !== 'bet') throw new Error('Expected bet request');
  const out = evaluateBet(req.input);
  const choice = (preserve ? recommendedStake(out, s.bankroll, s.rules).stake : out.best)!;
  return { choice, basis: out.budgetHit ? 'split approximation' : 'exact EV', alternatives: out.stakes.filter(b => b.legal) };
}

/** Diagnostic experiment. A stand override can only occur on a chart hit with a close exact round-EV estimate. */
function dealerAct(s: MatchState) {
  const current = chart(s);
  const req = requestFor(s);
  if (req?.kind !== 'decision') throw new Error('Expected action request');
  if (current !== 'HIT' || s.round!.hands.length !== 1) return current;
  const t = totalOf(req.input.hand.hard, req.input.hand.hasAce);
  if (t.soft || t.total < 12 || t.total > 16) return current;
  const { rules, groups, reserved, dealerUp, peekApplied, nodeBudget } = req.input;
  const dist = Array.from(new Evaluator(rules, groups, reserved, dealerUp, peekApplied, nodeBudget).dealerDist());
  if (dist[22]! < 0.33) return current;
  const values = evaluateDecision(req.input).actions.filter(a => req.legal.includes(a.action));
  const stand = values.find(a => a.action === 'STAND')!;
  const hit = values.find(a => a.action === 'HIT')!;
  const alternative = values.map(a => ({ ...a, expectedChips: a.ev * s.round!.stake! }));
  const p = (sign: number) => dist.reduce((sum, mass, d) => sum + (payoff(t.total, d) === sign ? mass : 0), 0);
  return { choice: stand.ev >= hit.ev - 0.02 && values.every(a => a.ev <= stand.ev + 0.02) ? 'STAND' : current, basis: 'finite composition defensive stand screen', alternatives: [{ dealer: dist.slice(4), pWinStanding: p(1), pPushStanding: p(0), pLoseStanding: p(-1) }, ...alternative] };
}

export function policies(sc: Scenario, model: Model): Record<string, Policy> {
  const p = buildModelPolicy(sc, model);
  const endAct: Policy['act'] = (s, t) => endgame(s, sc, t, 'target') ?? chart(s);
  const endBet: Policy['bet'] = (s, t) => endgame(s, sc, t, 'target') ?? p.choose(s, t, 'dp');
  const withContinuation = (s: MatchState, t: number) => endgame(s, sc, t, 'target', p.value);
  const horizon = (s: MatchState) => {
    const options = affordable(s);
    const hands = Math.max(1, Math.ceil((s.count.undealt + 4 - sc.cut) / 5.5));
    const need = (TARGET - s.bankroll) / hands;
    return options.find(b => b >= need) ?? options.at(-1)!;
  };
  const safe = (s: MatchState) => {
    const preferred = lock(s);
    return affordable(s).filter(b => b <= preferred && s.bankroll - 4 * b >= min(s)).at(-1) ?? min(s);
  };
  const audited: Policy['bet'] = (s, t) => {
    const decision = p.choose(s, t, 'dp');
    const values = decision.alternatives as ReturnType<typeof p.evaluate>;
    const chosen = values.find(v => v.stake === decision.choice)!;
    const edge = values.reduce((a, b) => b.expectedChips > a.expectedChips ? b : a);
    return { ...decision, basis: 'target DP with EV diagnostic', alternatives: [...values, { comparedStake: edge.stake, candidateStake: chosen.stake, targetDelta: chosen.pTarget - edge.pTarget, evDelta: chosen.expectedChips - edge.expectedChips, uncertainty: 'approximate model estimates; state-level difference has no sampling interval' }] };
  };
  return {
    current: { bet: s => exactBet(s, true), act: exactAct },
    exactEdge: { bet: s => exactBet(s, false), act: exactAct },
    min: { bet: min, act: chart },
    max: { bet: max, act: chart },
    hiLo: { bet: s => trueCountTier(s) < 0 ? min(s) : trueCountTier(s) > 0 ? max(s) : affordable(s).at(-2) ?? min(s), act: chart },
    edge: { bet: (s, t) => p.choose(s, t, 'edge'), act: chart },
    kelly: { bet: (s, t) => p.choose(s, t, 'kelly'), act: chart },
    gap: { bet: gap, act: chart },
    lock: { bet: lock, act: chart },
    preserve: { bet: safe, act: chart },
    horizon: { bet: horizon, act: chart },
    dp: { bet: audited, act: chart },
    hybrid: { bet: (s, t) => p.choose(s, t, 'hybrid'), act: chart },
    dealer: { bet: audited, act: dealerAct },
    targetActions: { bet: audited, act: endAct },
    targetActionsExact: { bet: audited, act: (s, t) => endgame(s, sc, t, 'target') ?? exactAct(s) },
    baselineTarget: { bet: s => exactBet(s, true), act: (s, t) => endgame(s, sc, t, 'target') ?? exactAct(s) },
    endgame: { bet: endBet, act: endAct },
    fullApprox: { bet: (s, t) => withContinuation(s, t) ?? audited(s, t), act: (s, t) => withContinuation(s, t) ?? chart(s) },
    dpExact: { bet: audited, act: exactAct },
    fullExactPlay: { bet: (s, t) => withContinuation(s, t) ?? audited(s, t), act: (s, t) => withContinuation(s, t) ?? exactAct(s) },
    rollout: { bet: (s, t) => rolloutBet(s, sc, t, p.value), act: endAct },
    shoeRollout: { bet: (s, t) => endgame(s, sc, t, 'target') ?? shoeRollout(s, sc, t) ?? rolloutBet(s, sc, t, p.value), act: (s, t) => endgame(s, sc, t, 'target') ?? shoeRollout(s, sc, t) ?? chart(s) },
    lockExact: { bet: lock, act: exactAct },
  };
}
