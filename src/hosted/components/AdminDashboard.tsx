/**
 * OWNER DASHBOARD – the pilot version. The main workflow is one form (username, password, engines, hours) and one
 * account panel (rename, password, engines, time, enable/disable). Records (logins, connection, changes) and the
 * server/site settings sit behind their own tabs. Never a customer's board or live game.
 * Credentials appear once, in the response of the action that set them, with a Copy button, then vanish.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, randomId } from '../api';
import { authStore, useAuth } from '../authStore';

type EngineAvail = { id: string; game: string; available: boolean; reason: string | null };
type Presence = { status: string; lastSeenAt: string | null; tabs: number; sessions: number; views: string[] };
type AccountView = {
  id: string;
  username: string;
  role: string;
  enabled: boolean;
  disabledReason: string | null;
  activationMode: string;
  pendingHours: number | null;
  activatedAt: string | null;
  expiresAt: string | null;
  access: string;
  remainingMs: number | null;
  counting: boolean;
  note: string | null;
  createdAt: string;
  engines: string[];
  presence: Presence;
  lastLogin: { at: string; ip: string | null; device: string | null } | null;
  games: number;
};
type Overview = {
  serverNow: string;
  customers: number;
  active: number;
  connected: number;
  engines: EngineAvail[];
  engineNames: Record<string, string>;
  pool: { workers: number; inline: boolean; queued: number };
  mfa: { required: boolean };
  identityEmailRequired: boolean;
};

const PRESENCE_LABEL: Record<string, string> = { connected_visible: 'Connected — visible', connected_background: 'Connected — background', connection_lost: 'Connection lost', logged_out: 'Logged out' };
const STATUS_LABEL: Record<string, string> = { active: 'active', expired: 'expired', pending_activation: 'waiting for first login', disabled: 'disabled' };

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

function statusOf(a: AccountView): string {
  return a.enabled ? (STATUS_LABEL[a.access] ?? a.access) : 'disabled';
}

function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
}

/** A strong password made in the browser (the server generates one too when the field is left empty). */
export function generatePassword(length = 20): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*+=?';
  const bytes = new Uint8Array(length * 3);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    const b = bytes[i]!;
    if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];
  }
  while (out.length < length) {
    const one = new Uint8Array(1);
    crypto.getRandomValues(one);
    out += alphabet[one[0]! % alphabet.length];
  }
  return out;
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

function PasswordField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label>
      {label} <small>(empty = generated on the server)</small>
      <div className="sp-row">
        <input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} minLength={12} placeholder="generated" />
        <button type="button" className="btn btn--sm" onClick={() => onChange(generatePassword())}>
          Generate
        </button>
      </div>
    </label>
  );
}

// ---- create ---------------------------------------------------------------------------------------------

function CreateAccount({ engines, names, identityEmailRequired, onCreated }: { engines: EngineAvail[]; names: Record<string, string>; identityEmailRequired: boolean; onCreated: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [identityEmail, setIdentityEmail] = useState('');
  const [engineIds, setEngineIds] = useState<string[]>(() => engines.filter((e) => e.available && e.id === 'engine_a').map((e) => e.id));
  const [hours, setHours] = useState('24');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (engineIds.length === 0) return setError('Tick at least one engine.');
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ account: { username: string }; password: string }>('/api/admin/accounts', {
        username,
        password: password || null,
        identityEmail: identityEmail || null,
        engineIds,
        hours: Number(hours),
      });
      setSecret({ username: r.account.username, password: r.password });
      setUsername('');
      setPassword('');
      setIdentityEmail('');
      onCreated();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lab__card">
      <h3>New tester</h3>
      {secret && <Secret label={`Password for ${secret.username}`} value={secret.password} onDone={() => setSecret(null)} />}
      <form className="sp-form" onSubmit={submit}>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} required autoCapitalize="none" autoCorrect="off" pattern="[a-z0-9][a-z0-9._-]{2,31}" title="3–32 characters: lowercase letters, digits, . _ -" />
        </label>
        <PasswordField label="Password" value={password} onChange={setPassword} />
        {identityEmailRequired && (
          <label>
            Sign-in identity e-mail <small>(private: used only inside the authentication service; the tester logs in with the username and never sees it)</small>
            <input type="email" autoComplete="off" value={identityEmail} onChange={(e) => setIdentityEmail(e.target.value)} required />
          </label>
        )}
        <span>Engines</span>
        <EngineChecks value={engineIds} onChange={setEngineIds} engines={engines} names={names} />
        <label>
          Hours of access <small>(used only while the website is open, including background tabs)</small>
          <input type="number" min={0.01} step="any" value={hours} onChange={(e) => setHours(e.target.value)} required />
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
  logins: { at: string; ip: string | null; ipRedactedAt: string | null; device: string | null; region: string | null }[];
  sessions: { id: string; createdAt: string; lastSeenAt: string; live: boolean; revokedAt: string | null; revokedReason: string | null; device: string | null }[];
  tabs: { sessionId: string; tabId: string; visible: boolean; view: string; lastHeartbeatAt: string }[];
  audit: { id: number | string; at: string; actorId: string | null; action: string; details: unknown }[];
};

function AccountDetail({ id, engines, names, onClose, onChanged }: { id: string; engines: EngineAvail[]; names: Record<string, string>; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [engineSel, setEngineSel] = useState<string[]>([]);
  const [addHours, setAddHours] = useState('1');
  const adjustment = useRef<{delta:number;key:string}|null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [more, setMore] = useState(false);
  const [activityFilter, setActivityFilter] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.get<Detail>(`/api/admin/accounts/${id}`);
      setD(r);
      setEngineSel(r.account.engines);
      setNewUsername(r.account.username);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);
  useEffect(()=>{const timer=setInterval(()=>{void api.get<Detail>(`/api/admin/accounts/${id}`).then(setD,()=>undefined);},15000);return()=>clearInterval(timer);},[id]);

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
  const activityQuery = activityFilter.trim().toLowerCase();
  const activityRows = d.audit.filter((event) => !activityQuery || `${event.action} ${JSON.stringify(event.details)}`.toLowerCase().includes(activityQuery));
  return (
    <section className="lab__card sp-detail">
      <div className="lab__head">
        <h3>{a.username}</h3>
        <span className="lab__sub">
          {statusOf(a)}
          {a.access === 'active' && a.enabled ? ` · ${remaining(a.remainingMs)} left` : ''}
          {a.access === 'pending_activation' && a.enabled ? ` · ${a.pendingHours ?? 0} h waiting` : ''}
          {a.role === 'owner' ? ' · owner' : ''}
        </span>
        <button type="button" className="btn btn--sm" onClick={onClose}>
          Close
        </button>
      </div>
      {error && <p className="lab__error">{error}</p>}
      {secret && <Secret label={`New password for ${a.username}`} value={secret} onDone={() => setSecret(null)} />}

      <div className="sp-grid2">
        <div>
          <h4>Time</h4>
          <table className="lab__table">
            <tbody>
              <tr>
                <td>Status</td>
                <td>
                  <b>{statusOf(a)}</b>
                  {!a.enabled && a.disabledReason ? <small> ({a.disabledReason})</small> : null}
                </td>
              </tr>
              <tr>
                <td>Started</td>
                <td>{a.activatedAt ? fmt(a.activatedAt) : `not yet – ${a.pendingHours ?? 0} h available at the first login`}</td>
              </tr>
              <tr><td>Hours remaining</td><td><b>{a.role === 'owner' ? 'Unlimited' : remaining(a.remainingMs)}</b>{a.role !== 'owner' && <small> · {a.counting ? 'counting while connected' : 'paused'}</small>}</td></tr>
            </tbody>
          </table>
          {a.role !== 'owner' && <>
            <div className="sp-form sp-form--inline">
              <label>Hours to adjust<input type="number" min="0.01" max="87600" step="any" value={addHours} onChange={e=>{setAddHours(e.target.value);adjustment.current=null;}} /></label>
              {[1,-1].map(sign=><button key={sign} type="button" className={`btn btn--sm${sign===1?' btn--primary':''}`} disabled={busy || !(Number(addHours)>0) || Number(addHours)>87600}
                onClick={()=>{const delta=sign*Number(addHours);if(adjustment.current?.delta!==delta)adjustment.current={delta,key:randomId('hours_')};const request=adjustment.current;
                  void act(async()=>{await api.post(`/api/admin/accounts/${id}/hours`,{deltaHours:request.delta,idempotencyKey:request.key});adjustment.current=null;});}}>
                {sign===1?'Add hours':'Remove hours'}
              </button>)}
            </div>
            {a.activatedAt===null && <button type="button" className="btn btn--sm" disabled={busy} onClick={()=>void act(()=>api.post(`/api/admin/accounts/${id}/activate-now`,{idempotencyKey:randomId('act_')}))}>Enable now</button>}
            <p className="lab__hint">Time counts while any signed-in page is connected, including background tabs. Closing all pages pauses it. Multiple tabs use the balance once. Removing more than the balance sets it to zero.</p>
          </>}

          <h4>Engines</h4>
          <EngineChecks value={engineSel} onChange={setEngineSel} engines={engines} names={names} />
          <button type="button" className="btn btn--sm btn--primary" disabled={busy || engineSel.length === 0} onClick={() => void act(() => api.put(`/api/admin/accounts/${id}/engines`, { engineIds: engineSel }))}>
            Save engines
          </button>
        </div>

        <div>
          <h4>Account</h4>
          <div className="sp-form">
            <label>
              Username
              <div className="sp-row">
                <input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" pattern="[a-z0-9][a-z0-9._-]{2,31}" />
                <button type="button" className="btn btn--sm" disabled={busy || newUsername.trim().toLowerCase() === a.username} onClick={() => void act(() => api.patch(`/api/admin/accounts/${id}`, { username: newUsername }))}>
                  Rename
                </button>
              </div>
            </label>
            <PasswordField label="New password" value={newPassword} onChange={setNewPassword} />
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
            <p className="lab__hint">A reset signs the tester out everywhere; they sign in again with the new password. Existing passwords are never displayed.</p>
            {a.role !== 'owner' &&
              (a.enabled ? (
                <button type="button" className="btn btn--sm sp-danger" disabled={busy} onClick={() => void act(() => api.patch(`/api/admin/accounts/${id}`, { enabled: false, disabledReason: null }))}>
                  Disable account
                </button>
              ) : (
                <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => void act(() => api.patch(`/api/admin/accounts/${id}`, { enabled: true, disabledReason: null }))}>
                  Enable account
                </button>
              ))}
          </div>

          {a.role !== 'owner' && <div className="sp-form">
            {!confirmDelete ? <button type="button" className="btn btn--sm sp-danger" disabled={busy} onClick={()=>setConfirmDelete(true)}>Delete account</button> : <div role="group" aria-label="Confirm account deletion">
              <p>Delete <b>{a.username}</b> permanently? This signs them out and deletes their account, remaining hours and saved games.</p>
              <label>Type username to delete<input value={deleteName} onChange={e=>setDeleteName(e.target.value)} autoComplete="off" /></label>
              <button type="button" className="btn btn--sm sp-danger" disabled={busy||deleteName!==a.username} onClick={()=>{
                setBusy(true);setError(null);
                void api.post(`/api/admin/accounts/${id}/delete`,{username:deleteName}).then(()=>{onChanged();onClose();},e=>setError(errorText(e))).finally(()=>setBusy(false));
              }}>Permanently delete account</button>
              <button type="button" className="btn btn--sm" disabled={busy} onClick={()=>{setConfirmDelete(false);setDeleteName('');}}>Cancel deletion</button>
            </div>}
          </div>}

          <button type="button" className="sp-link" onClick={() => setMore((v) => !v)}>
            {more ? 'Hide records' : 'Show records (logins, connection, changes)'}
          </button>
          {more && (
            <>
              <h4>Connection</h4>
              <p>
                <b>{PRESENCE_LABEL[d.presence?.status ?? 'logged_out']}</b>
                {d.presence?.lastSeenAt && <small> · last seen {fmt(d.presence.lastSeenAt)}</small>}
                <small> · {a.games} games saved</small>
              </p>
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
                      <td>
                        {l.ip ?? (l.ipRedactedAt ? 'removed (retention)' : '—')}
                        {l.region ? ` · ${l.region}` : ''}
                      </td>
                      <td>{l.device ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="lab__hint">Addresses are what the tunnel reported at login. Different addresses do not prove account sharing.</p>
              <h4>Reported tabs</h4>
              {d.tabs.length ? <table className="lab__table">
                <thead><tr><th>Last signal</th><th>State</th><th>Page</th><th>Tab</th></tr></thead>
                <tbody>{d.tabs.map((tab) => <tr key={tab.tabId}>
                  <td>{fmt(tab.lastHeartbeatAt)}</td><td>{tab.visible ? 'Visible' : 'Background'}</td><td>{tab.view}</td><td><code>{tab.tabId}</code></td>
                </tr>)}</tbody>
              </table> : <p className="lab__hint">No recent tab heartbeats.</p>}
              <p className="lab__hint">Tab state is browser-reported and the last heartbeat can be stale; it does not prove a page was physically open.</p>

              <h4>Sessions</h4>
              <table className="lab__table">
                <thead><tr><th>Started</th><th>Last seen</th><th>Status</th><th>Device</th></tr></thead>
                <tbody>{d.sessions.map((session) => <tr key={session.id}>
                  <td>{fmt(session.createdAt)}</td><td>{fmt(session.lastSeenAt)}</td>
                  <td>{session.live ? 'Live' : session.revokedReason ? `Ended · ${session.revokedReason}` : 'Expired'}</td>
                  <td>{session.device ?? '—'}</td>
                </tr>)}</tbody>
              </table>

              <h4>Activity timeline <small>({activityRows.length} shown · up to 500 recent records)</small></h4>
              <label>Filter activity<input type="search" value={activityFilter} onChange={(e) => setActivityFilter(e.target.value)} placeholder="Filter by event, game, session, or usage" /></label>
              <p className="lab__hint">Includes login/logout, game saves, timer connection starts/stops and balance snapshots, tab visibility changes, and admin adjustments. Visibility and page-leave signals are browser-reported; a missing leave signal cannot prove a tab stayed open.</p>
              <ul className="sp-audit">
                {activityRows.map((x, i) => (
                  <li key={x.id ?? i}>
                    <small>{fmt(x.at)}</small> <b>{x.action}</b> <small>{x.actorId === a.id ? ' · user' : x.actorId ? ' · admin' : ' · system'}</small> <code>{JSON.stringify(x.details)}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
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

// ---- site settings ----------------------------------------------------------------------------------------

function ConfigPanel({ onSaved }: { onSaved: () => void }) {
  const [cfg, setCfg] = useState<Record<string, unknown> | null>(null);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [url, setUrl] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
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
    }, (e: unknown) => setError(errorText(e)));
  }, []);
  if (!cfg) return <section className="lab__card">{error ? <p className="lab__error">{error}</p> : <p className="lab__hint">Loading…</p>}</section>;
  const save = async () => {
    setError(null);
    setSaved(false);
    try {
      await api.put('/api/admin/config', { site: { name }, instagram: { handle, url }, engine_names: names });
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
        {error && <p className="lab__error">{error}</p>}
        {saved && <p className="lab__hint">Saved.</p>}
        <button type="button" className="btn btn--primary" onClick={() => void save()}>
          Save
        </button>
      </div>
    </section>
  );
}

// ---- dashboard --------------------------------------------------------------------------------------------

export function AdminDashboard({ onBack }: { onBack: () => void }) {
  const auth = useAuth();
  const [tab, setTab] = useState<'testers' | 'settings' | 'records'>('testers');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<{ at: string; actorId: string | null; action: string; targetId: string | null; details: unknown }[]>([]);
  const mfaOk = !auth.me?.mfa?.required || auth.me.mfa.verified;

  const refresh = useCallback(async () => {
    if (!mfaOk) return;
    try {
      const [o, a] = await Promise.all([api.get<Overview>('/api/admin/overview'), api.get<{ accounts: AccountView[] }>('/api/admin/accounts')]);
      setOverview(o);
      setAccounts(a.accounts);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [mfaOk]);

  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (!mfaOk) return;
    const id = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(id);
  }, [mfaOk, refresh]);
  useEffect(() => {
    if (tab !== 'records' || !mfaOk) return;
    void api.get<{ entries: typeof audit }>('/api/admin/audit').then((r) => setAudit(r.entries), (e: unknown) => setError(errorText(e)));
  }, [tab, mfaOk]);

  const names = overview?.engineNames ?? {};
  const engines = overview?.engines ?? [];
  const testers = useMemo(() => accounts.filter((a) => a.id !== auth.me?.account.id), [accounts, auth.me]);

  return (
    <div className="lab sp-doc sp-admin">
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Play
        </button>
        <h2>Dashboard</h2>
        <span className="lab__sub">{overview ? `${overview.customers} testers · ${overview.active} active · ${overview.connected} connected` : ''}</span>
        <nav className="sp-tabs sp-tabs--admin">
          {(['testers', 'settings', 'records'] as const).map((t) => (
            <button key={t} type="button" className={`sp-tab${tab === t ? ' is-on' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
      </div>
      {error && <p className="lab__error">{error}</p>}
      {!mfaOk && <MfaPanel required={true} enrolled={false} />}

      {mfaOk && tab === 'testers' && (
        <>
          <div className="lab__form sp-filters">
            <span className="lab__hint">Engines online: {engines.filter((e) => e.available).map((e) => names[e.id] ?? e.id).join(', ') || 'none'}</span>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? 'Hide form' : 'New account'}
            </button>
          </div>
          {showCreate && overview && <CreateAccount engines={engines} names={names} identityEmailRequired={overview.identityEmailRequired} onCreated={() => void refresh()} />}
          {selected && <AccountDetail id={selected} engines={engines} names={names} onClose={() => setSelected(null)} onChanged={() => void refresh()} />}
          <section className="lab__card">
            <div className="lab__tablewrap">
              <table className="lab__table sp-table">
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Engines</th>
                    <th>Status</th>
                    <th>Time left</th>
                    <th>Connection</th>
                    <th>Last login</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {testers.map((a) => (
                    <tr key={a.id} className={!a.enabled ? 'is-off' : ''}>
                      <td>
                        <b>{a.username}</b>
                        {a.role === 'owner' && <small> owner</small>}
                      </td>
                      <td>{a.engines.map((e) => names[e] ?? e).join(', ') || '—'}</td>
                      <td>{statusOf(a)}</td>
                      <td>{!a.enabled ? '—' : a.access === 'active' ? remaining(a.remainingMs) : a.access === 'pending_activation' ? `${a.pendingHours ?? 0} h at first login` : '—'}</td>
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
            {testers.length === 0 && <p className="lab__hint">No testers yet – use “New account”.</p>}
          </section>
        </>
      )}

      {mfaOk && tab === 'settings' && (
        <>
          <MfaPanel required={auth.me?.mfa?.required ?? false} enrolled={auth.me?.mfa?.enrolled ?? false} />
          <ConfigPanel onSaved={() => void refresh()} />
          {overview && (
            <section className="lab__card">
              <h3>Server</h3>
              <p className="lab__hint">
                Engine workers: {overview.pool.inline ? 'inline' : overview.pool.workers} · queued: {overview.pool.queued}
                {overview.identityEmailRequired ? ' · accounts need a private identity e-mail (no identity domain configured)' : ''}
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

      {mfaOk && tab === 'records' && (
        <>
          <section className="lab__card">
            <h3>Who is connected</h3>
            <p className="lab__hint">Heartbeats every {auth.me?.site.heartbeatSeconds ?? 25} s; a tab counts as lost after {auth.me?.site.staleSeconds ?? 90} s without one. Browser suspension and network loss make this stale – it is never proof of play.</p>
            <table className="lab__table sp-table">
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Connection</th>
                  <th>Tabs</th>
                  <th>Screens</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {testers.map((a) => (
                  <tr key={a.id}>
                    <td>{a.username}</td>
                    <td className={`sp-presence sp-presence--${a.presence.status}`}>{PRESENCE_LABEL[a.presence.status]}</td>
                    <td>{a.presence.tabs}</td>
                    <td>{a.presence.views.join(', ')}</td>
                    <td>{fmt(a.presence.lastSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="lab__card">
            <h3>Changes</h3>
            <ul className="sp-audit">
              {audit.map((x, i) => (
                <li key={i}>
                  <small>{fmt(x.at)}</small> <b>{x.action}</b> {x.targetId ? <span>{accounts.find((a) => a.id === x.targetId)?.username ?? x.targetId}</span> : null} <code>{JSON.stringify(x.details)}</code>
                </li>
              ))}
              {audit.length === 0 && <li className="lab__hint">Nothing yet.</li>}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

