/** Blackjack Arena research core. No UI, shuffle seed, or future card order enters this state. */
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export type Rank = typeof RANKS[number];
export type Counts = Record<Rank, number>;
export type Hand = { cards: Rank[]; stake: number; status: 'active' | 'stood' | 'bust' | 'locked'; doubled: boolean; split: boolean; needsCard: boolean };
export type Round = { dealer: Rank[]; dealerHole: 'hidden' | 'revealed' | 'unrevealed'; hands: Hand[]; active: number; initialBet: number; phase: 'bet' | 'second' | 'play' | 'dealer' | 'settle' };
export type State = { initial: Counts; unseen: Counts; physicalUndealt: number; hiddenSlots: number; bankroll: number; available: number; round: Round | null; history: Event[] };
export type Event =
  | { type: 'OPEN'; player: Rank; dealer: Rank }
  | { type: 'BET'; amount: number }
  | { type: 'SECOND'; rank: Rank }
  | { type: 'ACTION'; action: 'HIT' | 'STAND' | 'DOUBLE' | 'SPLIT' }
  | { type: 'DRAW'; rank: Rank }
  | { type: 'HOLE'; rank: Rank | null }
  | { type: 'DEALER_DRAW'; rank: Rank }
  | { type: 'SETTLE' };

export type Rules = { bets: readonly number[]; dealerStandsSoft17: boolean; naturalNetPayout: number; doubleAfterSplit: boolean; splitAcesOneCard: boolean; maxSplitHands: number };
/** Payout is provisional; the recorded replay contains no natural blackjack. */
export const PRACTICE_RULES: Rules = { bets: [200, 350, 500], dealerStandsSoft17: true, naturalNetPayout: 1.5, doubleAfterSplit: true, splitAcesOneCard: true, maxSplitHands: 2 };

export function freshCounts(): Counts { return Object.fromEntries(RANKS.map(r => [r, 4])) as Counts; }
export function newMatch(bankroll = 3000, initial = freshCounts()): State {
  if (!Number.isSafeInteger(bankroll) || bankroll < 0) throw Error('Invalid bankroll');
  const counts = { ...initial };
  for (const rank of RANKS) if (!Number.isSafeInteger(counts[rank]) || counts[rank] < 0) throw Error('Invalid shoe');
  return { initial: { ...counts }, unseen: counts, physicalUndealt: total(counts), hiddenSlots: 0, bankroll, available: bankroll, round: null, history: [] };
}
export function total(counts: Counts): number { return RANKS.reduce((n, r) => n + counts[r], 0); }
export function handTotal(cards: readonly Rank[]): { total: number; soft: boolean } {
  let n = 0, aces = 0;
  for (const c of cards) { if (c === 'A') { aces++; n++; } else n += ['10', 'J', 'Q', 'K'].includes(c) ? 10 : Number(c); }
  const soft = aces > 0 && n + 10 <= 21;
  return { total: n + (soft ? 10 : 0), soft };
}
function assert(ok: unknown, reason: string): asserts ok { if (!ok) throw Error(reason); }
function known(s: State, rank: Rank, fromUndealt: boolean): void {
  assert(RANKS.includes(rank) && s.unseen[rank] > 0, `Impossible revealed rank ${rank}`);
  if (fromUndealt) { assert(s.physicalUndealt > 0, 'Shoe empty'); s.physicalUndealt--; }
  s.unseen[rank]--;
}
function hidden(s: State): void { assert(s.physicalUndealt > 0, 'Shoe empty'); s.physicalUndealt--; s.hiddenSlots++; }
function commit(s: State, amount: number): void { assert(s.available >= amount, 'Insufficient available chips'); s.available -= amount; }
function advance(r: Round): void {
  while (r.active < r.hands.length && r.hands[r.active].status !== 'active') r.active++;
  if (r.active >= r.hands.length) r.phase = 'dealer';
}
export function check(s: State): void {
  assert(s.physicalUndealt >= 0 && s.hiddenSlots >= 0, 'Negative card count');
  assert(s.available >= 0 && s.bankroll >= 0, 'Negative bankroll');
  for (const rank of RANKS) assert(s.unseen[rank] >= 0 && s.unseen[rank] <= s.initial[rank], 'Invalid rank count');
  assert(total(s.unseen) === s.physicalUndealt + s.hiddenSlots, 'Unseen/physical card accounting mismatch');
  assert(s.bankroll - s.available === (s.round?.hands.reduce((n, h) => n + h.stake, 0) ?? 0), 'Stake ledger mismatch');
}
/** Apply an actual observed input, never an engine recommendation. Input state is untouched on error. */
export function apply(state: State, event: Event, rules: Rules = PRACTICE_RULES): State {
  const s: State = structuredClone(state);
  const r = s.round;
  switch (event.type) {
    case 'OPEN': {
      assert(!r, 'Finish current round first');
      known(s, event.player, true); known(s, event.dealer, true);
      hidden(s); hidden(s); // player second and dealer hole, already dealt face down
      s.round = { dealer: [event.dealer], dealerHole: 'hidden', hands: [{ cards: [event.player], stake: 0, status: 'active', doubled: false, split: false, needsCard: false }], active: 0, initialBet: 0, phase: 'bet' };
      break;
    }
    case 'BET':
      assert(r?.phase === 'bet' && rules.bets.includes(event.amount), 'Illegal bet');
      commit(s, event.amount); r.initialBet = event.amount; r.hands[0].stake = event.amount; r.phase = 'second'; break;
    case 'SECOND':
      assert(r?.phase === 'second' && s.hiddenSlots > 0, 'No hidden player second card');
      known(s, event.rank, false); s.hiddenSlots--; r.hands[0].cards.push(event.rank);
      if (handTotal(r.hands[0].cards).total === 21) { r.hands[0].status = 'locked'; r.phase = 'dealer'; }
      else r.phase = 'play';
      break;
    case 'ACTION': {
      assert(r?.phase === 'play', 'No player action due');
      const h = r.hands[r.active]; assert(h?.status === 'active' && !h.needsCard, 'Enter the pending card');
      switch (event.action) {
        case 'HIT': h.needsCard = true; break;
        case 'STAND': h.status = 'stood'; r.active++; advance(r); break;
        case 'DOUBLE':
          assert(h.cards.length === 2 && (!h.split || rules.doubleAfterSplit), 'Double unavailable');
          commit(s, h.stake); h.stake *= 2; h.doubled = true; h.needsCard = true; break;
        case 'SPLIT': {
          assert(h.cards.length === 2 && h.cards[0] === h.cards[1] && r.hands.length < rules.maxSplitHands, 'Split unavailable');
          commit(s, h.stake);
          const second = h.cards.pop()!; h.split = true; h.needsCard = true;
          r.hands.splice(r.active + 1, 0, { cards: [second], stake: h.stake, status: 'active', doubled: false, split: true, needsCard: true });
          break;
        }
      }
      break;
    }
    case 'DRAW': {
      assert(r?.phase === 'play', 'No player draw due');
      const h = r.hands[r.active]; assert(h?.status === 'active' && h.needsCard, 'No pending draw');
      known(s, event.rank, true); h.cards.push(event.rank); h.needsCard = false;
      const v = handTotal(h.cards).total;
      if (v > 21) h.status = 'bust';
      else if (h.doubled || (rules.splitAcesOneCard && h.split && h.cards[0] === 'A')) h.status = 'locked';
      if (h.status !== 'active') { r.active++; advance(r); }
      break;
    }
    case 'HOLE':
      assert(r?.phase === 'dealer' && r.dealerHole === 'hidden' && s.hiddenSlots > 0, 'No dealer hole reveal due');
      if (event.rank === null) { r.dealerHole = 'unrevealed'; }
      else { known(s, event.rank, false); s.hiddenSlots--; r.dealer.push(event.rank); r.dealerHole = 'revealed'; }
      r.phase = 'settle'; break;
    case 'DEALER_DRAW':
      assert(r?.phase === 'settle' && r.dealerHole === 'revealed', 'Dealer hole not revealed');
      { const { total: v, soft } = handTotal(r.dealer);
        assert(v < 17 || (v === 17 && soft && !rules.dealerStandsSoft17), 'Dealer must stand'); }
      known(s, event.rank, true); r.dealer.push(event.rank); break;
    case 'SETTLE': {
      assert(r?.phase === 'settle', 'Round not ready to settle');
      const dealer = handTotal(r.dealer).total;
      const dealerNatural = r.dealer.length === 2 && dealer === 21;
      if (r.dealerHole === 'unrevealed') assert(r.hands.every(h => h.status === 'bust'), 'Dealer card needed to settle live hand');
      else assert(dealer >= 17 || s.physicalUndealt === 0, 'Dealer must finish drawing');
      for (const h of r.hands) {
        const player = handTotal(h.cards).total;
        const natural = !h.split && h.cards.length === 2 && player === 21;
        let returned = 0;
        if (h.status !== 'bust') {
          if (natural && !dealerNatural) returned = h.stake * (1 + rules.naturalNetPayout);
          else if (dealerNatural && !natural) returned = 0;
          else if (player > dealer || dealer > 21) returned = h.stake * 2;
          else if (player === dealer) returned = h.stake;
        }
        assert(Number.isSafeInteger(returned), 'Fractional payout: rule needs chip units/rounding');
        s.available += returned;
      }
      s.bankroll = s.available; s.round = null; break;
    }
  }
  s.history.push(event); check(s); return s;
}
/** Replay is the canonical correction path: replace/remove events then rebuild all dependent state. */
export function replay(events: readonly Event[], bankroll = 3000, initial = freshCounts(), rules: Rules = PRACTICE_RULES): State {
  return events.reduce((state, event) => apply(state, event, rules), newMatch(bankroll, initial));
}
