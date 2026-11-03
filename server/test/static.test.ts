/** The static server only ever serves dist/: no source, engine, env or server files are reachable over HTTP. */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { silentLogger } from '../src/log';
import { Repo } from '../src/db/repo';
import { MemoryAuthProvider } from '../src/auth/provider';
import { RateLimiter } from '../src/auth/rateLimit';
import { EnginePool } from '../src/engine/pool';
import { createTestDb, type TestDb } from './testDb';

let db: TestDb;
let base: string;
let close: () => Promise<void>;
let adminPath: string;

beforeAll(async () => {
  db = await createTestDb();
  const dist = mkdtempSync(path.join(os.tmpdir(), '52p-dist-'));
  mkdirSync(path.join(dist, 'assets'));
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>shell</title>');
  writeFileSync(path.join(dist, 'assets', 'app.js'), 'console.log(1)');
  // a secret-looking file next to dist must never be served either
  writeFileSync(path.join(dist, '..', 'secret.env'), 'SUPABASE_SERVICE_ROLE_KEY=nope');
  const config = loadConfig({ NODE_ENV: 'test', DEV_INMEMORY: '1', SESSION_SECRET: 'test-secret-test-secret-test-secret-0123456789', ENGINE_WORKERS: '0' });
  adminPath = config.adminPath;
  const engines = new EnginePool({ workers: 0 });
  const app = createApp({ config, repo: new Repo(db.pool), auth: new MemoryAuthProvider(), engines, limiter: new RateLimiter(), log: silentLogger }, { staticDir: dist });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await engines.close();
    await db.close();
  };
});
afterAll(() => close());

describe('static serving', () => {
  it('serves the shell and hashed assets for known app routes', async () => {
    expect((await fetch(`${base}/`)).status).toBe(200);
    expect((await fetch(`${base}/lobby`)).status).toBe(200);
    expect(await (await fetch(`${base}/assets/app.js`)).text()).toBe('console.log(1)');
    const r = await fetch(`${base}/history`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('shell');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('serves only the exact private bookmark and never redirects guesses or /admin to it', async () => {
    const entry = await fetch(`${base}${adminPath}`);
    expect(entry.status).toBe(200);
    expect(await entry.text()).not.toContain(adminPath);
    expect(entry.headers.get('cache-control')).toBe('no-store');
    expect(entry.headers.get('x-robots-tag')).toContain('noindex');
    for (const p of ['/admin', '/admin/settings', '/Admin', '/owner/guess', `${adminPath}/`, `${adminPath}/extra`]) {
      const r = await fetch(`${base}${p}`, { redirect: 'manual' });
      expect(r.status, p).toBe(404);
      expect(r.headers.get('location'), p).toBeNull();
      expect(await r.text(), p).not.toContain(adminPath);
    }
  });
  it('never exposes server source, engine files, env files or anything outside dist', async () => {
    for (const p of ['/server/src/engine/registry.ts', '/src/strategies/generated/maze-lin-v2a.ts', '/.env', '/secret.env', '/../secret.env', '/assets/../../secret.env', '/package.json', '/server/dist/engineWorker.js']) {
      const r = await fetch(`${base}${p}`);
      const text = await r.text();
      expect(text, p).not.toMatch(/SUPABASE|weights|registry|nope/);
      expect([200, 404], p).toContain(r.status);
      if (r.status === 200) expect(text, p).toContain('shell'); // the SPA fallback, never the file
    }
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  });
  it('sets the security headers', async () => {
    const r = await fetch(`${base}/`);
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'self'/);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

