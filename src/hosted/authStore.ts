/**
 * Who is signed in and what they may do. The subscription countdown is derived from the server's clock
 * (`access.expiresAt` against `serverNow` + the local monotonic offset); it is a display – every protected request
 * is re-checked by the server, and an ACCESS_EXPIRED / SESSION_REVOKED answer flips this store immediately.
 */
import { useSyncExternalStore } from 'react';
import type { LoginResponse, MeResponse, SiteInfo } from '../../shared/api';
import { api, ApiError, onApiError } from './api';

export type AuthPhase = 'loading' | 'anonymous' | 'signed_in';

export interface AuthSnapshot {
  readonly phase: AuthPhase;
  readonly me: MeResponse | null;
  readonly site: SiteInfo | null;
  /** serverNow − Date.now() at the last response, so `now()` follows the server clock. */
  readonly clockOffsetMs: number;
  /** Set when the server signed this session out (revoked, expired idle) – the login screen says so. */
  readonly notice: string | null;
}

const listeners = new Set<() => void>();
let snap: AuthSnapshot = { phase: 'loading', me: null, site: null, clockOffsetMs: 0, notice: null };

function publish(next: AuthSnapshot): void {
  snap = next;
  listeners.forEach((l) => l());
}

export function serverNow(): number {
  return Date.now() + snap.clockOffsetMs;
}

function offsetFrom(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t - Date.now() : snap.clockOffsetMs;
}

/** A heartbeat that started before a meter update must not overwrite the newer balance/counting state. */
function latestAccess(candidate: MeResponse['access'], accountId?: string): MeResponse['access'] {
  const current = snap.me?.access;
  if (accountId && accountId !== snap.me?.account.id) return candidate;
  if (!current || current.billingMode !== 'online' || candidate.billingMode !== 'online') return candidate;
  if ((candidate.version ?? 0) < (current.version ?? 0) || ((candidate.version ?? 0) === (current.version ?? 0) && Date.parse(candidate.serverNow)<Date.parse(current.serverNow))) return current;
  return candidate;
}
function latestMe(candidate: MeResponse): MeResponse {
  return {...candidate, access:latestAccess(candidate.access,candidate.account.id)};
}

export const authStore = {
  get: (): AuthSnapshot => snap,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  /** Called once at start-up: load the public site info and, if a cookie exists, the session. */
  async boot(): Promise<void> {
    let site: SiteInfo | null = null;
    try {
      site = await api.get<SiteInfo>('/api/site');
    } catch {
      site = null;
    }
    try {
      const me = latestMe(await api.get<MeResponse>('/api/me'));
      publish({ phase: 'signed_in', me, site: me.site, clockOffsetMs: me.access === snap.me?.access ? snap.clockOffsetMs : offsetFrom(me.access.serverNow), notice: null });
    } catch (error) {
      const notice = error instanceof ApiError && error.code === 'SESSION_REVOKED' ? 'You were signed out of this session.' : null;
      publish({ ...snap, phase: 'anonymous', me: null, site, notice });
    }
  },

  async login(username: string, password: string, code?: string): Promise<LoginResponse> {
    const r = await api.post<LoginResponse>('/api/auth/login', { username, password, code: code || undefined });
    if (r.ok) publish({ phase: 'signed_in', me: r.me, site: r.me.site, clockOffsetMs: offsetFrom(r.me.access.serverNow), notice: null });
    return r;
  },

  async logout(): Promise<void> {
    try {
      await api.post('/api/auth/logout');
    } catch {
      /* the cookie is cleared by the server on success; on failure the next request will say */
    }
    publish({ ...snap, phase: 'anonymous', me: null, notice: null });
  },

  /** Re-read /api/me (after a renewal, on focus, or when a countdown reaches zero). */
  async refresh(): Promise<MeResponse | null> {
    try {
      const me = latestMe(await api.get<MeResponse>('/api/me'));
      publish({ ...snap, phase: 'signed_in', me, site: me.site, clockOffsetMs: me.access === snap.me?.access ? snap.clockOffsetMs : offsetFrom(me.access.serverNow) });
      return me;
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'UNAUTHENTICATED' || error.code === 'SESSION_REVOKED')) {
        publish({ ...snap, phase: 'anonymous', me: null, notice: error.code === 'SESSION_REVOKED' ? 'You were signed out of this session.' : null });
      }
      return null;
    }
  },

  /** A heartbeat or engine answer told us the access state changed. */
  applyAccess(access: MeResponse['access']): void {
    if (!snap.me) return;
    access = latestAccess(access);
    if(access === snap.me.access) return;
    publish({ ...snap, me: { ...snap.me, access }, clockOffsetMs: offsetFrom(access.serverNow) });
  },

  markMfaVerified(): void {
    if (!snap.me?.mfa) return;
    publish({ ...snap, me: { ...snap.me, mfa: { ...snap.me.mfa, enrolled: true, verified: true } } });
  },
};

// Global reactions: the server is the authority on sessions and access.
onApiError((error) => {
  if (snap.phase !== 'signed_in') return;
  if (error.code === 'UNAUTHENTICATED' || error.code === 'SESSION_REVOKED') {
    publish({ ...snap, phase: 'anonymous', me: null, notice: error.code === 'SESSION_REVOKED' ? 'You were signed out of this session.' : 'Please sign in again.' });
  } else if (error.code === 'ACCESS_TIMER_OFFLINE' || error.code === 'ACCESS_EXPIRED' || error.code === 'ACCESS_DISABLED' || error.code === 'ACCESS_PENDING') {
    void authStore.refresh();
  }
});

export function useAuth(): AuthSnapshot {
  return useSyncExternalStore(authStore.subscribe, authStore.get, authStore.get);
}

