import { useState, type FormEvent } from 'react';
import { ApiError } from '../api';
import { authStore, useAuth } from '../authStore';
import { navigate } from '../router';

export function InstagramLink({ className = 'btn' }: { className?: string }) {
  const { site } = useAuth();
  const handle = site?.instagram.handle || '';
  const url = site?.instagram.url || (handle ? `https://instagram.com/${handle.replace(/^@/, '')}` : '');
  if (!url) return null;
  return (
    <a className={className} href={url} target="_blank" rel="noopener noreferrer">
      DM {handle || 'us'} on Instagram
    </a>
  );
}

export function LoginScreen() {
  const auth = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfa, setMfa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const siteName = auth.site?.name ?? '52 Private';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await authStore.login(username.trim(), password, mfa ? code.trim() : undefined);
      if (!r.ok) {
        setMfa(true);
        setError(null);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.code === 'RATE_LIMITED' ? 'Too many attempts. Please wait a few minutes and try again.' : err.code === 'NETWORK' || err.code === 'TIMEOUT' ? 'Connection problem. Check your network and try again.' : 'Invalid username or password.');
      } else setError('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sp-center">
      <form className="sp-card sp-login" onSubmit={submit}>
        <h1 className="sp-logo">{siteName}</h1>
        <p className="sp-muted">Private access. Sign in with the account you were given.</p>
        {auth.notice && <p className="sp-notice">{auth.notice}</p>}
        <label className="sp-field">
          <span>Username</span>
          <input name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} required disabled={mfa} />
        </label>
        <label className="sp-field">
          <span>Password</span>
          <input name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={mfa} />
        </label>
        {mfa && (
          <label className="sp-field">
            <span>Authenticator code</span>
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </label>
        )}
        {error && (
          <p className="sp-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn--primary sp-wide" disabled={busy}>
          {busy ? 'Signing in…' : mfa ? 'Verify' : 'Sign in'}
        </button>
        {mfa && (
          <button type="button" className="sp-link" onClick={() => (setMfa(false), setCode(''))}>
            back
          </button>
        )}
        <div className="sp-login__foot">
          <p className="sp-muted">No account, or need to renew? Accounts are created by hand after you message us.</p>
          <InstagramLink className="btn sp-wide" />
          <button type="button" className="sp-link" onClick={() => navigate('lobby')}>Player lobby</button>
          <button type="button" className="sp-link" onClick={() => navigate('privacy')}>
            Privacy
          </button>
        </div>
      </form>
    </div>
  );
}

