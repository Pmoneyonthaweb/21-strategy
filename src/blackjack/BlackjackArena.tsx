import { useEffect, useMemo, useState } from 'react';
import { apply, handTotal, newMatch, PRACTICE_RULES, RANKS, replay, total, type Event, type Rank, type State } from './core';
import { singleHandEV } from './ev';
import { splitPairEV } from './splitEV';
import { recommendBet, type BetPolicy } from './betPolicy';

const STORAGE = 'blackjack-arena-research-v1';
function load(): State {
  try {
    const raw = localStorage.getItem(STORAGE);
    if (!raw) return newMatch();
    const saved = JSON.parse(raw) as { version: number; openingBankroll: number; events: Event[] };
    if (saved.version !== 1 || !Array.isArray(saved.events)) return newMatch();
    return replay(saved.events, saved.openingBankroll);
  } catch { return newMatch(); }
}

/** Manual research view. Its EV readout is only shown in the solver's supported state. */
export function BlackjackArena({ onBack }: { onBack: () => void }) {
  const [state, setState] = useState<State>(load);
  const [openingBankroll, setOpeningBankroll] = useState(3000);
  const [error, setError] = useState('');
  const [betPolicy, setBetPolicy] = useState<BetPolicy>('target4000');
  const [first, setFirst] = useState<Rank | null>(null);
  const [dealer, setDealer] = useState<Rank | null>(null);
  useEffect(() => {
    try { localStorage.setItem(STORAGE, JSON.stringify({ version: 1, openingBankroll, events: state.history })); }
    catch { /* manual flow remains usable if storage is disabled */ }
  }, [state, openingBankroll]);

  function submit(e: Event) {
    try { const next = apply(state, e); setState(next); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Invalid card or action'); }
  }
  function undo() {
    try { setState(replay(state.history.slice(0, -1), openingBankroll)); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Cannot undo event'); }
  }
  function restart() {
    if (!window.confirm('Start a new Blackjack Arena match? This clears the saved manual history.')) return;
    setState(newMatch()); setOpeningBankroll(3000); setFirst(null); setDealer(null); setError('');
  }
  const r = state.round;
  const active = r?.hands[r.active];
  const [calculation, calculationError] = useMemo(() => {
    if (r?.phase !== 'play' || r.hands.length !== 1 || !active || active.needsCard || state.hiddenSlots !== 1 || total(state.unseen) > 9 || active.split) return [null, null] as const;
    try {
      const values: Partial<Record<'STAND' | 'HIT' | 'DOUBLE' | 'SPLIT', number>> = singleHandEV(active.cards, r.dealer[0], state.unseen, { canDouble: active.cards.length === 2 && state.available >= active.stake, maxStates: 10_000 });
      // Split evaluation assumes both hands can still double. Hide the whole
      // comparison if that affordability assumption does not hold.
      if (active.cards.length === 2 && active.cards[0] === active.cards[1] && r.hands.length < PRACTICE_RULES.maxSplitHands && state.available >= 3 * active.stake) {
        values.SPLIT = splitPairEV(active.cards[0], r.dealer[0], state.unseen, { maxStates: 10_000 });
      } else if (active.cards.length === 2 && active.cards[0] === active.cards[1] && state.available >= active.stake) {
        return [null, 'Pair split EV needs a bankroll-aware calculation'] as const;
      }
      return [values, null] as const;
    } catch (e) { return [null, e instanceof Error ? e.message : 'Exact calculation unavailable'] as const; }
  }, [r, active, state]);
  const sorted = calculation ? Object.entries(calculation).sort((a, b) => b[1] - a[1]) : [];
  const prompt = !r ? 'Enter your first card' : r.phase === 'bet' ? 'Choose your actual bet' : r.phase === 'second' ? 'Reveal your second card' : r.phase === 'play' ? active?.needsCard ? 'Enter your next card' : 'Choose your actual action' : r.phase === 'dealer' ? 'Reveal the dealer hole card' : 'Enter dealer draws or settle';
  const cards = (callback: (rank: Rank) => void) => <div className="bj-ranks">{RANKS.map(rank => <button type="button" key={rank} onClick={() => callback(rank)}>{rank}</button>)}</div>;

  return <main className="bj-page">
    <header className="bj-header"><button type="button" onClick={onBack}>← 21 Strategy</button><strong>BLACKJACK ARENA · RESEARCH</strong><button type="button" onClick={restart}>New match</button></header>
    <p className="bj-note">Manual practice · one deck · provisional natural payout. Exact EV is shown only in supported small states. Match betting strategy and split decisions are still in development.</p>
    <div className="bj-summary"><span>Bankroll <b>{state.bankroll}</b></span><span>Available <b>{state.available}</b></span><span>Undealt <b>{state.physicalUndealt}</b></span><span>Unknown dealt <b>{state.hiddenSlots}</b></span></div>
    {r && <div className="bj-table"><div>Dealer: {r.dealer.join(' · ')} {r.dealerHole === 'hidden' ? '· ?' : r.dealerHole === 'unrevealed' ? '· unrevealed' : ''}</div>{r.hands.map((h, i) => <div key={i} className={i === r.active ? 'bj-active' : ''}>Hand {i + 1}: {h.cards.join(' · ')} · {handTotal(h.cards).total} {handTotal(h.cards).soft ? 'soft' : ''} · stake {h.stake} · {h.status}</div>)}</div>}
    <h2>{prompt}</h2>
    {!r && <><p>Your first card: {first ?? '—'}</p>{cards(setFirst)}<p>Dealer upcard: {dealer ?? '—'}</p>{cards(setDealer)}<button type="button" className="bj-primary" disabled={!first || !dealer} onClick={() => { if (first && dealer) { submit({ type: 'OPEN', player: first, dealer }); setFirst(null); setDealer(null); } }}>Record visible cards and hidden deals</button></>}
    {r?.phase === 'bet' && <>
      <label>Experimental bet objective: <select value={betPolicy} onChange={e => setBetPolicy(e.target.value as BetPolicy)}><option value="target4000">Finish at 4,000+</option><option value="target5000">Finish at 5,000+</option><option value="balanced">Balanced mean / 4,000+</option><option value="first-card">First-card expected score</option></select></label>
      <p className="bj-note">Suggested bet: <strong>{recommendBet(betPolicy, r.hands[0].cards[0], r.dealer[0], state.available, state.bankroll) || 'No affordable bet'}</strong>. Based on provisional match simulations. Confirm the amount you actually place.</p>
      <div className="bj-actions">{PRACTICE_RULES.bets.map(amount => <button type="button" key={amount} className={recommendBet(betPolicy, r.hands[0].cards[0], r.dealer[0], state.available, state.bankroll) === amount ? 'bj-selected' : ''} disabled={state.available < amount} onClick={() => submit({ type: 'BET', amount })}>{amount}</button>)}</div>
    </>}
    {r?.phase === 'second' && cards(rank => submit({ type: 'SECOND', rank }))}
    {r?.phase === 'play' && active && (active.needsCard ? cards(rank => submit({ type: 'DRAW', rank })) : <>
      {sorted.length > 0 && <div className="bj-recommend">Single-hand chip EV: <strong>{sorted[0][0]}</strong><small>{sorted.map(([a, value]) => `${a} ${value >= 0 ? '+' : ''}${value.toFixed(3)} per chip`).join(' · ')}</small></div>}
      {calculationError && <p className="bj-note">EV unavailable: {calculationError}</p>}
      <div className="bj-actions">
        <button type="button" onClick={() => submit({ type: 'ACTION', action: 'HIT' })}>Hit</button>
        <button type="button" onClick={() => submit({ type: 'ACTION', action: 'STAND' })}>Stand</button>
        <button type="button" disabled={active.cards.length !== 2 || state.available < active.stake || active.split && !PRACTICE_RULES.doubleAfterSplit} onClick={() => submit({ type: 'ACTION', action: 'DOUBLE' })}>Double</button>
        <button type="button" disabled={active.cards.length !== 2 || active.cards[0] !== active.cards[1] || state.available < active.stake || r.hands.length >= PRACTICE_RULES.maxSplitHands} onClick={() => submit({ type: 'ACTION', action: 'SPLIT' })}>Split</button>
      </div>
    </>)}
    {r?.phase === 'dealer' && <><p>Enter the dealer hole card when shown.</p>{cards(rank => submit({ type: 'HOLE', rank }))}<button type="button" disabled={!r.hands.every(h => h.status === 'bust')} onClick={() => submit({ type: 'HOLE', rank: null })}>Dealer hole card never shown</button></>}
    {r?.phase === 'settle' && <><p>Enter any dealer draw before settling.</p>{r.dealerHole === 'revealed' && cards(rank => submit({ type: 'DEALER_DRAW', rank }))}<button type="button" className="bj-primary" onClick={() => submit({ type: 'SETTLE' })}>Settle round</button></>}
    {error && <p className="bj-error" role="alert">{error}</p>}
    <footer><button type="button" disabled={!state.history.length} onClick={undo}>Undo last entry</button><small>History: {state.history.length} entries. Saved on this device.</small></footer>
  </main>;
}

