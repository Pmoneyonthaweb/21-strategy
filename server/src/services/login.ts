/**
 * LOGIN. Username → account row (server-side only) → opaque identity → Supabase password check → (owner: TOTP)
 * → first-login activation (atomic) → device limit → server session + cookie → login record.
 * Every failure is the same generic answer to the caller.
 */
import { randomBytes } from 'node:crypto';
import { identityEmail } from '../auth/provider';
import { deviceLabel, issueToken } from '../auth/sessions';
import type { AccountRow, SessionRow } from '../db/repo';
import type { ServerContext } from './context';

export interface LoginInput {
  readonly username: string;
  readonly password: string;
  readonly code?: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export type LoginOutcome =
  | { readonly kind: 'ok'; readonly account: AccountRow; readonly session: SessionRow; readonly cookieValue: string; readonly activatedNow: boolean }
  | { readonly kind: 'mfa_required' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'rate_limited'; readonly retryAfterMs: number };

/** Per address: generous, so an office / family behind one NAT is slowed down, never locked out. Per username: tight. */
const LOGIN_IP_LIMIT = 60;
const LOGIN_USER_LIMIT = 8;
const LOGIN_WINDOW_MS = 15 * 60_000;

export async function login(ctx: ServerContext, input: LoginInput): Promise<LoginOutcome> {
  const username = input.username.trim().toLowerCase();
  const ipKey = `login:ip:${input.ip ?? 'unknown'}`;
  const userKey = `login:user:${username}`;
  const byIp = ctx.limiter.check(ipKey, LOGIN_IP_LIMIT, LOGIN_WINDOW_MS);
  if (!byIp.ok) return { kind: 'rate_limited', retryAfterMs: byIp.retryAfterMs };
  const byUser = ctx.limiter.check(userKey, LOGIN_USER_LIMIT, LOGIN_WINDOW_MS);
  if (!byUser.ok) return { kind: 'rate_limited', retryAfterMs: byUser.retryAfterMs };

  const account = await ctx.repo.getAccountByUsername(username);
  // unknown username: still perform a password check against a non-existent identity so the timing is similar
  const identity = account ? account.identity_email : identityEmail(`u${randomBytes(16).toString('hex')}`, ctx.config.identityDomain);
  const providerSession = await ctx.auth.signIn(identity, input.password);
  if (!account || !providerSession) return { kind: 'invalid' };

  let aal: 'aal1' | 'aal2' = 'aal1';
  if (account.role === 'owner') {
    const mfa = await ctx.auth.mfaStatus(providerSession);
    if (mfa.enrolled && mfa.factorId) {
      if (!input.code) return { kind: 'mfa_required' };
      const ok = await ctx.auth.mfaVerify(providerSession, mfa.factorId, input.code.trim());
      if (!ok) return { kind: 'invalid' };
      aal = 'aal2';
    }
  }

  ctx.limiter.reset(userKey);

  let current = account;
  let activatedNow = false;
  if (current.enabled && current.activation_mode === 'first_login' && current.activated_at === null) {
    const r = await ctx.repo.activateOnFirstLogin(current.id);
    current = r.account;
    activatedNow = r.activatedNow;
  }

  // device limit: the oldest live sessions make room for the new one (tabs of one browser share a session)
  if (current.max_sessions !== null) {
    const live = await ctx.repo.listLiveSessions(current.id);
    const excess = live.length - current.max_sessions + 1;
    for (let i = 0; i < excess; i++) await ctx.repo.revokeSession(live[i]!.id, 'device limit');
  }

  const label = deviceLabel(input.userAgent ?? undefined);
  const placeholder = await ctx.repo.createSession({
    accountId: current.id,
    tokenHash: `pending:${randomBytes(16).toString('hex')}`,
    aal,
    ip: input.ip,
    userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null,
    deviceLabel: label,
    absoluteHours: ctx.config.SESSION_ABSOLUTE_DAYS * 24,
    idleHours: ctx.config.SESSION_IDLE_HOURS,
  });
  const token = issueToken(ctx.config.SESSION_SECRET!, placeholder.id);
  await ctx.repo.pool.query('update app.sessions set token_hash = $2 where id = $1', [placeholder.id, token.tokenHash]);
  const session = { ...placeholder, token_hash: token.tokenHash };
  await ctx.repo.recordLogin({ accountId: current.id, sessionId: session.id, ip: input.ip, userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null, deviceLabel: label, region: null });
  ctx.log.info('login', { accountId: current.id, sessionId: session.id, aal, activatedNow });
  return { kind: 'ok', account: current, session, cookieValue: token.cookieValue, activatedNow };
}
