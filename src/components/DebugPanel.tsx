import { memo, useEffect, useRef, useState } from 'react';
import type { GameState, Recommendation } from '../types/game';
import { gameStore, type PerfStats } from '../hooks/gameStore';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { encodeMove } from '../engine/compactGame';
import { rankLabel } from '../engine/cards';
import type { RolloutResult } from '../engine/simulator';
import { runRollout, type RunHandle } from '../workers/workerPool';

const f0 = (n: number) => Math.round(n).toLocaleString('en-US');
const sign = (n: number) => (n >= 0 ? `+${f0(n)}` : `−${f0(-n)}`);

export interface DebugPanelProps {
  readonly rec: Recommendation | null;
  /** State BEFORE the recommended card was applied (for the deep check). */
  readonly stateBefore: GameState | null;
  readonly perf: PerfStats;
  readonly onClose: () => void;
}

export const DebugPanel = memo(function DebugPanel({ rec, stateBefore, perf, onClose }: DebugPanelProps) {
  const [open, setOpen] = useState<number | null>(0);
  const [deep, setDeep] = useState<{ status: 'idle' | 'running' | 'done' | 'error'; results?: RolloutResult[]; msg?: string }>({ status: 'idle' });
  const handle = useRef<RunHandle<RolloutResult[]> | null>(null);

  useEffect(() => {
    setDeep({ status: 'idle' });
    setOpen(0);
    handle.current?.cancel();
    handle.current = null;
  }, [rec]);
  useEffect(() => () => handle.current?.cancel(), []);

  const runDeep = () => {
    if (!rec || !stateBefore) return;
    const moves = rec.alternatives.map((a) => (a.move.type === 'HOLD_AND_PLAY' ? encodeMove(a.move.holdColumn, a.move.column) : encodeMove(-1, a.move.column)));
    setDeep({ status: 'running' });
    // Developer cross-check, NOT the production engine: each move is played out 4,000 times by the
    // V1 fast heuristic (built-in tuned weights). It measures how the move fares under V1 play.
    const h = runRollout(stateBefore, rec.incomingCard, moves, 4000, STRATEGY_WEIGHTS, 'fast');
    handle.current = h;
    h.promise.then(
      (results) => setDeep({ status: 'done', results }),
      (e: Error) => setDeep({ status: e.message === 'Cancelled' ? 'idle' : 'error', msg: e.message }),
    );
  };

  const best = rec?.alternatives[0]?.value ?? 0;
  return (
    <aside className="debug" aria-label="Developer panel">
      <div className="debug__head">
        <strong>DEBUG</strong>
        <span>
          Decision: <b>{perf.lastMs.toFixed(2)}ms</b> · avg {perf.avgMs.toFixed(2)} · worst {perf.worstMs.toFixed(2)} · frame {perf.lastFrameMs.toFixed(1)}ms · n={perf.count}
          {perf.fellBackCount > 0 && ` · fallbacks ${perf.fellBackCount}`}
          {perf.engineErrors > 0 && ` · ENGINE ERRORS ${perf.engineErrors}`}
          {` · pre-searched ${perf.ponderHits}/${perf.count}`}
          {(() => {
            const ps = gameStore.ponder.stats();
            return ps.available
              ? ` (worker: ${ps.results} results · last depth ${ps.lastDepth} · ${ps.completed ? `${Math.round(ps.totalPositionMs / ps.completed)} ms avg / ${Math.round(ps.maxPositionMs)} ms max per position` : 'running'})`
              : ps.errors > 0
                ? ' (worker OFF after an error)'
                : ' (worker not started)';
          })()}
        </span>
        <button type="button" onClick={() => gameStore.resetPerf()}>
          reset
        </button>
        <button type="button" onClick={onClose} aria-label="Close debug panel">
          ✕
        </button>
      </div>
      {!rec ? (
        <p className="debug__empty">Enter a card to see how every move was evaluated.</p>
      ) : (
        <>
          <div className="debug__meta">
            Card <b>{rankLabel(rec.incomingCard)}</b> · engine <b>{rec.search ? rec.search.engineLabel : rec.engine}</b>
            {rec.fellBack && (rec.search ? ' (search did not finish depth 1 – one-ply values)' : ' (engine error – built-in fast fallback answered)')} · confidence{' '}
            {(rec.confidence * 100).toFixed(0)}%
            {rec.search && (
              <span className="debug__search">
                {' '}
                · search depth <b>{rec.search.depth}</b>
                {rec.search.exact ? ' (exact)' : ''} · nodes <b>{rec.search.nodes.toLocaleString('en-US')}</b> · cache hit{' '}
                <b>{(rec.search.ttHitRate * 100).toFixed(0)}%</b> · leaf evals {rec.search.leafEvals.toLocaleString('en-US')} · time{' '}
                <b>{rec.search.timeMs.toFixed(1)}ms</b>
                {rec.search.timedOut ? ' (budget limit)' : ''}
                {rec.search.source ? ` · source ${rec.search.source}` : ''}
                {rec.search.tactical ? ' · tactical' : ''}
                {rec.search.extensions > 0 ? ` · ${rec.search.extensions} chain extensions` : ''} ·{' '}
                {rec.search.valueUnits === 'score' ? 'expected final score' : 'expected utility'}{' '}
                <b>{f0(rec.value)}</b> (est.)
              </span>
            )}
            <button
              type="button"
              className="debug__deep"
              disabled={deep.status === 'running' || !stateBefore}
              title="Plays every move out 4,000 times with the V1 fast heuristic (research baseline) – not with the Optimal engine"
              onClick={runDeep}
            >
              {deep.status === 'running' ? 'Simulating 4,000 × each (V1 rollouts)…' : 'V1 Monte-Carlo deep check'}
            </button>
          </div>
          <table className="debug__table">
            <thead>
              <tr>
                <th>Move</th>
                <th>{rec.search ? (rec.search.valueUnits === 'score' ? 'EV final (est.)' : 'EU (est.)') : 'Eval'}</th>
                <th>Δ</th>
                <th>Now</th>
                {deep.status === 'done' && <th>V1 MC mean</th>}
                {deep.status === 'done' && <th>V1 MC perfect</th>}
              </tr>
            </thead>
            <tbody>
              {rec.alternatives.map((a, i) => {
                const mc = deep.results?.[i];
                const mcBest = deep.results ? Math.max(...deep.results.map((r) => r.meanScore)) : 0;
                return (
                  <tr key={a.label} className={`${i === 0 ? 'is-best' : ''}${open === i ? ' is-open' : ''}`} onClick={() => setOpen(open === i ? null : i)}>
                    <td>
                      {a.label}
                      {i === 0 && ' ← BEST'}
                      {open === i && (
                        <ul className="debug__terms">
                          {a.terms.map((t) => (
                            <li key={t.key} className={t.value >= 0 ? 'pos' : 'neg'}>
                              <span>{sign(t.value)}</span> {t.label}
                            </li>
                          ))}
                          {a.chain && (
                            <li className="pos">
                              <span>chain</span> {a.chain.armedLanes} armed · {a.chain.scoringOuts}/{a.chain.cardsRemaining} outs ({a.chain.scoringRanks} ranks) · next{' '}
                              {(a.chain.pScoreNext * 100).toFixed(0)}% · 2-chain {(a.chain.pChain2 * 100).toFixed(0)}% · 3-chain {(a.chain.pChain3 * 100).toFixed(0)}% · no safe
                              column {(a.chain.pNoSafeColumn * 100).toFixed(1)}%
                            </li>
                          )}
                        </ul>
                      )}
                    </td>
                    <td>{f0(a.value)}</td>
                    <td>{i === 0 ? '' : sign(a.value - best)}</td>
                    <td>{a.outcome.busts ? 'BUST' : a.outcome.points ? `+${f0(a.outcome.points)}` : a.outcome.usesHold ? 'hold' : '·'}</td>
                    {mc && (
                      <td className={mc.meanScore === mcBest ? 'is-mcbest' : ''}>
                        {f0(mc.meanScore)} <small>±{f0(mc.ci95)}</small>
                      </td>
                    )}
                    {mc && <td>{(mc.perfectRate * 100).toFixed(1)}%</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rec.endgame && (
            <div className="debug__meta">
              <b>Exact endgame</b> · planning value of the rest <b>+{f0(rec.endgame.expectedRemaining)}</b> (expected points + 1,500 × P(final ≥ 9,000) while 9,000 is not yet banked) · plan for the next card:{' '}
              {rec.endgame.plan.map((row, i) => (
                <span key={row.rank}>
                  {i > 0 && ' · '}
                  {rankLabel(row.rank)}×{row.copies} → {row.move.type === 'HOLD_AND_PLAY' ? `HOLD C${row.move.holdColumn + 1} → C${row.move.column + 1}` : `C${row.move.column + 1}`}
                  {row.reward > 0 ? ` (+${f0(row.reward)})` : ''} <small>then +{f0(row.expectedRemaining - row.reward)}</small>
                </span>
              ))}
            </div>
          )}
          {deep.status === 'error' && <p className="debug__err">{deep.msg}</p>}
          <ul className="debug__reasons">
            {rec.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
});
