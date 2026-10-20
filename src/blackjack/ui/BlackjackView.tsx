/**
 * BLACKJACK ARENA – the guided screen. One prompt at a time, one recommendation, big rank buttons.
 *
 *   your first card → dealer card → BET (recommended; entering your second card places it, or change it first) →
 *   ACTION shown (the next card follows it: the card you get after a hit / double / split, the dealer's hole card
 *   after a stand; tap an action only to play differently; DEALER HAS BLACKJACK is a side button while the dealer
 *   shows an Ace or a ten and nothing has been played) → dealer draws → settlement → your first card deals the next
 *   hand. Numbers only; no confirmation key anywhere →
 *   next hand (same shoe) … finish match.
 *
 * Model internals stay in the Advanced panel. Nothing here computes probabilities: the store asks the engine and this
 * file only shows the answer that belongs to the current position.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BJ_RANKS, KEY_HINT, PAD_RANKS, bjRankIndex, displayRank, keyToBjRank, pickTenRank, unseenTenValue, type BjRank, type BjRankIndex } from '../cards';
import { poolSize, unseenAces, unseenTens } from '../count';
import { handTotal } from '../hand';
import { ARENA_RULES, RULE_FIELDS, normaliseRules, type BlackjackRules, type RuleStatus } from '../rules';
import { allBusted, cannotContinue, deadUnknown, dealerNaturalAllowed, describeEvent, legalActions, replayEvents, type BjEvent, type MatchState, type PlayerHand, type Round } from '../match';
import { explainBet, explainDecision, recommendedStake, type Explanation } from '../recommend';
import type { Action } from '../engine';
import { blackjackStore, useBlackjack, type BjSnapshot, type RecState, type SavedMatch } from '../store';
import { press } from '../../components/press';
import { downloadFile } from '../../lib/download';
import './blackjack.css';

type Panel = null | 'advanced' | 'rules' | 'reconcile' | 'matches' | 'replay';

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const signed = (x: number) => (x > 0 ? `+${f0(x)}` : x < 0 ? `−${f0(-x)}` : '0');
const f3 = (x: number) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(3);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

const CARD_PHASES = new Set<MatchState['phase']>(['deal', 'upcard', 'first', 'second', 'card', 'hole', 'hole-natural', 'dealer']);

/**
 * A rank key or button does something in this state: a card phase, the bet (places the stake), an action (follows
 * the recommended play) or a settled hand (deals the next).
 */
function acceptsRank(s: MatchState): boolean {
  return CARD_PHASES.has(s.phase) || s.phase === 'bet' || s.phase === 'action' || (s.phase === 'settled' && cannotContinue(s) === null);
}

// ---------------------------------------------------------------------------------------------------------------
// the view
// ---------------------------------------------------------------------------------------------------------------

export const BlackjackView = memo(function BlackjackView({ onBack }: { onBack: () => void }) {
  const snap = useBlackjack();
  const store = blackjackStore();
  const [panel, setPanel] = useState<Panel>(null);
  const [identify, setIdentify] = useState(false);
  const [picked, setPicked] = useState<{ sig: string; stake: number } | null>(null);
  /** A card entered while a recommendation (bet or action) was still being computed: applied as soon as it arrives. */
  const [queued, setQueued] = useState<BjRankIndex | null>(null);
  const [replayDoc, setReplayDoc] = useState<{ title: string; events: readonly BjEvent[] } | null>(null);
  const snapRef = useRef(snap);
  snapRef.current = snap;

  const state = snap.state;
  const rec = snap.rec;

  useEffect(() => {
    if (!snap.error) return;
    const id = setTimeout(() => store.dismissError(), 2600);
    return () => clearTimeout(id);
  }, [snap.error, store]);

  const selectedStake = useMemo(() => {
    if (!state || state.phase !== 'bet') return null;
    if (picked && picked.sig === rec.signature) return picked.stake;
    return rec.bet ? recommendedStake(rec.bet, state.bankroll, state.rules).stake : null;
  }, [state, picked, rec.signature, rec.bet]);
  const stakeRef = useRef(selectedStake);
  stakeRef.current = selectedStake;

  /** Play `action`, then give `rank` to whatever the table asks for next (the card received, or the dealer's hole card). */
  const follow = useCallback(
    (action: Action, rank: BjRankIndex) => {
      if (!store.dispatch({ type: 'ACTION', action })) return;
      const next = store.getSnapshot().state;
      if (!next) return;
      if (next.phase === 'card') store.dispatch({ type: 'CARD', rank });
      else if (next.phase === 'hole') store.dispatch({ type: 'HOLE_CARD', rank });
      else if (next.phase === 'action') setQueued(rank); // the next split hand gets its own recommendation first
    },
    [store],
  );

  useEffect(() => {
    if (queued === null || !state) return;
    if (state.phase === 'bet') {
      if (selectedStake === null) return;
      setQueued(null);
      if (store.dispatch({ type: 'BET', stake: selectedStake })) store.dispatch({ type: 'SECOND_CARD', rank: queued });
    } else if (state.phase === 'action') {
      if (!rec.decision) return;
      setQueued(null);
      follow(rec.decision.best, queued);
    } else setQueued(null);
  }, [queued, state, selectedStake, rec.decision, store, follow]);

  const enterRank = useCallback(
    (rank: BjRank) => {
      const live = store.getSnapshot();
      const s = live.state;
      if (!s) return;
      const r = rank === '10' ? pickTenRank(s.count.unseen) : bjRankIndex(rank);
      if (identify) {
        if (store.dispatch({ type: 'SEEN_ELSEWHERE', rank: r })) setIdentify(false);
        return;
      }
      switch (s.phase) {
        case 'deal':
        case 'first':
          return void store.dispatch({ type: 'FIRST_CARD', rank: r });
        case 'upcard':
          return void store.dispatch({ type: 'UPCARD', rank: r });
        case 'bet': {
          // the card places the stake shown (recommended or picked); before the recommendation is in, it waits
          const stake = stakeRef.current;
          if (stake === null) return void setQueued(r);
          if (store.dispatch({ type: 'BET', stake })) store.dispatch({ type: 'SECOND_CARD', rank: r });
          return;
        }
        case 'settled':
          if (cannotContinue(s) !== null) return;
          if (store.dispatch({ type: 'NEXT_HAND' })) store.dispatch({ type: 'FIRST_CARD', rank: r });
          return;
        case 'action': {
          // the card follows the recommended play; before the recommendation is in, it waits
          const best = live.rec.decision?.best ?? null;
          if (best === null) return void setQueued(r);
          return follow(best, r);
        }
        case 'second':
          return void store.dispatch({ type: 'SECOND_CARD', rank: r });
        case 'card':
          return void store.dispatch({ type: 'CARD', rank: r });
        case 'hole':
        case 'hole-natural':
          return void store.dispatch({ type: 'HOLE_CARD', rank: r });
        case 'dealer':
          return void store.dispatch({ type: 'DEALER_CARD', rank: r });
        default:
          return;
      }
    },
    [identify, store, follow],
  );


  const act = useCallback((action: Action) => void store.dispatch({ type: 'ACTION', action }), [store]);

  // keyboard: ranks (1 = A, 2–9, 0 = any ten), H/S/D/P only to play differently, B = dealer has blackjack,
  // N = hole card not revealed, Backspace/U = undo, Esc = close. No confirmation key: the next card entered places
  // the shown stake, follows the shown action, and after a settled hand deals the next one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.repeat) return;
      const s = snapRef.current.state;
      if (e.key === 'Escape') {
        if (panel) setPanel(null);
        else if (identify) setIdentify(false);
        return;
      }
      if (panel && panel !== 'advanced') return;
      if (!s) return;
      const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.key === 'Backspace' || lower === 'u') {
        e.preventDefault();
        return store.undo();
      }
      const rank = keyToBjRank(e.key);
      if (rank && (acceptsRank(s) || identify)) {
        e.preventDefault();
        return enterRank(rank);
      }
      if (s.phase === 'action') {
        const map: Record<string, Action> = { h: 'HIT', s: 'STAND', d: 'DOUBLE', p: 'SPLIT' };
        const a = map[lower];
        if (a) {
          e.preventDefault();
          return act(a);
        }
      }
      if (lower === 'b' && dealerNaturalAllowed(s)) {
        e.preventDefault();
        return void store.dispatch({ type: 'PEEK', natural: true });
      }
      if (s.phase === 'hole' && lower === 'n' && s.round && allBusted(s.round)) {
        e.preventDefault();
        return void store.dispatch({ type: 'HOLE_NOT_REVEALED' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, identify, store, enterRank, act]);

  const exportCurrent = () => {
    const doc = store.document();
    if (doc) downloadFile(`blackjack-arena-${doc.id}.json`, JSON.stringify(doc, null, 2), 'application/json');
  };

  if (!state) {
    return (
      <div className="page bj">
        <Head onBack={onBack} />
        <section className="bj-start">
          <h3>Blackjack Arena · analysis & practice</h3>
          <p>
            Manual companion for a single-deck blackjack match: enter the cards as you see them, get the stake and the play with the highest expected chips from the exact remaining deck. Nothing is read from or sent to the game – you type every card. Live
            competitive use would need the operator&apos;s authorisation.
          </p>
          <div className="bj-row">
            <button type="button" className="btn btn--primary" onClick={() => store.newMatch()}>
              New match · {f0(snap.rules.startingBankroll)} chips
            </button>
            <button type="button" className="btn" onClick={() => setPanel('rules')}>
              Rules ({RULE_FIELDS.filter((f) => f.status !== 'observed').length} assumptions)
            </button>
            <button type="button" className="btn" onClick={() => setPanel('matches')}>
              Saved matches ({snap.matches.length})
            </button>
          </div>
        </section>
        {panel === 'rules' && <RulesSheet rules={snap.rules} onClose={() => setPanel(null)} onSave={(r) => store.setRules(r)} onStart={(r) => store.newMatch(r)} />}
        {panel === 'matches' && <MatchesSheet snap={snap} onClose={() => setPanel(null)} onReplay={(d) => (setReplayDoc(d), setPanel('replay'))} />}
        {panel === 'replay' && replayDoc && <ReplaySheet doc={replayDoc} onClose={() => setPanel(null)} />}
      </div>
    );
  }

  const round = state.round;
  const stop = state.phase === 'settled' ? cannotContinue(state) : null;
  const expl = explanationFor(rec);
  const lastEvent = snap.events[snap.events.length - 1];

  return (
    <div className="page bj">
      <Head onBack={onBack} />
      <section className="bj-stats" aria-label="Match status">
        <Stat label="Chips" value={f0(state.bankroll)} big />
        <Stat label="In play" value={state.committed > 0 ? f0(state.committed) : '—'} />
        <Stat label="Cards left" value={String(state.count.undealt)} warn={state.count.undealt <= state.rules.lastHandWarningCards} />
        <Stat label="Aces · tens left" value={`${unseenAces(state.count)} · ${unseenTens(state.count)}`} />
        <Stat label="Hand" value={round ? `#${round.index}` : `#${state.history.length + 1}`} />
        <Clock startedAt={state.startedAt} seconds={state.rules.timerSeconds} />
      </section>

      {round && <Table round={round} phase={state.phase} />}

      <section className={`bj-rec${rec.pending ? ' is-pending' : ''}`} aria-live="polite">
        <Prompt state={state} rec={rec} expl={expl} identify={identify} selectedStake={selectedStake} queued={queued} onPick={(stake) => setPicked({ sig: rec.signature ?? '', stake })} onAct={act} store={store} stop={stop} />
        {snap.error && <div className="bj-error">{snap.error.message}</div>}
      </section>

      {(acceptsRank(state) || identify) && <Pad unseen={state.count.unseen} onRank={enterRank} />}

      <section className="bj-controls">
        <button type="button" className="btn btn--sm" disabled={!store.canUndo()} onClick={() => store.undo()} title={lastEvent ? `Undo: ${describeEvent(lastEvent, displayRank)}` : ''}>
          ↶ Undo{lastEvent && snap.events.length > 1 ? <small> {describeEvent(lastEvent, displayRank)}</small> : null}
        </button>
        <button type="button" className={`btn btn--sm${panel === 'advanced' ? ' is-on' : ''}`} onClick={() => setPanel(panel === 'advanced' ? null : 'advanced')}>
          Advanced
        </button>
        <button type="button" className={`btn btn--sm${state.lastHand ? ' is-on' : ''}`} onClick={() => store.dispatch({ type: 'LAST_HAND', on: !state.lastHand })} title="The game announced the last hand – finish after this one">
          Last hand
        </button>
        <button type="button" className="btn btn--sm" onClick={() => setPanel('reconcile')}>
          Counters
        </button>
        <button type="button" className="btn btn--sm" onClick={() => setPanel('rules')}>
          Rules
        </button>
        <button type="button" className="btn btn--sm" onClick={() => setPanel('matches')}>
          Matches
        </button>
        <button type="button" className="btn btn--sm" onClick={exportCurrent}>
          Export
        </button>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            setReplayDoc({ title: 'Current match', events: snap.events });
            setPanel('replay');
          }}
        >
          Replay
        </button>
        {state.phase !== 'finished' && (
          <button type="button" className="btn btn--sm bj-danger" onClick={() => confirm('Finish the match now? The end penalty is applied and the match is saved.') && store.dispatch({ type: 'FINISH' })}>
            Finish match
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={() => (state.phase === 'finished' || state.events <= 1 || confirm('Start a new match? The current one is saved to Matches.')) && store.newMatch()}>
          New match
        </button>
      </section>

      {!snap.storageOk && <p className="bj-note bj-warn">Saving to browser storage failed – use Export to keep this match.</p>}
      {panel === 'advanced' && <Advanced state={state} rec={rec} />}
      {panel === 'rules' && <RulesSheet rules={snap.rules} current={state.rules} onClose={() => setPanel(null)} onSave={(r) => store.setRules(r)} onStart={(r) => (store.newMatch(r), setPanel(null))} />}
      {panel === 'reconcile' && <ReconcileSheet state={state} identify={identify} onIdentify={() => (setIdentify(true), setPanel(null))} onClose={() => setPanel(null)} onBurn={(n) => store.dispatch({ type: 'BURN', n })} />}
      {panel === 'matches' && <MatchesSheet snap={snap} onClose={() => setPanel(null)} onReplay={(d) => (setReplayDoc(d), setPanel('replay'))} />}
      {panel === 'replay' && replayDoc && <ReplaySheet doc={replayDoc} onClose={() => setPanel(null)} />}
    </div>
  );
});

function Head({ onBack }: { onBack: () => void }) {
  return (
    <div className="lab__head bj-head">
      <button type="button" className="btn btn--sm" onClick={onBack}>
        ← Menu
      </button>
      <h2>Blackjack Arena</h2>
      <span className="lab__sub">manual analysis · provisional rule profile</span>
    </div>
  );
}

function Stat({ label, value, big, warn }: { label: string; value: string; big?: boolean; warn?: boolean }) {
  return (
    <div className={`bj-stat${big ? ' is-big' : ''}${warn ? ' is-warn' : ''}`}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

function Clock({ startedAt, seconds }: { startedAt: number | null; seconds: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (startedAt === null) return <Stat label="Clock" value="—" />;
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const show = seconds !== null ? Math.max(seconds - elapsed, 0) : elapsed;
  const mm = Math.floor(show / 60);
  const ss = show % 60;
  return <Stat label={seconds !== null ? 'Time left' : 'Elapsed'} value={`${mm}:${ss.toString().padStart(2, '0')}`} warn={seconds !== null && show <= 30} />;
}

// ---------------------------------------------------------------------------------------------------------------
// table
// ---------------------------------------------------------------------------------------------------------------

function Card({ rank, hidden }: { rank?: BjRankIndex; hidden?: boolean }) {
  return <span className={`bj-card${hidden ? ' is-hidden' : ''}`}>{hidden ? '?' : rank !== undefined ? displayRank(rank) : ''}</span>;
}

function totalLabel(cards: readonly BjRankIndex[]): string {
  if (cards.length === 0) return '';
  const t = handTotal(cards);
  if (t.bust) return `${t.total} BUST`;
  return t.soft && t.total !== 21 ? `soft ${t.total}` : String(t.total);
}

function outcomeLabel(h: PlayerHand): string {
  switch (h.outcome) {
    case 'win':
      return 'WIN';
    case 'lose':
      return 'LOSE';
    case 'push':
      return 'PUSH';
    case 'natural':
      return 'BLACKJACK';
    case 'bust':
      return 'BUST';
    case 'dealer-natural':
      return 'DEALER BJ';
    default:
      return '';
  }
}

export function Table({ round, phase }: { round: Round; phase: MatchState['phase'] }) {
  const dealerHidden = round.settled ? 0 : Math.max(0, 2 - round.dealer.length); // hole card, plus the upcard before it is entered
  const dealerCards = round.dealer;
  const showDealerTotal = dealerCards.length >= 2 || round.settled;
  return (
    <section className="bj-table" aria-label="Table">
      <div className="bj-seat">
        <span className="bj-seat__who">Dealer</span>
        <div className="bj-cards">
          {dealerCards.map((c, i) => (
            <Card key={i} rank={c} />
          ))}
          {Array.from({ length: dealerHidden }, (_, i) => (
            <Card key={`hidden${i}`} hidden />
          ))}
          {round.holeUnknown && <span className="bj-tag">not revealed</span>}
        </div>
        <span className="bj-seat__total">{showDealerTotal && !round.holeUnknown ? (round.dealerNatural ? 'BLACKJACK' : totalLabel(dealerCards)) : round.dealerChecked === true ? 'no blackjack' : ''}</span>
      </div>
      {round.hands.map((h, i) => {
        const active = i === round.active && !round.settled && (phase === 'action' || phase === 'card');
        return (
          <div key={i} className={`bj-seat bj-seat--you${active ? ' is-active' : ''}${h.done && !round.settled ? ' is-done' : ''}`}>
            <span className="bj-seat__who">
              {round.hands.length > 1 ? `Hand ${i + 1}` : 'You'}
              {h.split ? <small> split</small> : null}
            </span>
            <div className="bj-cards">
              {h.cards.map((c, k) => (
                <Card key={k} rank={c} />
              ))}
              {phase === 'bet' || phase === 'first' || phase === 'upcard' ? <Card hidden /> : null}
            </div>
            <span className="bj-seat__total">
              {h.natural ? 'BLACKJACK' : totalLabel(h.cards)}
              {h.stake > 0 && <small> · {f0(h.stake * (h.doubled ? 2 : 1))}{h.doubled ? ' (doubled)' : ''}</small>}
              {round.settled && h.outcome && (
                <b className={`bj-outcome ${h.net! > 0 ? 'is-win' : h.net! < 0 ? 'is-lose' : ''}`}>
                  {outcomeLabel(h)} {signed(h.net!)}
                </b>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// prompt + recommendation
// ---------------------------------------------------------------------------------------------------------------

function explanationFor(rec: RecState): Explanation | null {
  if (!rec.request) return null;
  if (rec.request.kind === 'bet' && rec.bet) return explainBet(rec.bet, rec.request);
  if (rec.request.kind === 'decision' && rec.decision) return explainDecision(rec.decision, rec.request);
  return null;
}

function Prompt(p: { state: MatchState; rec: RecState; expl: Explanation | null; identify: boolean; selectedStake: number | null; queued: BjRankIndex | null; onPick: (s: number) => void; onAct: (a: Action) => void; store: ReturnType<typeof blackjackStore>; stop: string | null }) {
  const { state: s, rec, expl } = p;
  const r = s.round;
  if (p.identify)
    return (
      <Ask title="WHICH CARD WAS IT?" sub="Tap the rank of the earlier unknown card you now know · Esc to cancel" />
    );
  switch (s.phase) {
    case 'deal':
      return <Ask title="YOUR FIRST CARD?" sub={s.history.length === 0 ? 'Your first card starts the hand (the dealer’s card comes next)' : `Same shoe · ${s.count.undealt} cards left · your first card deals the next hand`} />;
    case 'upcard':
      return <Ask title="DEALER'S CARD?" sub="The dealer’s face-up card (your second card and the hole card are dealt face down)" />;
    case 'first':
      return <Ask title="YOUR FIRST CARD?" sub="Your face-up card (your second card and the hole card are dealt face down)" />;
    case 'bet':
      return (
        <div className="bj-main">
          <div className="bj-headline">{rec.pending && !expl ? 'CALCULATING…' : expl?.headline ?? (rec.error ? 'ENGINE ERROR' : 'BET?')}</div>
          <div className="bj-reason">{expl?.reason ?? rec.error ?? 'Exact value of every second card and continuation'}</div>
          <Warnings expl={expl} />
          <div className="bj-note">
            {p.queued !== null
              ? `Second card ${displayRank(p.queued)} entered – it goes in with the stake as soon as the recommendation is ready`
              : p.selectedStake !== null
                ? `Your next card places ${f0(p.selectedStake)} · tap another stake first to change it`
                : 'Waiting for the recommendation – a card entered now is placed as soon as it arrives'}
          </div>
          <div className="bj-stakes" role="radiogroup" aria-label="Stake">
            {s.rules.betOptions.map((stake) => {
              const legal = stake <= s.bankroll;
              const isRec = rec.bet !== null && recommendedStake(rec.bet, s.bankroll, s.rules).stake === stake;
              return (
                <button key={stake} type="button" role="radio" aria-checked={p.selectedStake === stake} disabled={!legal} className={`bj-stake${p.selectedStake === stake ? ' is-on' : ''}${isRec ? ' is-rec' : ''}`} onClick={() => p.onPick(stake)}>
                  {f0(stake)}
                  {isRec && <small>recommended</small>}
                  {!legal && <small>not enough chips</small>}
                </button>
              );
            })}
          </div>
        </div>
      );
    case 'second':
      return <Ask title="YOUR SECOND CARD?" sub={`${f0(r?.stake ?? 0)} placed · reveal and enter your second card`} />;
    case 'hole-natural':
      return <Ask title="DEALER'S HOLE CARD?" sub="The card that completed the dealer's blackjack" />;
    case 'action': {
      const legal = legalActions(s);
      const best = rec.decision?.best ?? null;
      const h = r!.hands[r!.active]!;
      return (
        <div className="bj-main">
          <div className="bj-headline">{rec.pending && !expl ? 'CALCULATING…' : expl?.headline ?? (rec.error ? 'ENGINE ERROR' : 'YOUR ACTION?')}</div>
          <div className="bj-reason">
            {r!.hands.length > 1 ? `Hand ${r!.active + 1} of ${r!.hands.length} · ` : ''}
            {expl?.reason ?? rec.error ?? `${totalLabel(h.cards)} vs ${displayRank(r!.up!)}`}
          </div>
          <Warnings expl={expl} />
          <div className="bj-note">
            {p.queued !== null
              ? `Card ${displayRank(p.queued)} entered – it follows the recommendation as soon as it is ready`
              : best === null
                ? 'Waiting for the recommendation – a card entered now follows it as soon as it arrives'
                : best === 'STAND'
                  ? 'Enter the dealer’s hole card · tap an action to play differently'
                  : `Enter the card you get · tap an action to play differently`}
          </div>
          <div className="bj-actions">
            {(['HIT', 'STAND', 'DOUBLE', 'SPLIT'] as const).map((a) => {
              const ok = legal.includes(a);
              if (!ok && (a === 'DOUBLE' || a === 'SPLIT')) return null;
              return (
                <button key={a} type="button" disabled={!ok} className={`bj-action${best === a ? ' is-rec' : ''}`} onClick={() => p.onAct(a)}>
                  {a}
                  <small>{a[0]}</small>
                </button>
              );
            })}
            <DealerBlackjack state={s} store={p.store} />
          </div>
        </div>
      );
    }
    case 'card': {
      const h = r!.hands[r!.active]!;
      const what = r!.awaiting === 'double' ? 'YOUR DOUBLE CARD?' : r!.awaiting === 'split' ? `SECOND CARD FOR HAND ${r!.active + 1}?` : 'YOUR CARD?';
      return <Ask title={what} sub={r!.awaiting === 'split' && h.cards[0] === 0 && s.rules.splitAcesOneCard ? 'Split aces take one card and lock' : `Now ${totalLabel(h.cards)}`} />;
    }
    case 'hole':
      return (
        <div className="bj-main">
          <div className="bj-headline">DEALER'S HOLE CARD?</div>
          <div className="bj-reason">{allBusted(r!) ? 'Every hand busted – enter the hole card if the dealer turned it, otherwise mark it not revealed' : r!.hands.some((h) => h.natural) ? 'Your blackjack is paid; enter the hole card as the dealer reveals it' : 'The dealer turns the hole card and plays out'}</div>
          {(allBusted(r!) || dealerNaturalAllowed(s)) && (
            <div className="bj-actions">
              {allBusted(r!) && (
                <button type="button" className="bj-action" onClick={() => p.store.dispatch({ type: 'HOLE_NOT_REVEALED' })}>
                  NOT REVEALED <small>N</small>
                </button>
              )}
              <DealerBlackjack state={s} store={p.store} />
            </div>
          )}
        </div>
      );
    case 'dealer':
      return <Ask title="DEALER DRAWS?" sub={`Dealer has ${totalLabel(r!.dealer)} · stands on ${s.rules.dealerHitsSoft17 ? 'hard 17' : 'all 17s'}`} />;
    case 'settled': {
      const net = r!.net ?? 0;
      return (
        <div className="bj-main">
          <div className={`bj-headline ${net > 0 ? 'is-win' : net < 0 ? 'is-lose' : ''}`}>{net > 0 ? `WON ${f0(net)}` : net < 0 ? `LOST ${f0(-net)}` : 'PUSH'}</div>
          <div className="bj-reason">
            Chips {f0(s.bankroll)} · {s.count.undealt} cards left{s.count.undealt <= s.rules.lastHandWarningCards ? ' · near the cut – the game may announce the last hand' : ''}
          </div>
          {p.stop === null && <div className="bj-note">Your next card deals the next hand</div>}
          <div className="bj-actions">
            <button type="button" className="bj-action" onClick={() => p.store.dispatch({ type: 'FINISH' })}>
              FINISH MATCH
            </button>
          </div>
          {p.stop && <div className="bj-note bj-warn">{p.stop}</div>}
        </div>
      );
    }
    case 'finished': {
      const e = s.end!;
      return (
        <div className="bj-main">
          <div className="bj-headline">FINAL {f0(e.score)}</div>
          <div className="bj-reason">
            {f0(e.bankroll)} chips − {f0(e.penalty)} penalty ({e.undealt} undealt, {s.rules.penaltyFreeCards} free) · {s.history.length} hands
            {e.incompleteHandRefund > 0 ? ` · ${f0(e.incompleteHandRefund)} of an unfinished hand returned (assumption)` : ''}
          </div>
          <div className="bj-actions">
            <button type="button" className="bj-action is-rec" onClick={() => p.store.newMatch()}>
              NEW MATCH
            </button>
          </div>
        </div>
      );
    }
  }
}

/** Side button: the dealer turned up a blackjack on the check (only while nothing has been played yet). */
function DealerBlackjack({ state, store }: { state: MatchState; store: ReturnType<typeof blackjackStore> }) {
  if (!dealerNaturalAllowed(state)) return null;
  return (
    <button type="button" className="bj-action bj-action--bad" onClick={() => store.dispatch({ type: 'PEEK', natural: true })} title="The dealer checked and has blackjack – the hand ends now">
      DEALER HAS BLACKJACK <small>B</small>
    </button>
  );
}

function Ask({ title, sub }: { title: string; sub: string }) {

  return (
    <div className="bj-main">
      <div className="bj-headline">{title}</div>
      <div className="bj-reason">{sub}</div>
    </div>
  );
}

function Warnings({ expl }: { expl: Explanation | null }) {
  if (!expl || expl.warnings.length === 0) return null;
  return (
    <ul className="bj-warnings">
      {expl.warnings.map((w, i) => (
        <li key={i}>⚠ {w}</li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// card pad
// ---------------------------------------------------------------------------------------------------------------

const Pad = memo(function Pad({ unseen, onRank }: { unseen: readonly number[]; onRank: (r: BjRank) => void }) {
  return (
    <section className="pad pad--bj" aria-label="Card rank">
      {PAD_RANKS.map((r, i) => {
        const left = r === '10' ? unseenTenValue(unseen) : (unseen[i] ?? 0);
        return (
          <button key={r} type="button" className={`card-btn${left === 0 ? ' is-empty' : ''}${r === '10' ? ' is-ten' : ''}`} aria-label={`${r} – ${left} unseen`} {...press(() => onRank(r))}>

            <span className="card-btn__label">{r}</span>
            <span className="card-btn__count">{left}</span>
            <span className="card-btn__hint" aria-hidden="true">
              [{KEY_HINT[r]}]
            </span>
          </button>
        );
      })}
    </section>
  );
});

// ---------------------------------------------------------------------------------------------------------------
// advanced panel
// ---------------------------------------------------------------------------------------------------------------

function Advanced({ state, rec }: { state: MatchState; rec: RecState }) {
  const req = rec.request;
  const stake = state.round?.hands[Math.max(state.round.active, 0)]?.stake ?? 0;
  return (
    <section className="bj-panel">
      <h3>Advanced · calculation</h3>
      {!req && <p className="bj-note">Nothing to calculate in this phase.</p>}
      {req?.kind === 'bet' && rec.bet && (
        <>
          <table className="lab__table">
            <thead>
              <tr>
                <th>Stake</th>
                <th>Extra stakes affordable</th>
                <th>EV / unit</th>
                <th>EV chips</th>
              </tr>
            </thead>
            <tbody>
              {rec.bet.stakes.map((s) => (
                <tr key={s.stake} className={s.stake === rec.bet!.best ? 'is-best' : ''}>
                  <td>{f0(s.stake)}</td>
                  <td>{s.legal ? s.extraUnits : 'not affordable'}</td>
                  <td>{s.legal ? f3(s.unitEv) : '—'}</td>
                  <td>{s.legal ? signed(s.ev) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="bj-note">
            P(natural) {pct(rec.bet.pNatural)} · under even-money naturals EV/unit {f3(rec.bet.unitEvEvenMoney)} → stake {rec.bet.bestEvenMoney ?? '—'}
            {rec.bet.unitEvOtherPeek !== null ? ` · under the other peek rule EV/unit ${f3(rec.bet.unitEvOtherPeek)} → stake ${rec.bet.bestOtherPeek ?? '—'}` : ''}
          </p>
          <table className="lab__table">
            <thead>
              <tr>
                <th>Your second card</th>
                <th>P</th>
                <th>EV / unit after it</th>
              </tr>
            </thead>
            <tbody>
              {rec.bet.bySecond.map((b) => (
                <tr key={b.group}>
                  <td>{b.group === 0 ? 'A' : b.group === 9 ? '10 / J / Q / K' : b.group + 1}</td>
                  <td>{pct(b.p)}</td>
                  <td>{f3(b.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {req?.kind === 'decision' && rec.decision && (
        <table className="lab__table">
          <thead>
            <tr>
              <th>Action</th>
              <th>EV / unit (whole round)</th>
              <th>EV chips</th>
              <th>Quality</th>
            </tr>
          </thead>
          <tbody>
            {[...rec.decision.actions]
              .sort((a, b) => b.ev - a.ev)
              .map((a) => (
                <tr key={a.action} className={a.action === rec.decision!.best ? 'is-best' : ''}>
                  <td>{a.action}</td>
                  <td>{f3(a.ev)}</td>
                  <td>{signed(a.ev * stake)}</td>
                  <td>
                    {a.quality}
                    {a.note ? ` – ${a.note}` : ''}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {req && (
        <p className="bj-note">
          {rec.pending ? 'calculating…' : `${rec.ms !== null ? rec.ms.toFixed(0) : '?'} ms`}
          {rec.bet ? ` · ${rec.bet.nodes.toLocaleString('en-US')} states` : rec.decision ? ` · ${rec.decision.nodes.toLocaleString('en-US')} states` : ''}
          {' · '}
          pool {poolSize(state.count)} unseen = {state.count.undealt} undealt + {state.count.unknownDealt} dealt-unknown · objective: expected net chips of this hand (match-aware lookahead not enabled – cut and timer rules unconfirmed)
        </p>
      )}
      <h4>Assumptions in play</h4>
      <ul className="bj-assume">
        {RULE_FIELDS.filter((f) => f.status !== 'observed').map((f) => (
          <li key={f.key}>
            <Badge status={f.status} /> {f.label} <small>— {f.impact}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Badge({ status }: { status: RuleStatus }) {
  return <span className={`bj-badge is-${status}`}>{status}</span>;
}

// ---------------------------------------------------------------------------------------------------------------
// sheets: rules, counters, matches, replay
// ---------------------------------------------------------------------------------------------------------------

function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className={`sheet bj-sheet${wide ? ' is-wide' : ''}`} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="menu__top">
          <strong>{title}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function RulesSheet({ rules, current, onClose, onSave, onStart }: { rules: BlackjackRules; current?: BlackjackRules; onClose: () => void; onSave: (r: BlackjackRules) => void; onStart: (r: BlackjackRules) => void }) {
  const [draft, setDraft] = useState<BlackjackRules>(rules);
  const set = (patch: Partial<BlackjackRules>) => setDraft(normaliseRules({ ...draft, ...patch }));
  const differs = current && JSON.stringify(current) !== JSON.stringify(draft);
  return (
    <Sheet title="Rule profile" onClose={onClose} wide>
      <p className="bj-note">
        Provisional profile of the Blackjack Arena table. <Badge status="observed" /> seen in the recorded match · <Badge status="tutorial" /> stated by the tutorial · <Badge status="assumed" /> a common default, unconfirmed. Changes apply to the <b>next</b> match
        {differs ? ' (the match in progress keeps the profile it started with)' : ''}.
      </p>
      <div className="bj-rules">
        {RULE_FIELDS.map((f) => (
          <div key={f.key} className="bj-rule">
            <div className="bj-rule__head">
              <Badge status={f.status} />
              <b>{f.label}</b>
            </div>
            <small>{f.evidence}</small>
            <RuleControl field={f.key} rules={draft} set={set} />
          </div>
        ))}
      </div>
      <div className="sheet__actions">
        <button type="button" className="btn" onClick={() => setDraft(ARENA_RULES)}>
          Reset to defaults
        </button>
        <button type="button" className="btn" onClick={() => (onSave(draft), onClose())}>
          Save for next match
        </button>
        <button type="button" className="btn btn--primary" onClick={() => (onSave(draft), onStart(draft))}>
          Start new match with these rules
        </button>
      </div>
    </Sheet>
  );
}

function RuleControl({ field, rules, set }: { field: keyof BlackjackRules; rules: BlackjackRules; set: (p: Partial<BlackjackRules>) => void }) {
  const v = rules[field];
  switch (field) {
    case 'dealerPeek':
      return (
        <select value={rules.dealerPeek} onChange={(e) => set({ dealerPeek: e.target.value as BlackjackRules['dealerPeek'] })}>
          <option value="peek">Dealer checks for blackjack (original stake lost)</option>
          <option value="none">No check – a dealer blackjack takes all stakes</option>
        </select>
      );
    case 'doubleOn':
      return (
        <select value={rules.doubleOn} onChange={(e) => set({ doubleOn: e.target.value as BlackjackRules['doubleOn'] })}>
          <option value="any2">Any two cards</option>
          <option value="9-11">Hard 9–11 only</option>
          <option value="10-11">Hard 10–11 only</option>
        </select>
      );
    case 'splitTens':
      return (
        <select value={rules.splitTens} onChange={(e) => set({ splitTens: e.target.value as BlackjackRules['splitTens'] })}>
          <option value="any-ten">Any two ten-value cards</option>
          <option value="same-rank">Same rank only</option>
        </select>
      );
    case 'betOptions':
      return <input type="text" value={rules.betOptions.join(', ')} onChange={(e) => set({ betOptions: e.target.value.split(/[\s,]+/).map(Number).filter((x) => Number.isInteger(x) && x > 0) })} />;
    case 'timerSeconds':
      return (
        <label className="bj-inline">
          seconds (blank = unknown) <input type="number" min={0} value={rules.timerSeconds ?? ''} onChange={(e) => set({ timerSeconds: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
      );
    case 'insurance':
    case 'surrender':
      return <small className="bj-muted">off (not implemented)</small>;
    default:
      if (typeof v === 'boolean') return <input type="checkbox" checked={v} onChange={(e) => set({ [field]: e.target.checked } as Partial<BlackjackRules>)} />;
      if (typeof v === 'number') return <input type="number" step={field === 'naturalPayout' ? 0.1 : 1} value={v} onChange={(e) => set({ [field]: Number(e.target.value) } as Partial<BlackjackRules>)} />;
      return null;
  }
}

function ReconcileSheet({ state, identify, onIdentify, onClose, onBurn }: { state: MatchState; identify: boolean; onIdentify: () => void; onClose: () => void; onBurn: (n: number) => boolean }) {
  const [deck, setDeck] = useState('');
  const [aces, setAces] = useState('');
  const [tens, setTens] = useState('');
  const [burn, setBurn] = useState(1);
  const diff = (shown: string, ours: number) => (shown === '' ? null : Number(shown) - ours);
  const dDeck = diff(deck, state.count.undealt);
  const dAces = diff(aces, unseenAces(state.count));
  const dTens = diff(tens, unseenTens(state.count));
  const dead = deadUnknown(state);
  const betweenHands = state.phase === 'deal' || state.phase === 'settled';

  return (
    <Sheet title="Counters & repair" onClose={onClose}>
      <p className="bj-note">The game shows three counters with different meanings: the deck counter drops on every deal, face down included; the ace and ten counters drop when a card&apos;s identity shows. Type what the game displays to check the app against it.</p>
      <table className="lab__table">
        <thead>
          <tr>
            <th>Counter</th>
            <th>App</th>
            <th>Game shows</th>
            <th>Δ</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Deck (undealt)</td>
            <td>{state.count.undealt}</td>
            <td>
              <input type="number" value={deck} onChange={(e) => setDeck(e.target.value)} />
            </td>
            <td className={dDeck ? 'is-bad' : ''}>{dDeck === null ? '' : dDeck === 0 ? '✓' : signed(dDeck)}</td>
          </tr>
          <tr>
            <td>Aces unseen</td>
            <td>{unseenAces(state.count)}</td>
            <td>
              <input type="number" value={aces} onChange={(e) => setAces(e.target.value)} />
            </td>
            <td className={dAces ? 'is-bad' : ''}>{dAces === null ? '' : dAces === 0 ? '✓' : signed(dAces)}</td>
          </tr>
          <tr>
            <td>Tens unseen</td>
            <td>{unseenTens(state.count)}</td>
            <td>
              <input type="number" value={tens} onChange={(e) => setTens(e.target.value)} />
            </td>
            <td className={dTens ? 'is-bad' : ''}>{dTens === null ? '' : dTens === 0 ? '✓' : signed(dTens)}</td>
          </tr>
        </tbody>
      </table>
      <p className="bj-note">
        Pool {poolSize(state.count)} unseen = {state.count.undealt} undealt + {state.count.unknownDealt} dealt-unknown ({dead} from earlier hands). By rank:{' '}
        {BJ_RANKS.map((r, i) => `${r}:${state.count.unseen[i]}`).join(' ')}
      </p>
      <div className="bj-row">
        <label className="bj-inline">
          <input type="number" min={1} max={52} value={burn} onChange={(e) => setBurn(Number(e.target.value))} /> card{burn === 1 ? '' : 's'} left the shoe unseen
        </label>
        <button type="button" className="btn btn--sm" disabled={!betweenHands} title={betweenHands ? '' : 'Only between hands'} onClick={() => onBurn(burn) && onClose()}>
          Mark burned
        </button>
        <button type="button" className="btn btn--sm" disabled={dead < 1 || identify} title={dead < 1 ? 'No unknown card from an earlier hand' : ''} onClick={onIdentify}>
          Identify an earlier unknown card
        </button>
      </div>
      <p className="bj-note">A card you entered wrongly is fixed with Undo (every later state is rebuilt).</p>
    </Sheet>
  );
}

function MatchesSheet({ snap, onClose, onReplay }: { snap: BjSnapshot; onClose: () => void; onReplay: (d: { title: string; events: readonly BjEvent[] }) => void }) {
  const store = blackjackStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const id = store.importDocument(JSON.parse(await f.text()));
      setMsg(id ? `Imported ${id}` : 'Not a Blackjack Arena match file (or it does not replay)');
    } catch {
      setMsg('Could not read the file');
    }
  };
  const exportOne = (m: SavedMatch) => downloadFile(`blackjack-arena-${m.id}.json`, JSON.stringify({ schema: m.schema, id: m.id, events: m.events }, null, 2), 'application/json');
  return (
    <Sheet title="Saved matches" onClose={onClose} wide>
      <div className="bj-row">
        <button type="button" className="btn btn--sm" onClick={() => fileRef.current?.click()}>
          Import match file
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
        {msg && <small>{msg}</small>}
      </div>
      {snap.matches.length === 0 && <p className="bj-note">No saved matches yet. A match is saved when you finish it or start a new one.</p>}
      <table className="lab__table">
        <thead>
          <tr>
            <th>Saved</th>
            <th>Hands</th>
            <th>Chips</th>
            <th>Score</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {snap.matches.map((m) => (
            <tr key={m.id}>
              <td>{m.savedAt ? new Date(m.savedAt).toLocaleString() : m.id}</td>
              <td>{m.hands}</td>
              <td>{f0(m.finalBankroll)}</td>
              <td>{m.finished ? f0(m.score ?? 0) : 'unfinished'}</td>
              <td className="bj-rowbtns">
                {!m.finished && (
                  <button type="button" className="btn btn--sm" onClick={() => (store.resume(m.id), onClose())}>
                    Resume
                  </button>
                )}
                <button type="button" className="btn btn--sm" onClick={() => onReplay({ title: `Match ${new Date(m.savedAt).toLocaleString()}`, events: m.events })}>
                  Replay
                </button>
                <button type="button" className="btn btn--sm" onClick={() => exportOne(m)}>
                  Export
                </button>
                <button type="button" className="btn btn--sm bj-danger" onClick={() => confirm('Delete this saved match?') && store.deleteMatch(m.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Sheet>
  );
}

function ReplaySheet({ doc, onClose }: { doc: { title: string; events: readonly BjEvent[] }; onClose: () => void }) {
  const [step, setStep] = useState(doc.events.length);
  const state = useMemo(() => {
    try {
      return replayEvents(doc.events.slice(0, Math.max(step, 1)));
    } catch {
      return null;
    }
  }, [doc.events, step]);
  return (
    <Sheet title={`Replay · ${doc.title}`} onClose={onClose} wide>
      <div className="bj-row">
        <button type="button" className="btn btn--sm" onClick={() => setStep((s) => Math.max(1, s - 1))}>
          ◀
        </button>
        <input type="range" min={1} max={doc.events.length} value={step} onChange={(e) => setStep(Number(e.target.value))} className="bj-range" />
        <button type="button" className="btn btn--sm" onClick={() => setStep((s) => Math.min(doc.events.length, s + 1))}>
          ▶
        </button>
        <small>
          {step}/{doc.events.length} · {describeEvent(doc.events[step - 1]!, displayRank)}
        </small>
      </div>
      {state && (
        <>
          <p className="bj-note">
            Chips {f0(state.bankroll)} · in play {f0(state.committed)} · {state.count.undealt} undealt · {poolSize(state.count)} unseen · phase {state.phase}
            {state.end ? ` · final ${f0(state.end.score)} (penalty ${f0(state.end.penalty)})` : ''}
          </p>
          {state.round && <Table round={state.round} phase={state.phase} />}
          {state.history.length > 0 && (
            <table className="lab__table">
              <thead>
                <tr>
                  <th>Hand</th>
                  <th>Dealer</th>
                  <th>You</th>
                  <th>Stake</th>
                  <th>Net</th>
                  <th>Chips</th>
                </tr>
              </thead>
              <tbody>
                {state.history.map((h) => (
                  <tr key={h.index}>
                    <td>#{h.index}</td>
                    <td>
                      {h.dealer.map(displayRank).join(' ')}
                      {h.holeUnknown ? ' ?' : ''}
                    </td>
                    <td>{h.hands.map((x) => `${x.cards.map(displayRank).join(' ')}${x.doubled ? ' ×2' : ''} ${outcomeLabel(x)}`).join(' | ')}</td>
                    <td>{f0(h.stake)}</td>
                    <td>{signed(h.net)}</td>
                    <td>{f0(h.bankrollAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Sheet>
  );
}
