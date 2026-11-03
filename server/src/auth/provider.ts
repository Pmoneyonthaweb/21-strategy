/**
 * THE CREDENTIAL STORE. Supabase Auth keeps the passwords (and the owner's TOTP factor); this server never sees a
 * hash and never stores a password. Customers never talk to Supabase: the browser only knows this server.
 *
 * Identities are opaque: `<account id>@<INTERNAL_IDENTITY_DOMAIN>`. No mail is ever sent to them (the server
 * creates users with `email_confirm: true` through the admin API, and the project's e-mail templates / signups
 * are disabled – docs/hosted/DEPLOY.md).
 *
 * `MemoryAuthProvider` is the test double with identical semantics (passwords, sign-in, TOTP factors).
 */
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { generateTotpSecret, totpUri, totpVerify } from './totp';

export interface AuthSession {
  readonly accessToken: string;
  readonly refreshToken: string;
}

export interface MfaStatus {
  /** A verified TOTP factor exists. */
  readonly enrolled: boolean;
  readonly factorId: string | null;
  /** An enrolment was started but never verified (can be finished or discarded). */
  readonly pendingFactorId: string | null;
}

export interface AuthProvider {
  createUser(email: string, password: string): Promise<{ id: string }>;
  setPassword(id: string, password: string): Promise<void>;
  deleteUser(id: string): Promise<void>;
  /** Password check. Null on any failure (unknown identity, wrong password, provider error) – the caller never learns which. */
  signIn(email: string, password: string): Promise<AuthSession | null>;
  mfaStatus(session: AuthSession): Promise<MfaStatus>;
  mfaEnroll(session: AuthSession, friendlyName: string): Promise<{ factorId: string; secret: string; uri: string }>;
  /** Challenge + verify a code for a factor. True = the code was right (and an unverified factor is now verified). */
  mfaVerify(session: AuthSession, factorId: string, code: string): Promise<boolean>;
  mfaUnenroll(session: AuthSession, factorId: string): Promise<void>;
}

export function identityEmail(accountId: string, domain: string): string {
  return `${accountId}@${domain}`;
}

// ---------------------------------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------------------------------

export interface SupabaseAuthOptions {
  readonly url: string;
  readonly anonKey: string;
  readonly serviceRoleKey: string;
}

export class SupabaseAuthProvider implements AuthProvider {
  private readonly admin: SupabaseClient;

  constructor(private readonly opts: SupabaseAuthOptions) {
    this.admin = createClient(opts.url, opts.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  }

  /** A fresh, non-persisting client bound to a user's session (MFA calls need the user's own JWT). */
  private async userClient(session: AuthSession): Promise<SupabaseClient> {
    const c = createClient(this.opts.url, this.opts.anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { error } = await c.auth.setSession({ access_token: session.accessToken, refresh_token: session.refreshToken });
    if (error) throw new Error(`auth session rejected: ${error.message}`);
    return c;
  }

  async createUser(email: string, password: string): Promise<{ id: string }> {
    const { data, error } = await this.admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw new Error(`auth createUser failed: ${error?.message ?? 'no user returned'}`);
    return { id: data.user.id };
  }

  async setPassword(id: string, password: string): Promise<void> {
    const { error } = await this.admin.auth.admin.updateUserById(id, { password });
    if (error) throw new Error(`auth setPassword failed: ${error.message}`);
  }

  async deleteUser(id: string): Promise<void> {
    const { error } = await this.admin.auth.admin.deleteUser(id);
    if (error && error.status !== 404) throw new Error(`auth deleteUser failed: ${error.message}`);
  }

  async signIn(email: string, password: string): Promise<AuthSession | null> {
    try {
      const c = createClient(this.opts.url, this.opts.anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      const { data, error } = await c.auth.signInWithPassword({ email, password });
      if (error || !data.session) return null;
      return { accessToken: data.session.access_token, refreshToken: data.session.refresh_token };
    } catch {
      return null;
    }
  }

  async mfaStatus(session: AuthSession): Promise<MfaStatus> {
    const c = await this.userClient(session);
    const { data, error } = await c.auth.mfa.listFactors();
    if (error) throw new Error(`auth listFactors failed: ${error.message}`);
    const verified = data.totp.find((f) => f.status === 'verified') ?? null;
    const pending = data.all.find((f) => f.factor_type === 'totp' && f.status === 'unverified') ?? null;
    return { enrolled: verified !== null, factorId: verified?.id ?? null, pendingFactorId: pending?.id ?? null };
  }

  async mfaEnroll(session: AuthSession, friendlyName: string): Promise<{ factorId: string; secret: string; uri: string }> {
    const c = await this.userClient(session);
    const { data, error } = await c.auth.mfa.enroll({ factorType: 'totp', friendlyName });
    if (error || !data) throw new Error(`auth mfa enroll failed: ${error?.message ?? 'no data'}`);
    return { factorId: data.id, secret: data.totp.secret, uri: data.totp.uri };
  }

  async mfaVerify(session: AuthSession, factorId: string, code: string): Promise<boolean> {
    try {
      const c = await this.userClient(session);
      const { data, error } = await c.auth.mfa.challengeAndVerify({ factorId, code });
      return !error && !!data;
    } catch {
      return false;
    }
  }

  async mfaUnenroll(session: AuthSession, factorId: string): Promise<void> {
    const c = await this.userClient(session);
    const { error } = await c.auth.mfa.unenroll({ factorId });
    if (error) throw new Error(`auth mfa unenroll failed: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------------------------------
// In-memory (tests, DEV_INMEMORY)
// ---------------------------------------------------------------------------------------------------

interface MemUser {
  id: string;
  email: string;
  password: string;
  factors: { id: string; secret: string; verified: boolean }[];
}

export class MemoryAuthProvider implements AuthProvider {
  readonly users = new Map<string, MemUser>();
  /** Clock for TOTP (tests freeze it). */
  now: () => number = () => Date.now();

  private byToken(session: AuthSession): MemUser {
    const id = session.accessToken.startsWith('mem:') ? session.accessToken.slice(4) : '';
    const u = [...this.users.values()].find((x) => x.id === id);
    if (!u) throw new Error('auth session rejected');
    return u;
  }

  async createUser(email: string, password: string): Promise<{ id: string }> {
    if (this.users.has(email)) throw new Error('auth createUser failed: email already registered');
    const u: MemUser = { id: randomUUID(), email, password, factors: [] };
    this.users.set(email, u);
    return { id: u.id };
  }

  async setPassword(id: string, password: string): Promise<void> {
    const u = [...this.users.values()].find((x) => x.id === id);
    if (!u) throw new Error('auth setPassword failed: no such user');
    u.password = password;
  }

  async deleteUser(id: string): Promise<void> {
    for (const [k, u] of this.users) if (u.id === id) this.users.delete(k);
  }

  async signIn(email: string, password: string): Promise<AuthSession | null> {
    const u = this.users.get(email);
    if (!u || u.password !== password) return null;
    return { accessToken: `mem:${u.id}`, refreshToken: `memr:${u.id}` };
  }

  async mfaStatus(session: AuthSession): Promise<MfaStatus> {
    const u = this.byToken(session);
    const verified = u.factors.find((f) => f.verified) ?? null;
    const pending = u.factors.find((f) => !f.verified) ?? null;
    return { enrolled: verified !== null, factorId: verified?.id ?? null, pendingFactorId: pending?.id ?? null };
  }

  async mfaEnroll(session: AuthSession, friendlyName: string): Promise<{ factorId: string; secret: string; uri: string }> {
    const u = this.byToken(session);
    const f = { id: randomUUID(), secret: generateTotpSecret(), verified: false };
    u.factors = [...u.factors.filter((x) => x.verified), f];
    return { factorId: f.id, secret: f.secret, uri: totpUri(f.secret, '52 Private', friendlyName) };
  }

  async mfaVerify(session: AuthSession, factorId: string, code: string): Promise<boolean> {
    const u = this.byToken(session);
    const f = u.factors.find((x) => x.id === factorId);
    if (!f) return false;
    if (!totpVerify(f.secret, code, this.now())) return false;
    f.verified = true;
    return true;
  }

  async mfaUnenroll(session: AuthSession, factorId: string): Promise<void> {
    const u = this.byToken(session);
    u.factors = u.factors.filter((x) => x.id !== factorId);
  }
}

