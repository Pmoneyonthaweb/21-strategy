/**
 * BLACKJACK ARENA – from the match state to an engine request, and from an engine result to words.
 *
 * `requestFor` is a pure function of the PUBLIC state (count, visible hands, ledger, rules): nothing hidden or future
 * can reach the engine. Its `signature` identifies the exact position; a result is only shown for the signature of the
 * current state, so a late worker answer can never describe an older position.
 */
import { GROUP_ACE, GROUP_TEN, GROUP_VALUE, groupOf, bjRankAt } from './cards';
import { unseenGroups } from './count';
import { handTotal, isPair } from './hand';
import { type Action, type BetInput, type BetResult, type DecisionInput, type DecisionResult, type FinishedHand } from './engine';
import { legalActions, type MatchState } from './match';
import type { BlackjackRules } from './rules';

export interface BetRequest {
  readonly kind: 'bet';
  readonly signature: string;
  readonly input: BetInput;
}

export interface DecisionRequest {
  readonly kind: 'decision';
  readonly signature: string;
  readonly input: DecisionInput;
  readonly legal: readonly Action[];
}

export type RecRequest = BetRequest | DecisionRequest;

/** Interactive budgets: a bounded worst case on a fresh deck (see scripts/blackjackLatency.ts). */
export const DECISION_BUDGET = 400_000;
export const BET_BUDGET = 150_000;

export function requestFor(s: MatchState, budgets: { decision: number; bet: number } = { decision: DECISION_BUDGET, bet: BET_BUDGET }): RecRequest | null {
  const r = s.round;
  if (!r || r.up === null) return null;
  const groups = unseenGroups(s.count);
  const reserved = s.count.unknownDealt;
  const dealerUp = groupOf(r.up);
  if (s.phase === 'bet') {
    const first = r.hands[0]!.cards[0]!;
    const input: BetInput = { rules: s.rules, groups, unseen: s.count.unseen, reserved, dealerUp, firstGroup: groupOf(first), firstRank: first, bankroll: s.bankroll, nodeBudget: budgets.bet };
    return { kind: 'bet', signature: `bet|${sig(input)}`, input };
  }
  if (s.phase === 'action') {
    const legal = legalActions(s);
    const h = r.hands[r.active]!;
    const t = handTotal(h.cards);
    const finished: FinishedHand[] = [];
    const queue: number[] = [];
    for (let i = 0; i < r.hands.length; i++) {
      if (i === r.active) continue;
      const o = r.hands[i]!;
      if (o.done) finished.push({ total: handTotal(o.cards).bust ? 0 : handTotal(o.cards).total, mult: o.doubled ? 2 : 1 });
      else if (o.cards.length === 1) queue.push(groupOf(o.cards[0]!));
      else finished.push({ total: handTotal(o.cards).total, mult: o.doubled ? 2 : 1 }); // not reachable with left-to-right play
    }
    const input: DecisionInput = {
      rules: s.rules,
      groups,
      reserved,
      dealerUp,
      peekApplied: r.dealerChecked === true,
      nodeBudget: budgets.decision,
      hand: { hard: t.hard, hasAce: h.cards.includes(0), ncards: h.cards.length, split: h.split },
      pairGroup: legal.includes('SPLIT') && isPair(h.cards, s.rules.splitTens === 'same-rank') ? groupOf(h.cards[0]!) : null,
      queue,
      finished,
      extraUnits: Math.min(Math.floor(s.bankroll / Math.max(h.stake, 1)), 3),
    };
    return { kind: 'decision', signature: `dec|${sig(input)}`, input, legal };
  }
  return null;
}

function sig(input: BetInput | DecisionInput): string {
  const { nodeBudget: _b, ...rest } = input as BetInput & DecisionInput;
  void _b;
  return JSON.stringify(rest);
}

// -- words -----------------------------------------------------------------------------------------------------

export interface Explanation {
  readonly headline: string;
  readonly reason: string;
  /** Assumption-dependent or approximation warnings. */
  readonly warnings: readonly string[];
  readonly quality: string;
}

const f2 = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);
const f0 = (x: number) => (x >= 0 ? '+' : '−') + Math.round(Math.abs(x)).toLocaleString('en-US');

/**
 * The stake the app recommends: the highest expected chips among the stakes whose DOUBLED loss still leaves the
 * minimum bet (so every remaining hand stays playable); when no stake is that safe, the smallest legal stake.
 * Exactly the `floor` policy of scripts/blackjackBenchmark.ts: on 1,000 held-out shoes it cost 6 chips of average,
 * kept the chance of beating 5,100 unchanged and removed every match that ended under the minimum bet (see
 * docs/blackjack-arena/README.md, stake-policy study).
 */
export function recommendedStake(res: BetResult, bankroll: number, rules: BlackjackRules): { stake: number | null; floored: boolean } {
  if (res.best === null) return { stake: null, floored: false };
  const minBet = Math.min(...rules.betOptions);
  const safe = res.stakes.filter((s) => s.legal && bankroll - 2 * s.stake >= minBet);
  const pick = safe.length > 0 ? safe.reduce((b, s) => (s.ev > b.ev + 1e-9 ? s : b), safe[0]!) : res.stakes.find((s) => s.legal)!;
  return { stake: pick.stake, floored: pick.stake !== res.best };
}

export function explainBet(res: BetResult, req: BetRequest): Explanation {
  const warnings: string[] = [];
  if (res.best === null) return { headline: 'NO LEGAL BET', reason: `${req.input.bankroll} chips left – below the minimum stake`, warnings, quality: '' };
  const pick = recommendedStake(res, req.input.bankroll, req.input.rules);
  const best = res.stakes.find((s) => s.stake === pick.stake)!;
  const rules = req.input.rules;
  const up = req.input.dealerUp;
  if (pick.floored) {
    const top = res.stakes.find((s) => s.stake === res.best)!;
    warnings.push(`${top.stake} has the higher expectation (${f0(top.ev)}) but a lost double would leave you under the minimum bet – ${best.stake} keeps every remaining hand playable`);
  }
  if (res.pNatural > 0 && res.bestEvenMoney !== res.best) warnings.push(`Assumes a natural pays ${rules.naturalPayout}:1 – under even money the stake would be ${res.bestEvenMoney}`);
  if ((up === GROUP_ACE || up === GROUP_TEN) && res.bestOtherPeek !== null && res.bestOtherPeek !== res.best) warnings.push(`Assumes the dealer ${rules.dealerPeek === 'peek' ? 'checks' : 'does not check'} for blackjack – otherwise the stake would be ${res.bestOtherPeek}`);
  if (res.budgetHit) warnings.push('A pair continuation was approximated (two independent hands)');
  const reason = `${f2(best.unitEv)} per chip staked (${f0(best.ev)} expected) · dealer ${GROUP_VALUE[up] === 1 ? 'A' : GROUP_VALUE[up]} vs your ${GROUP_VALUE[req.input.firstGroup] === 1 ? 'A' : GROUP_VALUE[req.input.firstGroup]}`;
  return { headline: `BET ${best.stake}`, reason, warnings, quality: res.budgetHit ? 'exact except a pair split (approximate)' : 'exact enumeration' };
}

export function explainDecision(res: DecisionResult, req: DecisionRequest): Explanation {
  const warnings: string[] = [];
  const best = res.actions.find((a) => a.action === res.best)!;
  const others = res.actions.filter((a) => a.action !== res.best).sort((a, b) => b.ev - a.ev);
  const runner = others[0];
  const rules = req.input.rules;
  if (best.quality === 'approximate') warnings.push('Split value approximated as two independent hands (enumeration budget)');
  if (runner && Math.abs(runner.ev - best.ev) < 0.01) warnings.push(`Close call: ${runner.action} is within ${Math.abs(runner.ev - best.ev).toFixed(3)} per unit`);
  if (best.action === 'DOUBLE' && rules.doubleOn === 'any2' && req.input.hand.split) warnings.push('Assumes doubling after a split is allowed (observed once)');
  if (best.action === 'DOUBLE' && rules.doubleOn === 'any2') {
    const t = req.input.hand.hard + (req.input.hand.hasAce && req.input.hand.hard + 10 <= 21 ? 10 : 0);
    if (t < 9 || t > 11 || (req.input.hand.hasAce && req.input.hand.hard + 10 <= 21)) warnings.push('Assumes doubling is allowed on any two cards (unconfirmed)');
  }
  if ((req.input.dealerUp === GROUP_ACE || req.input.dealerUp === GROUP_TEN) && !req.input.peekApplied && rules.dealerPeek === 'none') warnings.push('Assumes no dealer check: a dealer blackjack would take doubles and splits too');
  const reason = runner ? `${f2(best.ev)} vs ${runner.action} ${f2(runner.ev)} per unit stake` : `${f2(best.ev)} per unit stake`;
  return { headline: best.action, reason, warnings, quality: res.actions.every((a) => a.quality === 'exact') ? 'exact enumeration' : 'exact except split (approximate)' };
}

export function rankWord(rank: number): string {
  return bjRankAt(rank);
}
