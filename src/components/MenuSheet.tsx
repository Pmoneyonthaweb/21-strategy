import { memo, type ReactNode } from 'react';
import { RULE_ASSUMPTIONS } from '../config/gameRules';
import { DEFAULT_STRATEGY_MODE, LIVE_STRATEGIES, liveModelFor, type StrategyMode } from '../config/liveStrategies';
import { settingsStore, useSettings } from '../hooks/settingsStore';
import { gameStore } from '../hooks/gameStore';

export type View = 'play' | 'lab' | 'replay' | 'results';

function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="setting">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="menu__section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export const MenuSheet = memo(function MenuSheet({ view, onView, onClose, practiceActive }: { view: View; onView: (v: View) => void; onClose: () => void; practiceActive: boolean }) {
  const s = useSettings();
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet--menu" role="dialog" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
        <div className="menu__top">
          <strong>21 STRATEGY</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close menu">
            ✕
          </button>
        </div>

        <nav className="menu__nav">
          {(['play', 'lab', 'replay', 'results'] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={view === v ? 'is-on' : ''}
              onClick={() => {
                onView(v);
                onClose();
              }}
            >
              {v === 'play' ? 'Play' : v === 'lab' ? 'Simulation Lab' : v === 'replay' ? 'Replay' : 'Results'}
            </button>
          ))}
        </nav>

        <Section title="Practice">
          <div className="menu__row">
            <button
              type="button"
              className="btn"
              onClick={() => {
                gameStore.startPractice('tap');
                onView('play');
                onClose();
              }}
            >
              Practice deck · tap cards
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                gameStore.startPractice('auto', 2500);
                onView('play');
                onClose();
              }}
            >
              Practice · auto-deal
            </button>
            {practiceActive && (
              <button type="button" className="btn" onClick={() => gameStore.stopPractice()}>
                Exit practice
              </button>
            )}
          </div>
          <Toggle label="3-minute practice timer" value={s.practiceTimer} onChange={(v) => settingsStore.set({ practiceTimer: v })} />
        </Section>

        <Section title="Strategy mode">
          <div className="seg seg--modes" role="radiogroup" aria-label="Strategy mode">
            {(Object.keys(LIVE_STRATEGIES) as StrategyMode[]).map((mode) => {
              const ls = LIVE_STRATEGIES[mode];
              const model = mode === 'CLASSIC' ? null : liveModelFor(mode);
              const available = mode === 'CLASSIC' || model !== null;
              const sim = ls.sim;
              return (
                <button
                  key={mode}
                  type="button"
                  className={s.strategyMode === mode ? 'is-on' : ''}
                  disabled={!available}
                  title={ls.description}
                  onClick={() => settingsStore.set({ strategyMode: mode })}
                >
                  {ls.label}
                  {mode === DEFAULT_STRATEGY_MODE && <em className="seg__tag">default</em>}
                  <small>
                    {!available
                      ? 'no model yet'
                      : sim
                        ? `sim avg ${Math.round(sim.mean).toLocaleString('en-US')} · ≥8k ${(sim.atLeast8k * 100).toFixed(0)}%`
                        : model?.searchValidation
                          ? `val avg ${Math.round(model.searchValidation.meanScore).toLocaleString('en-US')}`
                          : model
                            ? `model ${model.name}`
                            : ''}
                  </small>
                </button>
              );
            })}
          </div>
          <p className="menu__note">{LIVE_STRATEGIES[s.strategyMode].description}. All EV numbers shown are estimates.</p>
        </Section>

        <Section title="Classic engine (V1)">
          <div className="seg" role="radiogroup" aria-label="Classic engine">
            <button type="button" className={s.engine === 'fast' ? 'is-on' : ''} onClick={() => settingsStore.set({ engine: 'fast' })}>
              Fast
              <small>heuristic · &lt;0.1ms</small>
            </button>
            <button type="button" className={s.engine === 'expectimax' ? 'is-on' : ''} onClick={() => settingsStore.set({ engine: 'expectimax' })}>
              Expectimax
              <small>lookahead · ≤{s.timeBudgetMs}ms cap</small>
            </button>
          </div>
          {s.engine === 'expectimax' && (
            <label className="setting">
              <span>
                Search depth
                <small>Deeper = stronger but slower. Always capped at {s.timeBudgetMs}ms, falls back to Fast.</small>
              </span>
              <select value={s.maxDepth} onChange={(e) => settingsStore.set({ maxDepth: Number(e.target.value) })}>
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3 (adaptive)</option>
              </select>
            </label>
          )}
          <div className="setting">
            <span>
              Live weights
              <small>{s.customWeights ? `Custom: ${s.customWeightsName ?? 'imported'}` : 'Built-in (tuned) defaults'}</small>
            </span>
            {s.customWeights && (
              <button type="button" className="btn btn--sm" onClick={() => settingsStore.set({ customWeights: null, customWeightsName: null })}>
                Use defaults
              </button>
            )}
          </div>
        </Section>

        <Section title="Display">
          <Toggle label="Show decision explanation" value={s.showExplanation} onChange={(v) => settingsStore.set({ showExplanation: v })} />
          <Toggle label="Show remaining deck" value={s.showDeck} onChange={(v) => settingsStore.set({ showDeck: v })} />
          <Toggle label="Sound / haptic feedback" value={s.feedback} onChange={(v) => settingsStore.set({ feedback: v })} />
          <Toggle label="Developer / debug panel" value={s.debug} onChange={(v) => settingsStore.set({ debug: v })} />
        </Section>

        <Section title="Keyboard">
          <p className="menu__keys">
            <kbd>A</kbd> Ace · <kbd>2</kbd>–<kbd>9</kbd> · <kbd>0</kbd>/<kbd>T</kbd> 10/J/Q/K · <kbd>Q</kbd>
            <kbd>W</kbd>
            <kbd>E</kbd>
            <kbd>R</kbd> move last card to C1–C4 · <kbd>H</kbd> Hold · <kbd>⌫</kbd>/<kbd>U</kbd> Undo · <kbd>Esc</kbd> cancel · <kbd>Space</kbd>{' '}
            practice next
          </p>
        </Section>

        <Section title="Rule assumptions (need confirmation)">
          <ul className="menu__assumptions">
            {RULE_ASSUMPTIONS.map((a) => (
              <li key={a.id}>
                {a.text} <code>{a.setting}</code>
              </li>
            ))}
          </ul>
          <p className="menu__note">All rules live in src/config/gameRules.ts.</p>
        </Section>
      </div>
    </div>
  );
});
