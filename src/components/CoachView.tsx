/**
 * COACH – the side engine that tracks our games and says what better decisions were worth.
 *
 * Three sections:
 *  a. Record            – W–L–T and averages from the real results tracker (localStorage).
 *  b. My games, analysed – every recorded finished game with three numbers next to my score: what the
 *                          original Optimal-8 baseline scores on the SAME deck (engine line), the most anyone could
 *                          have scored knowing the deck (foresight), and what my deviations were worth.
 *  c. Practice on the side – challenger engines vs the original Optimal-8 baseline on identical fresh decks, paired,
 *                          accumulating in a ledger; and the challengers replaying my own recorded decks.
 *
 * Nothing here runs on the input path: no work starts until a button is pressed, every job runs in a
 * worker (except the exact-endgame oracle, a few seconds on this thread, clearly labelled), and the
 * worker is terminated on Cancel or when the view unmounts. Analyses and the ledger persist in localStorage.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePreset } from '../hooks/presetStore';
import { gameStore } from '../hooks/gameStore';
import type { ReplayRecord } from '../replay/schema';
import { loadResults, outcomeOf, summariseResults, type RealGame } from '../hooks/realResults';
import { CHALLENGERS } from '../config/challengers';
import { runDeckReplay, runForesight, runPractice, type RunHandle } from '../workers/workerPool';
import { oracleCheck } from '../engine/replayOracle';
import { deckOfReplay } from '../coach/replayDeck';
import { deviationsOf } from '../coach/deviations';
import { analysisFor, loadCoach, saveCoach, summariseCoach, upsertAnalysis, type CoachAnalysis } from '../coach/coachStore';
import {
  EMPTY_LEDGER,
  PRACTICE_SEED,
  addDeckReplay,
  addPracticeResult,
  entryOf,
  leaderOf,
  loadLedger,
  saveLedger,
  verdictOf,
  withEntry,
  type PracticeLedger,
} from '../coach/practiceLedger';
import type { ChallengerId, ChallengerInfo, ForesightBudget } from '../coach/types';

/** Coach jobs remain frozen to the original benchmark policy; the live default uses the maze model. */
const COACH_BASELINE_LABEL = 'Original Optimal-8';

/**
 * Foresight budgets. The exact DP needs ~4M states on an easy deck and up to ~50M (≈ 560 MB) on a hard one, so the
 * first pass uses a budget a phone can afford and reports a lower bound when it runs out; "Search deeper" re-runs
 * only the foresight with a desktop-sized budget.
 */
const DEEP_FORESIGHT_BUDGET: ForesightBudget = { maxStates: 60_000_000, maxMs: 300_000 };
/** ~16 bytes per state: 6M states ≈ 100 MB (any phone), 24M ≈ 400 MB (a desktop or a phone with ≥ 4 GB reported). */
function defaultForesightBudget(): ForesightBudget {
  const mem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  const roomy = mem === undefined ? typeof window !== 'undefined' && window.innerWidth >= 900 : mem >= 4;
  return roomy ? { maxStates: 24_000_000, maxMs: 120_000 } : { maxStates: 6_000_000, maxMs: 90_000 };
}
const FORESIGHT_BUDGET: ForesightBudget = defaultForesightBudget();
const ORACLE_BUDGET_MS = 3000;
/** A real result counts as the same game when its score matches and it was saved within this window of the game's end. */
const MATCH_WINDOW_MS = 2 * 60 * 60 * 1000;
const BATCH_SIZES = [25, 50, 100] as const;

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${f0(Math.abs(x))}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function whenLabel(rec: ReplayRecord): string {
  const at = rec.endedAt ?? rec.startedAt ?? rec.savedAt;
  if (at === null) return 'date unknown';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return 'date unknown';
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

/** Finished Triumph games only: a 21 Blitz record (environment.preset 'blitz') has wilds and other awards – not this coach's game. */
const isFinished = (rec: ReplayRecord) => (rec.outcome === 'DECK_COMPLETE' || rec.outcome === 'OUT_OF_LIVES') && (rec.environment.preset ?? 'triumph') !== 'blitz';

/** Finished games, real ones first, newest first inside each group (the list arrives newest first). */
export function orderForCoach(records: readonly ReplayRecord[]): ReplayRecord[] {
  const finished = records.filter(isFinished);
  return [...finished.filter((r) => r.source === 'real'), ...finished.filter((r) => r.source !== 'real')];
}

/** The real result that is this game: same score, saved within two hours of the game's end (the closest one). */
export function matchRealResult(rec: ReplayRecord, results: readonly RealGame[]): RealGame | null {
  if (rec.endedAt === null) return null;
  let best: RealGame | null = null;
  let bestGap = Infinity;
  for (const r of results) {
    if (r.score !== rec.summary.finalScore) continue;
    const at = Date.parse(r.at);
    if (!Number.isFinite(at)) continue;
    const gap = Math.abs(at - rec.endedAt);
    if (gap <= MATCH_WINDOW_MS && gap < bestGap) {
      best = r;
      bestGap = gap;
    }
  }
  return best;
}

class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

interface Busy {
  readonly kind: 'analyse' | 'analyseAll' | 'practice' | 'replayDecks';
  readonly label: string;
  readonly done: number;
  readonly total: number;
  /** The game being analysed (to mark its row). */
  readonly gameId: string | null;
}

export function CoachView({ onBack }: { onBack: () => void }) {
  const preset = usePreset();
  const [records, setRecords] = useState<readonly ReplayRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [results] = useState<RealGame[]>(() => {
    const s = storage();
    return s ? loadResults(s) : [];
  });
  const [analyses, setAnalyses] = useState<CoachAnalysis[]>(() => {
    const s = storage();
    return s ? loadCoach(s) : [];
  });
  const [ledger, setLedger] = useState<PracticeLedger>(() => {
    const s = storage();
    return s ? loadLedger(s) : EMPTY_LEDGER;
  });
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [challenger, setChallenger] = useState<ChallengerId>(CHALLENGERS[0]?.id ?? 'optimal7');
  const [batch, setBatch] = useState<(typeof BATCH_SIZES)[number]>(50);
  const [confirmReset, setConfirmReset] = useState(false);

  // The latest values for the async flows (state closures go stale across awaits).
  const analysesRef = useRef(analyses);
  const ledgerRef = useRef(ledger);
  const handleRef = useRef<RunHandle<unknown> | null>(null);
  const cancelledRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    cancelledRef.current = false;
    let alive = true;
    gameStore.history.list().then(
      (list) => {
        if (!alive) return;
        setRecords(list);
        setLoadError(null);
      },
      (e: unknown) => {
        if (!alive) return;
        setRecords([]);
        setLoadError(`History could not be read: ${message(e)}`);
      },
    );
    return () => {
      alive = false;
      aliveRef.current = false;
      // Leaving the view ends any job: a worker must never keep the CPU busy while the player is back at the table.
      cancelledRef.current = true;
      handleRef.current?.cancel();
      handleRef.current = null;
    };
  }, []);

  const persistAnalyses = (next: CoachAnalysis[]) => {
    analysesRef.current = next;
    if (aliveRef.current) setAnalyses(next);
    const s = storage();
    if (s && !saveCoach(s, next)) setError('The analysis could not be saved (storage full or blocked) – it is shown but will not survive a reload.');
  };
  const persistLedger = (next: PracticeLedger) => {
    ledgerRef.current = next;
    if (aliveRef.current) setLedger(next);
    const s = storage();
    if (s && !saveLedger(s, next)) setError('The ledger could not be saved (storage full or blocked).');
  };

  /** Await one worker job; the handle is kept so Cancel / unmount can terminate it. */
  const track = async <T,>(handle: RunHandle<T>): Promise<T> => {
    if (cancelledRef.current) {
      handle.cancel();
      throw new Cancelled();
    }
    handleRef.current = handle;
    try {
      const value = await handle.promise;
      if (cancelledRef.current) throw new Cancelled();
      return value;
    } catch (e: unknown) {
      if (cancelledRef.current) throw new Cancelled();
      throw e;
    } finally {
      if (handleRef.current === handle) handleRef.current = null;
    }
  };

  const progress = (patch: Partial<Busy>) => {
    if (aliveRef.current) setBusy((b) => (b ? { ...b, ...patch } : b));
  };

  const finish = (e: unknown) => {
    if (!aliveRef.current) return;
    setBusy(null);
    if (e instanceof Cancelled) setNote('Stopped. Whatever finished before that is kept.');
    else if (e !== null) setError(message(e));
  };

  const cancel = () => {
    cancelledRef.current = true;
    handleRef.current?.cancel();
    handleRef.current = null;
  };

  /** Engine line, then foresight, then the exact endgame oracle; stored as one analysis. */
  const analyseRecord = async (rec: ReplayRecord, count: { done: number; total: number } | null): Promise<void> => {
    const { deck, complete } = deckOfReplay(rec);
    if (deck.length === 0) throw new Error(`Game ${rec.gameId} has no cards to analyse.`);
    const prefix = count ? `${count.done + 1} of ${count.total} · ` : '';
    const who = `${f0(rec.summary.finalScore)} · ${whenLabel(rec)}`;
    progress({ gameId: rec.gameId, label: `${prefix}${who} · ${COACH_BASELINE_LABEL} plays the deck…`, done: count ? count.done : 0, total: count ? count.total : 1 });
    const engineLine = await track(runDeckReplay({ engine: 'optimal', deck }));
    progress({ label: `${prefix}${who} · perfect-foresight search (up to ${Math.round(FORESIGHT_BUDGET.maxMs / 1000)} s)…` });
    const foresight = await track(runForesight(deck, FORESIGHT_BUDGET));
    progress({ label: `${prefix}${who} · exact check of the last cards…` });
    let exactEndgameLoss: number | null = null;
    try {
      const oc = oracleCheck(rec.moves, { maxCards: 10, budgetMs: ORACLE_BUDGET_MS });
      exactEndgameLoss = oc.analysed > 0 ? oc.lossActual : null;
    } catch {
      exactEndgameLoss = null;
    }
    const dev = deviationsOf(rec);
    const analysis: CoachAnalysis = {
      gameId: rec.gameId,
      analysedAt: Date.now(),
      cardsKnown: deck.length,
      complete,
      myScore: rec.summary.finalScore,
      engineLine,
      foresight,
      deviations: { count: dev.count, estimatedCost: dev.estimatedCost, unknownCosts: dev.unknownCosts },
      exactEndgameLoss,
    };
    persistAnalyses(upsertAnalysis(analysesRef.current, analysis));
  };

  const start = (kind: Busy['kind'], label: string, total: number) => {
    cancelledRef.current = false;
    setError(null);
    setNote(null);
    setBusy({ kind, label, done: 0, total, gameId: null });
  };

  const analyseOne = (rec: ReplayRecord) => {
    if (busy) return;
    start('analyse', 'Starting…', 1);
    analyseRecord(rec, null).then(() => finish(null), finish);
  };

  /** Re-run only the perfect-foresight search with the desktop budget; everything else in the analysis is kept. */
  const deepenForesight = (rec: ReplayRecord) => {
    if (busy) return;
    const existing = analysisFor(analysesRef.current, rec.gameId);
    if (!existing) return;
    const { deck } = deckOfReplay(rec);
    start('analyse', `${f0(rec.summary.finalScore)} · ${whenLabel(rec)} · deeper foresight search (up to ${Math.round(DEEP_FORESIGHT_BUDGET.maxMs / 1000)} s, needs a desktop's memory)…`, 1);
    setBusy((b) => (b ? { ...b, gameId: rec.gameId } : b));
    track(runForesight(deck, DEEP_FORESIGHT_BUDGET))
      .then((foresight) => {
        persistAnalyses(upsertAnalysis(analysesRef.current, { ...existing, foresight, analysedAt: Date.now() }));
        finish(null);
      }, finish);
  };

  const analyseAll = (list: readonly ReplayRecord[]) => {
    if (busy || list.length === 0) return;
    start('analyseAll', `Analysing ${list.length} ${plural(list.length, 'game', 'games')}…`, list.length);
    (async () => {
      for (let i = 0; i < list.length; i++) {
        if (cancelledRef.current) throw new Cancelled();
        await analyseRecord(list[i]!, { done: i, total: list.length });
        progress({ done: i + 1 });
      }
    })().then(() => finish(null), finish);
  };

  const runPracticeBatch = (id: ChallengerId, games: number) => {
    if (busy) return;
    const info = CHALLENGERS.find((c) => c.id === id);
    const entry = entryOf(ledgerRef.current, 'practice', id);
    start('practice', `${info?.label ?? id} vs ${COACH_BASELINE_LABEL} · ${games} fresh decks…`, games);
    const job = { engineA: id, engineB: 'optimal' as const, seed: PRACTICE_SEED, startIndex: entry.nextStartIndex, games };
    track(runPractice(job, (done, total) => progress({ done, total })))
      .then((result) => {
        persistLedger(withEntry(ledgerRef.current, 'practice', id, addPracticeResult(entryOf(ledgerRef.current, 'practice', id), result)));
        finish(null);
      }, finish);
  };

  const replayMyDecks = (id: ChallengerId) => {
    if (busy || records === null) return;
    const info = CHALLENGERS.find((c) => c.id === id);
    const done = new Set(entryOf(ledgerRef.current, 'myDecks', id).replayedGameIds);
    const todo = analysesRef.current.filter((a) => a.engineLine !== null && a.complete && !done.has(a.gameId)).map((a) => ({ a, rec: records.find((r) => r.gameId === a.gameId) ?? null }));
    const runnable = todo.filter((t): t is { a: CoachAnalysis; rec: ReplayRecord } => t.rec !== null);
    if (runnable.length === 0) {
      setNote(todo.length > 0 ? 'The analysed decks are no longer in History, so they cannot be replayed.' : 'Every analysed complete deck has already been replayed with this challenger. Analyse more games first.');
      return;
    }
    start('replayDecks', `${info?.label ?? id} replays my decks…`, runnable.length);
    (async () => {
      for (let i = 0; i < runnable.length; i++) {
        const { a, rec } = runnable[i]!;
        progress({ done: i, gameId: a.gameId, label: `${i + 1} of ${runnable.length} · ${info?.label ?? id} plays ${f0(a.myScore)} · ${whenLabel(rec)}…` });
        const line = await track(runDeckReplay({ engine: id, deck: deckOfReplay(rec).deck }));
        const engine = a.engineLine!;
        persistLedger(
          withEntry(
            ledgerRef.current,
            'myDecks',
            id,
            addDeckReplay(entryOf(ledgerRef.current, 'myDecks', id), a.gameId, {
              challenger: line.score,
              engine: engine.score,
              perfectChallenger: line.perfect,
              perfectEngine: engine.perfect,
              bustsChallenger: line.busts,
              bustsEngine: engine.busts,
            }),
          ),
        );
        progress({ done: i + 1 });
      }
    })().then(() => finish(null), finish);
  };

  const resetLedger = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    persistLedger(EMPTY_LEDGER);
    setNote('Ledger reset. The next practice batch starts again at deck 1,000,000 – the same decks as before, which is fine for a fresh comparison.');
  };

  // ------------------------------------------------------------------ derived
  const stats = useMemo(() => summariseResults(results), [results]);
  const last10 = useMemo(() => results.filter((g) => g.opponent !== null).slice(-10), [results]);
  const ordered = useMemo(() => orderForCoach(records ?? []), [records]);
  const unanalysed = useMemo(() => ordered.filter((r) => analysisFor(analyses, r.gameId) === null && deckOfReplay(r).deck.length > 0), [ordered, analyses]);
  const summary = useMemo(() => summariseCoach(analyses.filter((a) => ordered.some((r) => r.gameId === a.gameId))), [analyses, ordered]);
  const challengerInfo: ChallengerInfo | undefined = CHALLENGERS.find((c) => c.id === challenger);
  const practiceVerdict = verdictOf(entryOf(ledger, 'practice', challenger), challengerInfo?.label ?? challenger, COACH_BASELINE_LABEL);
  const myDecksVerdict = verdictOf(entryOf(ledger, 'myDecks', challenger), challengerInfo?.label ?? challenger, COACH_BASELINE_LABEL);
  const practiceLeader = leaderOf(ledger.practice);
  const replayable = analyses.filter((a) => a.engineLine !== null && a.complete && !entryOf(ledger, 'myDecks', challenger).replayedGameIds.includes(a.gameId)).length;

  return (
    <div className="lab coach">
      {preset.game !== 'triumph' && (
        <p className="lab__hint">
          The Coach analyses Triumph 21 games with the Triumph engine. 21 Blitz games (wild Jacks, Blitz awards) are not analysed here yet – their replays are in History.
        </p>
      )}
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Play
        </button>
        <h2>Coach</h2>
        <span className="lab__sub">what better play was worth · runs only when you press a button</span>
      </div>

      {busy && (
        <div className="lab__card coach__busy">
          <div className="lab__progress">
            <div className="lab__bar" style={{ transform: `scaleX(${busy.total > 0 ? Math.min(1, busy.done / busy.total) : 0})` }} />
            <span>
              <i className="coach__spin" aria-hidden="true" /> {busy.label}
              {busy.total > 1 && ` (${busy.done}/${busy.total})`}
            </span>
          </div>
          <div className="lab__actions">
            <button type="button" className="btn btn--sm" onClick={cancel}>
              Cancel
            </button>
            <span className="lab__hint">Cancelling terminates the worker; finished results are kept.</span>
          </div>
        </div>
      )}
      {error && <p className="lab__error">{error}</p>}
      {note && <p className="lab__hint">{note}</p>}
      {loadError && <p className="lab__error">{loadError}</p>}

      {/* a. Record */}
      <section className="lab__card">
        <h3>Record</h3>
        {stats.n === 0 ? (
          <p className="lab__hint">No real results saved yet – record a game from the game-over sheet or in Results.</p>
        ) : (
          <>
            <table className="lab__table hist__stats">
              <tbody>
                <tr>
                  <td>W–L–T</td>
                  <td>
                    {stats.wins}–{stats.losses}–{stats.ties} <small>({stats.withOpp} of {stats.n} games have an opponent score)</small>
                  </td>
                </tr>
                <tr>
                  <td>Win rate</td>
                  <td>{stats.winRate === null ? '—' : pct(stats.winRate)}</td>
                </tr>
                <tr>
                  <td>My average</td>
                  <td>
                    {f0(stats.mean)} <small>(n = {stats.n})</small>
                  </td>
                </tr>
                <tr>
                  <td>Opponent average</td>
                  <td>
                    {stats.oppMean === null ? '—' : f0(stats.oppMean)}
                    {stats.avgMargin !== null && <small> · margin {signed(stats.avgMargin)}</small>}
                  </td>
                </tr>
                <tr>
                  <td>Last 10</td>
                  <td>
                    {last10.length === 0 ? (
                      '—'
                    ) : (
                      <>
                        <span className="coach__trend">
                          {last10.map((g) => {
                            const o = outcomeOf(g);
                            return (
                              <b key={g.id} className={o === 'WIN' ? 'is-win' : o === 'LOSS' ? 'is-loss' : ''}>
                                {o === 'WIN' ? 'W' : o === 'LOSS' ? 'L' : 'T'}
                              </b>
                            );
                          })}
                        </span>
                        <small>
                          {' '}
                          {stats.roll10WinRate === null ? '' : `${pct(stats.roll10WinRate)} won`}
                          {stats.roll10 !== null && ` · avg ${f0(stats.roll10)}`}
                        </small>
                      </>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="lab__hint">From the Results tracker (what you typed in after each real game). Oldest to newest, left to right.</p>
          </>
        )}
      </section>

      {/* b. My games, analysed */}
      <section className="lab__card">
        <h3>My games, analysed</h3>
        <p className="lab__hint">
          For each recorded finished game: the <b>engine line</b> is what {COACH_BASELINE_LABEL} scores when it plays the very same deck; the{' '}
          <b>foresight</b> ceiling is the most anyone could have scored knowing every card in advance; <b>deviations</b> are the cards where you did not
          play the recommendation, with the engine&rsquo;s own estimate of what that cost. A game that ended on the third bust is analysed over the cards it saw.
        </p>
        {records === null ? (
          <p className="lab__hint">Reading saved games…</p>
        ) : ordered.length === 0 ? (
          <p className="lab__hint">No finished games in History yet. Play one – it is saved automatically – then come back and press Analyse.</p>
        ) : (
          <>
            <div className="lab__actions">
              <button type="button" className="btn btn--sm btn--primary" disabled={busy !== null || unanalysed.length === 0} onClick={() => analyseAll(unanalysed)}>
                {unanalysed.length === 0 ? 'Everything is analysed' : `Analyse all unanalysed (${unanalysed.length})`}
              </button>
              <span className="lab__hint">
                One game at a time: an engine replay, then up to {Math.round(FORESIGHT_BUDGET.maxMs / 1000)} s of foresight search in a worker, then a few seconds of exact
                endgame check.
              </span>
            </div>
            <div className="lab__tablewrap">
              <table className="lab__table coach__table">
                <thead>
                  <tr>
                    <th>Game</th>
                    <th>Mine</th>
                    <th>Result</th>
                    <th>Engine line</th>
                    <th>Foresight</th>
                    <th>Deviations</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {ordered.map((rec) => {
                    const a = analysisFor(analyses, rec.gameId);
                    const real = matchRealResult(rec, results);
                    const outcome = real ? outcomeOf(real) : null;
                    const running = busy?.gameId === rec.gameId;
                    const dev = a ? a.deviations : deviationsOf(rec);
                    const cards = deckOfReplay(rec).deck.length;
                    return (
                      <tr key={rec.gameId} className={running ? 'is-running' : ''}>
                        <td>
                          <span className="hist__game">
                            <small>{whenLabel(rec)}</small>
                            <small>
                              {rec.source}
                              {rec.outcome === 'OUT_OF_LIVES' ? ` · out of lives · over the ${cards} cards seen` : ''}
                            </small>
                          </span>
                        </td>
                        <td>
                          <b>{f0(rec.summary.finalScore)}</b>
                        </td>
                        <td>
                          {real ? (
                            <span className={outcome === 'WIN' ? 'is-win' : outcome === 'LOSS' ? 'is-loss' : ''} title="Matched to a saved real result by score and time (within 2 hours)">
                              {outcome === 'WIN' ? 'W' : outcome === 'LOSS' ? 'L' : outcome === 'TIE' ? 'T' : '—'}
                              {real.opponent !== null && <small> vs {f0(real.opponent)}</small>}
                              <small> · by score+time</small>
                            </span>
                          ) : (
                            <small>no matching result</small>
                          )}
                        </td>
                        <td>
                          {a?.engineLine ? (
                            <>
                              {f0(a.engineLine.score)} <Delta value={a.engineLine.score - a.myScore} />
                              {a.exactEndgameLoss !== null && a.exactEndgameLoss > 0 && <small> · exact last-10 loss {f0(a.exactEndgameLoss)}</small>}
                            </>
                          ) : (
                            <small>—</small>
                          )}
                        </td>
                        <td>
                          {a?.foresight ? (
                            <>
                              {a.foresight.complete ? '' : '≥ '}
                              {f0(a.foresight.score)} <Delta value={a.foresight.score - a.myScore} />
                              {!a.foresight.complete && (
                                <small>
                                  {' '}
                                  · budget ran out, lower bound{' '}
                                  <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => deepenForesight(rec)}>
                                    Search deeper
                                  </button>
                                </small>
                              )}
                            </>
                          ) : (
                            <small>—</small>
                          )}
                        </td>
                        <td>
                          {dev.count === 0 ? (
                            <small>none</small>
                          ) : (
                            <>
                              {dev.count}
                              <small>
                                {' '}
                                · est. {signed(-dev.estimatedCost)}
                                {dev.unknownCosts > 0 && ` (${dev.unknownCosts} unknown)`}
                              </small>
                            </>
                          )}
                        </td>
                        <td>
                          <button type="button" className="btn btn--sm" disabled={busy !== null || cards === 0} onClick={() => analyseOne(rec)}>
                            {running ? 'Analysing…' : a ? 'Re-analyse' : 'Analyse'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {summary.n > 0 && (
          <div className="coach__summary">
            <h4>
              Over {summary.n} analysed {plural(summary.n, 'game', 'games')}
              {summary.partialDecks > 0 && <small> · {summary.partialDecks} over a partial deck</small>}
            </h4>
            <ul className="coach__lines">
              {summary.meanLeftOnTable !== null && (
                <li>
                  On average you left <b>{f0(summary.meanLeftOnTable)}</b> points on the table vs perfect foresight ({f0(summary.meanMineVsForesight ?? 0)} vs{' '}
                  {f0(summary.meanForesight ?? 0)}, n = {summary.withForesight}
                  {summary.foresightIncomplete > 0 && `, ${summary.foresightIncomplete} lower ${plural(summary.foresightIncomplete, 'bound', 'bounds')}`}).
                </li>
              )}
              {summary.meanCostOfDeviating !== null && (
                <li>
                  The engine itself would have scored <b>{f0(summary.meanEngine ?? 0)}</b> on your decks against your {f0(summary.meanMineVsEngine ?? 0)}: deviating from it cost{' '}
                  <b>{signed(summary.meanCostOfDeviating)}</b> per game (n = {summary.withEngine}). You matched or beat its line in {summary.mineAtLeastEngine} and it beat
                  you in {summary.engineBeatMine}.
                </li>
              )}
              {summary.meanEngineGap !== null && (
                <li>
                  The engine&rsquo;s own gap to perfect foresight is <b>{f0(summary.meanEngineGap)}</b> per game (n = {summary.withBoth}) – the part no player can close without
                  seeing the future.
                </li>
              )}
              <li>
                {summary.deviationCount} {plural(summary.deviationCount, 'deviation', 'deviations')} in total, worth about <b>{signed(-summary.deviationCost)}</b> by the engine&rsquo;s
                own estimates at the time{summary.deviationUnknown > 0 && ` (${summary.deviationUnknown} with no estimate)`}.
              </li>
            </ul>
            {summary.withForesight > 0 && <Buckets title="Left on the table (foresight − mine)" buckets={summary.leftOnTableBuckets} />}
            {summary.withEngine > 0 && <Buckets title="Cost of deviating (engine line − mine)" buckets={summary.costBuckets} />}
          </div>
        )}
      </section>

      {/* c. Practice on the side */}
      <section className="lab__card">
        <h3>Practice on the side</h3>
        <p className="lab__hint">
          A challenger and {COACH_BASELINE_LABEL} play the SAME fresh decks in a worker; the ledger keeps the paired difference and never replays a deck. Nothing here
          changes what the engine recommends at the table.
        </p>
        <div className="lab__form">
          <label>
            Challenger
            <select value={challenger} onChange={(e) => setChallenger(e.target.value as ChallengerId)} disabled={busy !== null}>
              {CHALLENGERS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} · ×{c.costFactor} cost
                </option>
              ))}
            </select>
          </label>
          <label>
            Decks
            <select value={batch} onChange={(e) => setBatch(Number(e.target.value) as (typeof BATCH_SIZES)[number])} disabled={busy !== null}>
              {BATCH_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        {challengerInfo && (
          <p className="lab__hint">
            <b>{challengerInfo.label}</b>: {challengerInfo.description} Roughly ×{challengerInfo.costFactor} the compute of {COACH_BASELINE_LABEL}.
          </p>
        )}
        <div className="lab__actions">
          <button type="button" className="btn btn--sm btn--primary" disabled={busy !== null} onClick={() => runPracticeBatch(challenger, batch)}>
            Run {batch} practice decks
          </button>
          <button type="button" className="btn btn--sm" disabled={busy !== null || replayable === 0} onClick={() => replayMyDecks(challenger)}>
            Replay my decks with the challenger{replayable > 0 ? ` (${replayable})` : ''}
          </button>
          <button type="button" className={`btn btn--sm${confirmReset ? ' hist__confirm' : ''}`} disabled={busy !== null} onClick={resetLedger} onBlur={() => setConfirmReset(false)}>
            {confirmReset ? 'Confirm reset' : 'Reset ledger'}
          </button>
        </div>

        <table className="lab__table hist__stats">
          <tbody>
            <tr>
              <td>Fresh decks</td>
              <td>
                {practiceVerdict.sentence}
                {practiceVerdict.games > 0 && (
                  <small>
                    {' '}
                    · means {f0(practiceVerdict.meanChallenger ?? 0)} vs {f0(practiceVerdict.meanEngine ?? 0)} · next deck index{' '}
                    {entryOf(ledger, 'practice', challenger).nextStartIndex.toLocaleString('en-US')}
                  </small>
                )}
              </td>
            </tr>
            <tr>
              <td>My decks</td>
              <td>
                {myDecksVerdict.games === 0 ? (
                  <small>Not replayed yet – analyse complete games above, then press &ldquo;Replay my decks&rdquo;.</small>
                ) : (
                  <>
                    {myDecksVerdict.sentence}
                    <small>
                      {' '}
                      · means {f0(myDecksVerdict.meanChallenger ?? 0)} vs {f0(myDecksVerdict.meanEngine ?? 0)} on the decks you actually played
                    </small>
                  </>
                )}
              </td>
            </tr>
          </tbody>
        </table>

        <h4>All challengers</h4>
        <ul className="coach__lines">
          {CHALLENGERS.map((c) => {
            const v = verdictOf(entryOf(ledger, 'practice', c.id), c.label, COACH_BASELINE_LABEL);
            return (
              <li key={c.id}>
                <b>{c.label}</b>: {v.sentence}
              </li>
            );
          })}
        </ul>
        <p className="lab__hint">
          {practiceLeader
            ? (practiceLeader.verdict.meanDiff ?? 0) > 0
              ? `Best challenger on fresh decks: ${CHALLENGERS.find((c) => c.id === practiceLeader.id)?.label ?? practiceLeader.id} at ${signed(practiceLeader.verdict.meanDiff ?? 0)} per deck vs ${COACH_BASELINE_LABEL}${practiceLeader.verdict.decisive ? ' (decisive – it is provably ahead)' : ' (not yet decisive – a lead inside its interval is noise until the interval shrinks)'}.`
              : `No challenger is ahead of ${COACH_BASELINE_LABEL} yet; the closest is ${CHALLENGERS.find((c) => c.id === practiceLeader.id)?.label ?? practiceLeader.id} at ${signed(practiceLeader.verdict.meanDiff ?? 0)} per deck${practiceLeader.verdict.decisive ? ' (decisive – it is provably behind)' : ' (not yet decisive)'}.`
            : 'No practice decks yet – no leader.'}
        </p>
      </section>
    </div>
  );
}

function Delta({ value }: { value: number }) {
  return <small className={`coach__delta${value > 0 ? ' is-up' : value < 0 ? ' is-down' : ''}`}>({signed(value)})</small>;
}

function Buckets({ title, buckets }: { title: string; buckets: readonly { label: string; count: number }[] }) {
  const total = buckets.reduce((a, b) => a + b.count, 0);
  if (total === 0) return null;
  return (
    <div className="coach__buckets">
      <small>{title}</small>
      <div>
        {buckets.map((b) => (
          <span key={b.label} title={`${b.count} of ${total}`}>
            <b>{b.label}</b>
            <i style={{ width: `${(b.count / total) * 100}%` }} />
            <small>{b.count}</small>
          </span>
        ))}
      </div>
    </div>
  );
}
