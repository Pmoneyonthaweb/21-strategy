/** HTTP access boundaries with a small repository double; no live database or credentials required. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { issueToken } from '../src/auth/sessions';
import { RateLimiter } from '../src/auth/rateLimit';
import { silentLogger } from '../src/log';
import type { AccountRow, SessionRow } from '../src/db/repo';
import type { ServerContext } from '../src/services/context';

const config = loadConfig({ NODE_ENV: 'test', DEV_INMEMORY: '1', ADMIN_MFA_REQUIRED: 'true' });
const accounts = new Map<string, AccountRow>();
const sessions = new Map<string, SessionRow>();
const ownerId = randomUUID();
let base: string;
let server: Server;
let dist: string;
let customer: string;
let ownerBeforeMfa: string;
let ownerAfterMfa: string;

function fixture(role: 'owner' | 'customer', aal: 'aal1' | 'aal2', id = randomUUID()): string {
  const now = new Date();
  const expires = new Date(now.getTime() + 86_400_000);
  accounts.set(id, { id, username: role, role, enabled: true, identity_email: 'unused', disabled_reason: null,
    plan_preset: 'regular', duration_kind: 'daily', activation_mode: 'immediate', pending_hours: null,
    activated_at: now, expires_at: expires, remaining_ms: 86400000, usage_version: 0, usage_updated_at: now, usage_lease_until: null, max_sessions: null, payment_ref: null, note: null,
    created_by: null, created_at: now, updated_at: now });
  const token = issueToken(config.SESSION_SECRET!, randomUUID());
  sessions.set(token.sessionId, { id: token.sessionId, account_id: id, token_hash: token.tokenHash, aal,
    created_at: now, last_seen_at: now, absolute_expires_at: expires, idle_expires_at: expires,
    revoked_at: null, revoked_reason: null, ip: null, user_agent: null, device_label: null });
  return `${config.COOKIE_NAME}=${token.cookieValue}`;
}

function get(route: string, cookie?: string): Promise<Response> {
  return fetch(base + route, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
}

beforeAll(async () => {
  customer = fixture('customer', 'aal1');
  ownerBeforeMfa = fixture('owner', 'aal1', ownerId);
  ownerAfterMfa = fixture('owner', 'aal2', ownerId);
  const repo = {
    findLiveSession: async (id: string) => sessions.get(id) ?? null,
    findSession: async (id: string) => sessions.get(id) ?? null,
    getAccount: async (id: string) => accounts.get(id) ?? null,
    now: async () => new Date(), allConfig: async () => ({}),
    getConfig: async () => null, getEngines: async () => [],
  } as unknown as ServerContext['repo'];
  const ctx: ServerContext = { config, repo, auth: {} as ServerContext['auth'], engines: {} as ServerContext['engines'], limiter: new RateLimiter(), log: silentLogger };
  dist = mkdtempSync(path.join(os.tmpdir(), '52p-private-entry-'));
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>Login shell</title>');
  const app = createApp(ctx, { staticDir: dist });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (dist) rmSync(dist, { recursive: true, force: true });
});

describe('private owner entry over HTTP', () => {
  it('allows the exact bookmark to show login, with no aliases or redirects from guessed URLs', async () => {
    const entry = await get(config.adminPath);
    expect(entry.status).toBe(200);
    expect(entry.headers.get('cache-control')).toBe('no-store');
    expect(entry.headers.get('x-robots-tag')).toContain('noindex');
    expect(await entry.text()).not.toContain(config.adminPath);
    for (const route of ['/admin', '/admin/settings', '/Admin', '/owner/guess', `${config.adminPath}/`, `${config.adminPath}/extra`]) {
      const res = await get(route);
      expect(res.status, route).toBe(404);
      expect(res.headers.get('location'), route).toBeNull();
      expect(await res.text(), route).not.toContain(config.adminPath);
    }
  });

  it('returns the bookmark only to owners, including those completing first-time MFA', async () => {
    expect((await get('/api/me')).status).toBe(401);
    expect(JSON.stringify(await (await get('/api/site')).json())).not.toContain(config.adminPath);
    expect(await (await get('/api/me', customer)).json()).not.toHaveProperty('adminPath');
    for (const cookie of [ownerBeforeMfa, ownerAfterMfa]) {
      expect(await (await get('/api/me', cookie)).json()).toHaveProperty('adminPath', config.adminPath);
    }
  });

  it('enforces database owner status and MFA on the admin API independently of the bookmark', async () => {
    expect((await get('/api/admin/config')).status).toBe(401);
    expect((await get('/api/admin/config', customer)).status).toBe(403);
    const pending = await get('/api/admin/config', ownerBeforeMfa);
    expect(pending.status).toBe(403);
    expect(await pending.json()).toHaveProperty('code', 'MFA_REQUIRED');
    expect((await get('/api/admin/config', ownerAfterMfa)).status).toBe(200);
    accounts.set(ownerId, { ...accounts.get(ownerId)!, enabled: false });
    try {
      expect((await get('/api/admin/config', ownerAfterMfa)).status).toBe(403);
    } finally {
      accounts.set(ownerId, { ...accounts.get(ownerId)!, enabled: true });
    }
  });
});

