import { memo, type ReactNode } from 'react';
import { RULE_ASSUMPTIONS } from '../config/gameRules';
import { BLITZ_CALIBRATION_CHECKLIST, BLITZ_RULE_EVIDENCE } from '../config/blitzRules';
import { PRESETS, PRESET_IDS } from '../config/presets';
import { settingsStore, useSettings } from '../hooks/settingsStore';
import { presetStore, usePreset } from '../hooks/presetStore';
import { gameStore } from '../hooks/gameStore';

export type View = 'play' | 'lab' | 'replay' | 'results' | 'history' | 'coach';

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
  const preset = usePreset();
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
          {/* The Simulation Lab is development tooling (V1 research baseline): only behind the developer toggle. */}
          {(s.debug ? (['play', 'replay', 'history', 'results', 'coach', 'lab'] as const) : (['play', 'replay', 'history', 'results', 'coach'] as const)).map((v) => (
            <button
              key={v}
              type="button"
              className={view === v ? 'is-on' : ''}
              onClick={() => {
                onView(v);
                onClose();
              }}
            >
              {v === 'play' ? 'Play' : v === 'replay' ? 'Replay' : v === 'history' ? 'History' : v === 'results' ? 'Results' : v === 'coach' ? 'Coach' : 'Simulation Lab'}
              {v === 'history' && <small>saved games</small>}
              {v === 'coach' && <small>what better play was worth</small>}
              {v === 'lab' && <small>developer tooling</small>}
            </button>
          ))}
        </nav>

        <Section title="Game">
          <div className="menu__row" role="radiogroup" aria-label="Game preset">
            {PRESET_IDS.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={preset.game === PRESETS[id].game} className={`btn${preset.game === PRESETS[id].game ? ' is-on' : ''}`} onClick={() => preset.game !== PRESETS[id].game && presetStore.set(id)}>
                {PRESETS[id].label}
                <small>{PRESETS[id].publisher}</small>
              </button>
            ))}
          </div>
          <p className="menu__note">
            Each game keeps its own saved game and history. {preset.id === 'blitz' ? 'Blitz: wild black Jacks (B), red Jacks are tens (J), N = you looked at the next card, Z = the game\u2019s Undo.' : 'Switching back resumes the other game where it was.'}
          </p>
        </Section>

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

        <Section title="Engine">
          <div className="setting">
            <span>
              {preset.engineLabel}
              <small>{preset.engineDescription}.</small>
            </span>
          </div>
          {preset.evaluatorNote && <p className="menu__note">Leaf evaluator: {preset.evaluatorNote}.</p>}
          {preset.game === 'triumph' && (
            <Toggle
              label="Maze knowledge engine (experimental)"
              hint="Same search and safety rules, leaf values trained offline on maze labels. Off = Optimal-8 (default). Switching keeps the current game."
              value={preset.id === 'triumph-maze'}
              onChange={(v) => presetStore.set(v ? 'triumph-maze' : 'triumph')}
            />
          )}
          <p className="menu__note">All expected-score numbers are estimates; results on any single deck depend on the cards.</p>
        </Section>

        <Section title="Display">
          <Toggle label="Show decision explanation" value={s.showExplanation} onChange={(v) => settingsStore.set({ showExplanation: v })} />
          <Toggle label="Show remaining deck" value={s.showDeck} onChange={(v) => settingsStore.set({ showDeck: v })} />
          <Toggle label="Sound / haptic feedback" value={s.feedback} onChange={(v) => settingsStore.set({ feedback: v })} />
          <Toggle label="Developer / debug panel" hint="Also shows the Simulation Lab (development tooling)" value={s.debug} onChange={(v) => settingsStore.set({ debug: v })} />
        </Section>

        <Section title="Keyboard">
          {preset.id === 'blitz' ? (
            <p className="menu__keys">
              <kbd>A</kbd> Ace · <kbd>2</kbd>–<kbd>9</kbd> · <kbd>0</kbd>/<kbd>T</kbd> 10/Q/K · <kbd>J</kbd> red Jack (a ten) · <kbd>B</kbd> wild black Jack · <kbd>N</kbd> I saw the next card (then its rank) ·{' '}
              <kbd>Z</kbd> the game's Undo · <kbd>Q</kbd>
              <kbd>W</kbd>
              <kbd>E</kbd>
              <kbd>R</kbd> move last card to C1–C4 · <kbd>⌫</kbd>/<kbd>U</kbd> fix an input · <kbd>Esc</kbd> cancel · <kbd>Space</kbd> practice next
            </p>
          ) : (
            <p className="menu__keys">
              <kbd>A</kbd> Ace · <kbd>2</kbd>–<kbd>9</kbd> · <kbd>0</kbd>/<kbd>T</kbd> 10/J/Q/K · <kbd>Q</kbd>
              <kbd>W</kbd>
              <kbd>E</kbd>
              <kbd>R</kbd> move last card to C1–C4 · <kbd>H</kbd> Hold · <kbd>⌫</kbd>/<kbd>U</kbd> Undo · <kbd>Esc</kbd> cancel · <kbd>Space</kbd>{' '}
              practice next
            </p>
          )}
        </Section>

        {preset.id === 'blitz' ? (
          <Section title="21 Blitz rules – evidence and open questions">
            <ul className="menu__assumptions">
              {BLITZ_RULE_EVIDENCE.map((a) => (
                <li key={a.id}>
                  <b>{a.evidence}</b> · {a.text} <code>{a.setting}</code>
                </li>
              ))}
            </ul>
            <p className="menu__note">Unresolved (provisional defaults, to calibrate against observed games):</p>
            <ul className="menu__assumptions">
              {BLITZ_CALIBRATION_CHECKLIST.map((c) => (
                <li key={c.id}>
                  {c.question} <code>{c.field}</code>
                </li>
              ))}
            </ul>
            <p className="menu__note">All Blitz rules live in src/config/blitzRules.ts (rules version {preset.rulesVersion}).</p>
          </Section>
        ) : preset.id === 'persistent' ? (
          <Section title="21 Streak rules">
            <p className="menu__note">21 = 400; five-card 21 = 800. Each scoring clear adds to the streak: 1st +0, 2nd +250, 3rd +500, 4th and later +1,000. Setup cards keep the streak; busting or using a Hold resets it. There is no game clock. Other awards follow the Triumph rules until confirmed in this game.</p>
          </Section>
        ) : (
          <Section title="Rule assumptions (need confirmation)">
            <ul className="menu__assumptions">
              {RULE_ASSUMPTIONS.map((a) => (
                <li key={a.id}>
                  <b>{a.evidence}</b> · {a.text} <code>{a.setting}</code>
                </li>
              ))}
            </ul>
            <p className="menu__note">All rules live in src/config/gameRules.ts.</p>
          </Section>
        )}
      </div>
    </div>
  );
});

