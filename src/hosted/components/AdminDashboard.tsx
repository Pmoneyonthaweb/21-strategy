/**
 * OWNER DASHBOARD. Account and connection information only – never a customer's board or live game.
 * Credentials appear once, in the response of the action that set them, with a Copy button, then vanish.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, ApiError, randomId } from '../api';
import { authStore, useAuth } from '../authStore';

type Plan = { id: string; label: string; engine_ids: string[] };
type EngineAvail = { id: string; game: string; available: boolean; reason: string | null };
type Presence = { status: string; lastSeenAt: string | null; tabs: number; sessions: number; views: string[] };
type AccountView = {
  id: string;
  username: string;
  role: string;
  enabled: boolean;
  disabledReason: string | null;
  planPreset: string;
  durationKind: string;
  activationMode: string;
  pendingHours: number | null;
  activatedAt: string | null;
  expiresAt: string | null;
  access: string;
  remainingMs: number | null;
  maxSessions: number | null;
  paymentRef: string | null;
  note: string | null;
  createdAt: string;
  engines: string[];
  presence: Presence;
  lastLogin: { at: string; ip: string | null; device: string | null } | null;
  games: number;
};
type Overview = { serverNow: string; customers: number; active: number; connected: number; connectedByPlan: Record<string, number>; engines: EngineAvail[]; engineNames: Record<string, string>; pool: { workers: number; inline: boolean; queued: number }; mfa: { required: boolean } };

const PRESENCE_LABEL: Record<string, string> = { connected_visible: 'Connected — visible', connected_background: 'Connected — background', connection_lost: 'Connection lost', logged_out: 'Logged out' };

function fmt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `${d.toLocaleDateString()} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function remaining(ms: number | null): string {
  if (ms === null) return '—';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
}

function Secret({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="sp-secret" role="status">
      <b>{label}</b>
      <code>{value}</code>
      <div className="sp-row">
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => setCopied(true));
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="btn btn--sm" onClick={onDone}>
          Done – hide it
        </button>
      </div>
      <small>Shown once. It is not stored anywhere readable.</small>
    </div>
  );
}

function EngineChecks({ value, onChange, engines, names }: { value: string[]; onChange: (v: string[]) => void; engines: EngineAvail[]; names: Record<string, string> }) {
  return (
    <div className="sp-checks">
      {engines.map((e) => (
        <label key={e.id} className={e.available ? '' : 'is-off'} title={e.reason ?? ''}>
          <input type="checkbox" disabled={!e.available} checked={value.includes(e.id)} onChange={(ev) => onChange(ev.target.checked ? [...value, e.id] : value.filter((x) => x !== e.id))} />
          {names[e.id] ?? e.id} <small>{e.game === 'blitz' ? 'Blitz' : ''}{e.available ? '' : ' · unavailable'}</small>
        </label>
      ))}
    </div>
  );
}

// ---- create ---------------------------------------------------------------------------------------------

function CreateAccount({ plans, engines, names, onCreated }: { plans: Plan[]; engines: EngineAvail[]; names: Record<string, string>; onCreated: () => void }) {
  const [username, setUsername] = useState('');
  const [plan, setPlan] = useState('regular');
  const [custom, setCustom] = useState<string[]>([]);
  const [durationKind, setDuration] = useState<'daily' | 'weekly' | 'custom'>('daily');
  const [hours, setHours] = useState('24');
  const [activation, setActivation] = useState<'first_login' | 'immediate'>('first_login');
  const [password, setPassword] = useState('');
  const [maxSessions, setMaxSessions] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const selectedPlan = plans.find((p) => p.id === plan);
  const planEngines = selectedPlan?.engine_ids ?? [];
  const unavailableInPlan = planEngines.filter((id) => !engines.find((e) => e.id === id)?.available);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ account: { username: string }; password: string }>('/api/admin/accounts', {
        username,
        password: password || null,
        planPreset: plan,
        engineIds: plan === 'custom' ? custom : null,
        durationKind,
        hours: durationKind === 'custom' ? Number(hours) : null,
        activationMode: activation,
        maxSessions: maxSessions ? Number(maxSessions) : null,
        paymentRef: paymentRef || null,
        note: note || null,
      });
      setSecret({ username: r.account.username, password: r.password });
      setUsername('');
      setPassword('');
      setPaymentRef('');
      setNote('');
      onCreated();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lab__card">
      <h3>Create account</h3>
      {secret && <Secret label={`Password for ${secret.username}`} value={secret.password} onDone={() => setSecret(null)} />}
      <form className="sp-form" onSubmit={submit}>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} required autoCapitalize="none" autoCorrect="off" pattern="[a-z0-9][a-z0-9._-]{2,31}" title="3–32 characters: lowercase letters, digits, . _ -" />
        </label>
        <label>
          Plan
          <select value={plan} onChange={(e) => setPlan(e.target.value)}>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} {p.id !== 'custom' ? `(${p.engine_ids.map((id) => names[id] ?? id).join(' + ') || 'no engines'})` : ''}
              </option>
            ))}
          </select>
        </label>
        {plan === 'custom' && <EngineChecks value={custom} onChange={setCustom} engines={engines} names={names} />}
        {plan !== 'custom' && unavailableInPlan.length > 0 && <p className="lab__error">This plan lists an engine that is not available on this server ({unavailableInPlan.map((id) => names[id] ?? id).join(', ')}); creation will be refused. Use Custom.</p>}
        <label>
          Duration
          <select value={durationKind} onChange={(e) => setDuration(e.target.value as 'daily' | 'weekly' | 'custom')}>
            <option value="daily">Daily (24 hours)</option>
            <option value="weekly">Weekly (168 hours)</option>
            <option value="custom">Custom (hours)</option>
          </select>
        </label>
        {durationKind === 'custom' && (
          <label>
            Hours
            <input type="number" min={1} step={1} value={hours} onChange={(e) => setHours(e.target.value)} required />
          </label>
        )}
        <label>
          Activation
          <select value={activation} onChange={(e) => setActivation(e.target.value as 'first_login' | 'immediate')}>
            <option value="first_login">On the first successful login</option>
            <option value="immediate">Immediately</option>
          </select>
        </label>
        <label>
          Password <small>(leave empty to generate a strong one)</small>
          <input type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} placeholder="generated" />
        </label>
        <label>
          Device limit <small>(simultaneous sessions, optional)</small>
          <input type="number" min={1} max={50} value={maxSessions} onChange={(e) => setMaxSessions(e.target.value)} placeholder="no limit" />
        </label>
        <label>
          Payment reference <small>(optional, private)</small>
          <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} />
        </label>
        <label>
          Note <small>(private)</small>
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error && <p className="lab__error">{error}</p>}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
    </section>
  );
}

// ---- detail ---------------------------------------------------------------------------------------------

type Detail = {
  serverNow: string;
  account: AccountView;
  presence: Presence | null;
  tabs: { sessionId: string; tabId: string; visible: boolean; view: string; lastHeartbeatAt: string }[];
  sessions: { id: string; createdAt: string; lastSeenAt: string; live: boolean; revokedAt: string | null; revokedReason: string | null; ip: string | null; device: string | null; aal: string }[];
  logins: { at: string; ip: string | null; ipRedactedAt: string | null; device: string | null; region: string | null; sessionId: string | null }[];
  renewals: Record<string, unknown>[];
  audit: { at: string; actorId: string | null; action: string; details: unknown }[];
};

function AccountDetail({ id, plans, engines, names, onClose, onChanged }: { id: string; plans: Plan[]; engines: EngineAvail[]; names: Record<string, string>; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [engineSel, setEngineSel] = useState<string[]>([]);
  const [renewKind, setRenewKind] = useState<'daily' | 'weekly' | 'custom'>('daily');
  const [renewHours, setRenewHours] = useState('24');
  const [renewRef, setRenewRef] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [maxSessions, setMaxSessions] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.get<Detail>(`/api/admin/accounts/${id}`);
      setD(r);
      setEngineSel(r.account.engines);
      setNote(r.account.note ?? '');
      setPaymentRef(r.account.paymentRef ?? '');
      setMaxSessions(r.account.maxSessions ? String(r.account.maxSessions) : '');
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!d) return <section className="lab__card">{error ? <p className="lab__error">{error}</p> : <p className="lab__hint">Loading…</p>}</section>;
  const a = d.account;
  return (
    <section className="lab__card sp-detail">
      <div className="lab__head">
        <h3>{a.username}</h3>
        <span className="lab__sub">
          {a.role} · {a.enabled ? 'enabled' : `suspended${a.disabledReason ? ` (${a.disabledReason})` : ''}`} · {a.access} · {a.games} games saved
        </span>
        <button type="button" className="btn btn--sm" onClick={onClose}>
          Close
        </button>
      </div>
      {error && <p className="lab__error">{error}</p>}
      {secret && <Secret label={`New password for ${a.username}`} value={secret} onDone={() => setSecret(null)} />}

      <div className="sp-grid2">
        <div>
          <h4>Subscription</h4>
          <table className="lab__table">
            <tbody>
              <tr>
                <td>Plan</td>
                <td>{plans.find((p) => p.id === a.planPreset)?.label ?? a.planPreset}</td>
              </tr>
              <tr>
                <td>Activation</td>
                <td>{a.activationMode === 'first_login' ? 'on first login' : 'immediate'}{a.activatedAt ? ` · activated ${fmt(a.activatedAt)}` : a.pendingHours !== null ? ` · ${a.pendingHours} h waiting` : ''}</td>
              </tr>
              <tr>
                <td>Expires</td>
                <td>
                  {fmt(a.expiresAt)} {a.remainingMs !== null && <small>({remaining(a.remainingMs)} left)</small>}
                </td>
              </tr>
              <tr>
                <td>Status</td>
                <td>
                  <b>{a.access}</b>
                </td>
              </tr>
            </tbody>
          </table>
          <div className="sp-form sp-form--inline">
            <select value={renewKind} onChange={(e) => setRenewKind(e.target.value as 'daily' | 'weekly' | 'custom')}>
              <option value="daily">+ Daily (24 h)</option>
              <option value="weekly">+ Weekly (168 h)</option>
              <option value="custom">+ Custom hours</option>
            </select>
            {renewKind === 'custom' && <input type="number" min={1} value={renewHours} onChange={(e) => setRenewHours(e.target.value)} />}
            <input placeholder="payment reference (optional)" value={renewRef} onChange={(e) => setRenewRef(e.target.value)} />
            <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => void act(() => api.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: randomId('renew_'), durationKind: renewKind, hours: renewKind === 'custom' ? Number(renewHours) : null, reference: renewRef || null }))}>
              Renew
            </button>
          </div>
          <div className="sp-form sp-form--inline">
            <input type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
            <button type="button" className="btn btn--sm" disabled={busy || !expiresAt} onClick={() => void act(() => api.post(`/api/admin/accounts/${id}/expiration`, { idempotencyKey: randomId('exp_'), expiresAt: new Date(expiresAt).toISOString() }))}>
              Set expiration
            </button>
            {a.activatedAt === null && (
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void act(() => api.post(`/api/admin/accounts/${id}/activate-now`, { idempotencyKey: randomId('act_') }))}>
                Activate now
              </button>
            )}
          </div>
          <p className="lab__hint">Renewals add time to the later of the current expiry and now. A retried click can never add the time twice.</p>

          <h4>Engines</h4>
          <EngineChecks value={engineSel} onChange={setEngineSel} engines={engines} names={names} />
          <div className="sp-row">
            <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => void act(() => api.put(`/api/admin/accounts/${id}/engines`, { engineIds: engineSel }))}>
              Save engines
            </button>
            <select value="" onChange={(e) => e.target.value && void act(() => api.post(`/api/admin/accounts/${id}/apply-preset`, { planPreset: e.target.value }))} disabled={busy}>
              <option value="">Apply a plan preset…</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <h4>Account</h4>
          <div className="sp-form">
            <label>
              Note
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <label>
              Payment reference
              <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} />
            </label>
            <label>
              Device limit
              <input type="number" min={1} max={50} value={maxSessions} onChange={(e) => setMaxSessions(e.target.value)} placeholder="no limit" />
            </label>
            <div className="sp-row">
              <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => void act(() => api.patch(`/api/admin/accounts/${id}`, { note: note || null, paymentRef: paymentRef || null, maxSessions: maxSessions ? Number(maxSessions) : null }))}>
                Save
              </button>
              {a.enabled ? (
                <button
                  type="button"
                  className="btn btn--sm sp-danger"
                  disabled={busy}
                  onClick={() => {
                    const reason = window.prompt('Reason (private note, optional)') ?? '';
                    void act(() => api.patch(`/api/admin/accounts/${id}`, { enabled: false, disabledReason: reason || null }));
                  }}
                >
                  Suspend
                </button>
              ) : (
                <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void act(() => api.patch(`/api/admin/accounts/${id}`, { enabled: true, disabledReason: null }))}>
                  Re-enable
                </button>
              )}
            </div>
            <div className="sp-row">
              <input type="text" placeholder="new password (empty = generate)" autoComplete="off" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              <button
                type="button"
                className="btn btn--sm"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const r = await api.post<{ password: string }>(`/api/admin/accounts/${id}/password`, { password: newPassword || null });
                    setSecret(r.password);
                    setNewPassword('');
                  })
                }
              >
                Reset password
              </button>
            </div>
            <p className="lab__hint">A reset signs the customer out everywhere. Existing passwords are never displayed.</p>
          </div>
        </div>

        <div>
          <h4>Connection</h4>
          <p>
            <b>{PRESENCE_LABEL[d.presence?.status ?? 'logged_out']}</b>
            {d.presence?.lastSeenAt && <small> · last seen {fmt(d.presence.lastSeenAt)}</small>}
            {d.presence && d.presence.tabs > 0 && <small> · {d.presence.tabs} tab{d.presence.tabs === 1 ? '' : 's'} on {d.presence.sessions} session{d.presence.sessions === 1 ? '' : 's'} · {d.presence.views.join(', ')}</small>}
          </p>
          <p className="lab__hint">Visibility and tabs are reported by the browser; a suspended tab or a dropped network makes this stale. It is not proof of play.</p>

          <h4>Sessions</h4>
          <table className="lab__table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Last seen</th>
                <th>Device</th>
                <th>Address</th>
                <th>State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.sessions.map((s) => (
                <tr key={s.id}>
                  <td>{fmt(s.createdAt)}</td>
                  <td>{fmt(s.lastSeenAt)}</td>
                  <td>{s.device ?? '—'}</td>
                  <td>{s.ip ?? '—'}</td>
                  <td>{s.live ? 'live' : (s.revokedReason ?? 'ended')}</td>
                  <td>
                    {s.live && (
                      <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void act(() => api.post(`/api/admin/sessions/${s.id}/revoke`))}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn btn--sm sp-danger" disabled={busy} onClick={() => void act(() => api.post(`/api/admin/accounts/${id}/sessions/revoke-all`))}>
            Revoke all sessions
          </button>

          <h4>Logins</h4>
          <table className="lab__table">
            <thead>
              <tr>
                <th>When</th>
                <th>Address</th>
                <th>Device</th>
              </tr>
            </thead>
            <tbody>
              {d.logins.map((l, i) => (
                <tr key={i}>
                  <td>{fmt(l.at)}</td>
                  <td>{l.ip ?? (l.ipRedactedAt ? 'removed (retention)' : '—')}{l.region ? ` · ${l.region} (approx.)` : ''}</td>
                  <td>{l.device ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="lab__hint">Addresses are what the hosting proxy reported at login. Different addresses do not prove account sharing.</p>

          <h4>Changes</h4>
          <ul className="sp-audit">
            {d.audit.map((x, i) => (
              <li key={i}>
                <small>{fmt(x.at)}</small> {x.action} <code>{JSON.stringify(x.details)}</code>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

// ---- MFA ------------------------------------------------------------------------------------------------

function MfaPanel({ required, enrolled }: { required: boolean; enrolled: boolean }) {
  const [password, setPassword] = useState('');
  const [factor, setFactor] = useState<{ factorId: string; secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const enroll = async () => {
    setError(null);
    try {
      setFactor(await api.post<{ factorId: string; secret: string; uri: string }>('/api/admin/mfa/enroll', { password }));
    } catch (e) {
      setError(errorText(e));
    }
  };
  const verify = async () => {
    if (!factor) return;
    setError(null);
    try {
      await api.post('/api/admin/mfa/verify', { password, factorId: factor.factorId, code });
      authStore.markMfaVerified();
      setDone(true);
      setFactor(null);
      setPassword('');
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <section className="lab__card">
      <h3>Two-factor authentication</h3>
      {enrolled && !done && <p className="lab__hint">Enabled. Every dashboard login asks for a code from your authenticator app.</p>}
      {done && <p className="lab__hint">Two-factor authentication is now enabled for this account.</p>}
      {!enrolled && !done && (
        <>
          <p className={required ? 'lab__error' : 'lab__hint'}>{required ? 'Required: the dashboard stays locked until you enrol an authenticator app.' : 'Recommended for the owner account.'}</p>
          <div className="sp-form">
            <label>
              Confirm your password
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {!factor && (
              <button type="button" className="btn btn--primary" disabled={!password} onClick={() => void enroll()}>
                Start enrolment
              </button>
            )}
            {factor && (
              <>
                <p>Add this secret to your authenticator app (Google Authenticator, Authy, 1Password, …), then enter the current 6-digit code.</p>
                <code className="sp-secret-code">{factor.secret}</code>
                <a className="sp-link" href={factor.uri}>
                  open in an authenticator app on this device
                </a>
                <label>
                  Code
                  <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
                </label>
                <button type="button" className="btn btn--primary" disabled={code.length !== 6} onClick={() => void verify()}>
                  Verify and enable
                </button>
              </>
            )}
            {error && <p className="lab__error">{error}</p>}
          </div>
        </>
      )}
    </section>
  );
}

// ---- config ---------------------------------------------------------------------------------------------

function ConfigPanel({ onSaved }: { onSaved: () => void }) {
  const [cfg, setCfg] = useState<Record<string, unknown> | null>(null);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [url, setUrl] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [retention, setRetention] = useState('30');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    void api.get<{ config: Record<string, unknown> }>('/api/admin/config').then((r) => {
      setCfg(r.config);
      setName(((r.config['site'] as { name?: string }) ?? {}).name ?? '');
      const ig = (r.config['instagram'] as { handle?: string; url?: string }) ?? {};
      setHandle(ig.handle ?? '');
      setUrl(ig.url ?? '');
      setNames((r.config['engine_names'] as Record<string, string>) ?? {});
      setRetention(String(((r.config['retention'] as { login_ip_days?: number }) ?? {}).login_ip_days ?? 30));
    }, (e: unknown) => setError(errorText(e)));
  }, []);
  if (!cfg) return <section className="lab__card">{error ? <p className="lab__error">{error}</p> : <p className="lab__hint">Loading…</p>}</section>;
  const save = async () => {
    setError(null);
    setSaved(false);
    try {
      await api.put('/api/admin/config', { site: { name }, instagram: { handle, url }, engine_names: names, retention: { ...((cfg['retention'] as Record<string, number>) ?? {}), login_ip_days: Number(retention) } });
      setSaved(true);
      onSaved();
      void authStore.refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <section className="lab__card">
      <h3>Site</h3>
      <div className="sp-form">
        <label>
          Site name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Instagram handle
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@yourname" />
        </label>
        <label>
          Instagram URL
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://instagram.com/yourname" />
        </label>
        {Object.keys({ engine_a: '', engine_b: '', engine_c: '', engine_blitz: '', ...names }).map((id) => (
          <label key={id}>
            Customer-facing name of {id}
            <input value={names[id] ?? ''} onChange={(e) => setNames({ ...names, [id]: e.target.value })} />
          </label>
        ))}
        <label>
          Login address retention (days)
          <input type="number" min={1} max={3650} value={retention} onChange={(e) => setRetention(e.target.value)} />
        </label>
        {error && <p className="lab__error">{error}</p>}
        {saved && <p className="lab__hint">Saved.</p>}
        <button type="button" className="btn btn--primary" onClick={() => void save()}>
          Save
        </button>
      </div>
    </section>
  );
}

function PresetsPanel({ plans, engines, names, onChanged }: { plans: Plan[]; engines: EngineAvail[]; names: Record<string, string>; onChanged: () => void }) {
  const [edit, setEdit] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="lab__card">
      <h3>Plan presets</h3>
      <p className="lab__hint">A preset is what a NEW account gets. Changing it never touches existing customers – apply it to an account explicitly from the account's panel.</p>
      {plans.map((p) => (
        <div key={p.id} className="sp-preset">
          <b>{p.label}</b>
          <EngineChecks value={edit[p.id] ?? p.engine_ids} onChange={(v) => setEdit({ ...edit, [p.id]: v })} engines={engines.map((e) => ({ ...e, available: true }))} names={names} />
          <button
            type="button"
            className="btn btn--sm"
            onClick={() =>
              void api.put(`/api/admin/presets/${p.id}`, { engineIds: edit[p.id] ?? p.engine_ids }).then(
                () => (setError(null), onChanged()),
                (e: unknown) => setError(errorText(e)),
              )
            }
          >
            Save preset
          </button>
        </div>
      ))}
      {error && <p className="lab__error">{error}</p>}
    </section>
  );
}

// ---- dashboard --------------------------------------------------------------------------------------------

export function AdminDashboard({ onBack }: { onBack: () => void }) {
  const auth = useAuth();
  const [tab, setTab] = useState<'customers' | 'presence' | 'settings' | 'audit'>('customers');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('');
  const [presence, setPresence] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<{ at: string; actorId: string | null; action: string; targetId: string | null; details: unknown }[]>([]);
  const mfaOk = !auth.me?.mfa?.required || auth.me.mfa.verified;

  const refresh = useCallback(async () => {
    if (!mfaOk) return;
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (plan) params.set('plan', plan);
      if (status) params.set('status', status);
      if (presence) params.set('presence', presence);
      const [o, a, p] = await Promise.all([api.get<Overview>('/api/admin/overview'), api.get<{ accounts: AccountView[] }>(`/api/admin/accounts?${params.toString()}`), api.get<{ presets: Plan[] }>('/api/admin/presets')]);
      setOverview(o);
      setAccounts(a.accounts);
      setPlans(p.presets);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [mfaOk, q, plan, status, presence]);

  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (!mfaOk) return;
    const id = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(id);
  }, [mfaOk, refresh]);
  useEffect(() => {
    if (tab !== 'audit' || !mfaOk) return;
    void api.get<{ entries: typeof audit }>('/api/admin/audit').then((r) => setAudit(r.entries), (e: unknown) => setError(errorText(e)));
  }, [tab, mfaOk]);

  const names = overview?.engineNames ?? {};
  const engines = overview?.engines ?? [];
  const customers = useMemo(() => accounts.filter((a) => a.role === 'customer' || a.id !== auth.me?.account.id), [accounts, auth.me]);

  return (
    <div className="lab sp-doc sp-admin">
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Play
        </button>
        <h2>Dashboard</h2>
        <span className="lab__sub">{overview ? `${overview.customers} customers · ${overview.active} active · ${overview.connected} connected` : ''}</span>
        <nav className="sp-tabs sp-tabs--admin">
          {(['customers', 'presence', 'settings', 'audit'] as const).map((t) => (
            <button key={t} type="button" className={`sp-tab${tab === t ? ' is-on' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
      </div>
      {error && <p className="lab__error">{error}</p>}
      {!mfaOk && <MfaPanel required={true} enrolled={false} />}

      {mfaOk && tab === 'customers' && (
        <>
          {overview && (
            <section className="lab__card sp-overview">
              <div>
                <b>{overview.connected}</b>
                <span>connected now</span>
              </div>
              {Object.entries(overview.connectedByPlan).map(([k, v]) => (
                <div key={k}>
                  <b>{v}</b>
                  <span>{plans.find((p) => p.id === k)?.label ?? k}</span>
                </div>
              ))}
              <div>
                <b>{overview.active}</b>
                <span>active subscriptions</span>
              </div>
              <div>
                <b>{engines.filter((e) => e.available).map((e) => names[e.id] ?? e.id).join(', ') || 'none'}</b>
                <span>engines online{engines.some((e) => !e.available) ? ` · unavailable: ${engines.filter((e) => !e.available).map((e) => names[e.id] ?? e.id).join(', ')}` : ''}</span>
              </div>
            </section>
          )}
          <div className="lab__form sp-filters">
            <input placeholder="search username / note / reference" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={plan} onChange={(e) => setPlan(e.target.value)}>
              <option value="">all plans</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">any status</option>
              <option value="active">active</option>
              <option value="expired">expired</option>
              <option value="pending_activation">waiting for first login</option>
              <option value="disabled">suspended</option>
            </select>
            <select value={presence} onChange={(e) => setPresence(e.target.value)}>
              <option value="">any connection</option>
              <option value="connected">connected</option>
              <option value="connection_lost">connection lost</option>
              <option value="logged_out">logged out</option>
            </select>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? 'Hide form' : 'New account'}
            </button>
          </div>
          {showCreate && <CreateAccount plans={plans} engines={engines} names={names} onCreated={() => void refresh()} />}
          {selected && <AccountDetail id={selected} plans={plans} engines={engines} names={names} onClose={() => setSelected(null)} onChanged={() => void refresh()} />}
          <section className="lab__card">
            <div className="lab__tablewrap">
              <table className="lab__table sp-table">
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Plan</th>
                    <th>Engines</th>
                    <th>Status</th>
                    <th>Time left</th>
                    <th>Connection</th>
                    <th>Last login</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {customers.map((a) => (
                    <tr key={a.id} className={!a.enabled ? 'is-off' : ''}>
                      <td>
                        <b>{a.username}</b>
                        {a.role === 'owner' && <small> owner</small>}
                      </td>
                      <td>{plans.find((p) => p.id === a.planPreset)?.label ?? a.planPreset}</td>
                      <td>{a.engines.map((e) => names[e] ?? e).join(', ') || '—'}</td>
                      <td>{a.enabled ? a.access.replace('_', ' ') : 'suspended'}</td>
                      <td>{a.access === 'active' ? remaining(a.remainingMs) : a.access === 'pending_activation' ? `${a.pendingHours ?? 0} h waiting` : '—'}</td>
                      <td className={`sp-presence sp-presence--${a.presence.status}`}>
                        {PRESENCE_LABEL[a.presence.status]}
                        {a.presence.status !== 'logged_out' && a.presence.lastSeenAt && <small> {fmt(a.presence.lastSeenAt)}</small>}
                      </td>
                      <td>{a.lastLogin ? `${fmt(a.lastLogin.at)}${a.lastLogin.device ? ` · ${a.lastLogin.device}` : ''}` : '—'}</td>
                      <td>
                        <button type="button" className="btn btn--sm" onClick={() => setSelected(a.id)}>
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {customers.length === 0 && <p className="lab__hint">No accounts match.</p>}
          </section>
        </>
      )}

      {mfaOk && tab === 'presence' && (
        <section className="lab__card">
          <h3>Who is connected</h3>
          <p className="lab__hint">Heartbeats every {auth.me?.site.heartbeatSeconds ?? 25} s; a tab counts as lost after {auth.me?.site.staleSeconds ?? 90} s without one. Browser suspension and network loss make this stale – it is never proof of play.</p>
          <table className="lab__table sp-table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Plan</th>
                <th>Connection</th>
                <th>Tabs</th>
                <th>Sessions</th>
                <th>Screens</th>
                <th>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((a) => (
                <tr key={a.id}>
                  <td>{a.username}</td>
                  <td>{plans.find((p) => p.id === a.planPreset)?.label ?? a.planPreset}</td>
                  <td className={`sp-presence sp-presence--${a.presence.status}`}>{PRESENCE_LABEL[a.presence.status]}</td>
                  <td>{a.presence.tabs}</td>
                  <td>{a.presence.sessions}</td>
                  <td>{a.presence.views.join(', ')}</td>
                  <td>{fmt(a.presence.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {mfaOk && tab === 'settings' && (
        <>
          <MfaPanel required={auth.me?.mfa?.required ?? false} enrolled={auth.me?.mfa?.enrolled ?? false} />
          <ConfigPanel onSaved={() => void refresh()} />
          <PresetsPanel plans={plans} engines={engines} names={names} onChanged={() => void refresh()} />
          {overview && (
            <section className="lab__card">
              <h3>Server</h3>
              <p className="lab__hint">
                Engine workers: {overview.pool.inline ? 'inline' : overview.pool.workers} · queued: {overview.pool.queued}
              </p>
              <ul className="sp-list">
                {engines.map((e) => (
                  <li key={e.id}>
                    <b>{names[e.id] ?? e.id}</b> ({e.id}, {e.game}) – {e.available ? 'available' : `unavailable: ${e.reason}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {mfaOk && tab === 'audit' && (
        <section className="lab__card">
          <h3>Audit log</h3>
          <ul className="sp-audit">
            {audit.map((x, i) => (
              <li key={i}>
                <small>{fmt(x.at)}</small> <b>{x.action}</b> {x.targetId ? <span>{accounts.find((a) => a.id === x.targetId)?.username ?? x.targetId}</span> : null} <code>{JSON.stringify(x.details)}</code>
              </li>
            ))}
            {audit.length === 0 && <li className="lab__hint">Nothing yet.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
