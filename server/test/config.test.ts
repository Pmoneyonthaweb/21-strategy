/** Production can never run insecure, and the engine-worker setting is never ambiguous. */
import { describe, expect, it } from 'vitest';
import { loadConfig, resolveEngineWorkers } from '../src/config';

const PROD = {
  NODE_ENV: 'production',
  APP_ORIGIN: 'https://example-52.onrender.com',
  DATABASE_URL: 'postgresql://u:p@db.example.net:5432/postgres',
  SUPABASE_URL: 'https://abc.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_x',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x',
  SESSION_SECRET: 'a-real-looking-session-secret-with-enough-length-0123',
};

describe('production guards', () => {
  it('keeps the owner bookmark stable and server-configurable, and rejects public or malformed paths', () => {
    const original = loadConfig(PROD).adminPath;
    expect(original).toMatch(/^\/owner\/[a-f0-9]{64}$/);
    expect(loadConfig(PROD).adminPath).toBe(original);
    expect(loadConfig({ ...PROD, SESSION_SECRET: `${PROD.SESSION_SECRET}-rotated` }).adminPath).not.toBe(original);
    const custom = '/owner/0123456789abcdef0123456789abcdef';
    expect(loadConfig({ ...PROD, ADMIN_PATH: custom }).adminPath).toBe(custom);
    expect(loadConfig({ ...PROD, ADMIN_PATH: '' }).adminPath).toBe(original);
    for (const path of ['/admin', '/api/admin', '/', '/owner/short', `${custom}/extra`, `${custom}?token=x`, `https://example.com${custom}`]) {
      expect(() => loadConfig({ ...PROD, ADMIN_PATH: path })).toThrow(/ADMIN_PATH/);
    }
  });
  it('accepts a complete production environment with secure defaults forced on', () => {
    const c = loadConfig(PROD);
    expect(c.isProduction).toBe(true);
    expect(c.cookieSecure).toBe(true);
    expect(c.adminMfaRequired).toBe(true);
    expect(c.inMemory).toBe(false);
    // production never derives an identity domain from the (possibly foreign, possibly changing) hostname
    expect(c.identityDomain).toBeNull();
    expect(loadConfig({ ...PROD, INTERNAL_IDENTITY_DOMAIN: 'id.example.net' }).identityDomain).toBe('id.example.net');
    // outside production only the fixed local placeholder, never the hosting hostname
    expect(loadConfig({ ...PROD, NODE_ENV: 'development' }).identityDomain).toBe('id.52private.local.dev');
  });
  it('a client-address header is only accepted together with a loopback bind in production', () => {
    expect(() => loadConfig({ ...PROD, CLIENT_IP_HEADER: 'cf-connecting-ip' })).toThrow(/HOST=127.0.0.1/);
    expect(() => loadConfig({ ...PROD, CLIENT_IP_HEADER: 'cf-connecting-ip', HOST: '0.0.0.0' })).toThrow(/HOST=127.0.0.1/);
    expect(loadConfig({ ...PROD, CLIENT_IP_HEADER: 'cf-connecting-ip', HOST: '127.0.0.1' }).CLIENT_IP_HEADER).toBe('cf-connecting-ip');
  });
  it('refuses the development provider, insecure cookies, disabled MFA, placeholders and http origins', () => {
    expect(() => loadConfig({ ...PROD, DEV_INMEMORY: '1' })).toThrow(/DEV_INMEMORY/);
    expect(() => loadConfig({ ...PROD, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
    expect(() => loadConfig({ ...PROD, ADMIN_MFA_REQUIRED: 'false' })).toThrow(/ADMIN_MFA_REQUIRED/);
    expect(() => loadConfig({ ...PROD, SESSION_SECRET: 'CHANGE-ME-TO-AT-LEAST-32-RANDOM-CHARACTERS' })).toThrow(/placeholder/);
    expect(() => loadConfig({ ...PROD, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_PLACEHOLDER' })).toThrow(/placeholder/);
    expect(() => loadConfig({ ...PROD, APP_ORIGIN: 'http://example-52.onrender.com' })).toThrow(/https/);
    expect(() => loadConfig({ ...PROD, SUPABASE_ANON_KEY: undefined })).toThrow(/SUPABASE_ANON_KEY/);
  });
  it('HOST and the trusted client headers are optional and validated', () => {
    expect(loadConfig(PROD).HOST).toBeUndefined();
    const c = loadConfig({ ...PROD, HOST: '127.0.0.1', TRUST_PROXY: '1', CLIENT_IP_HEADER: 'cf-connecting-ip', CLIENT_REGION_HEADER: 'cf-ipcountry' });
    expect([c.HOST, c.TRUST_PROXY, c.CLIENT_IP_HEADER, c.CLIENT_REGION_HEADER]).toEqual(['127.0.0.1', 1, 'cf-connecting-ip', 'cf-ipcountry']);
    expect(loadConfig({ ...PROD, HOST: '', CLIENT_IP_HEADER: '' }).CLIENT_IP_HEADER).toBeUndefined();
    expect(() => loadConfig({ ...PROD, CLIENT_IP_HEADER: 'not a header' })).toThrow(/CLIENT_IP_HEADER/);
  });
  it('ENGINE_WORKERS: "1" = one thread, "0" = inline, empty = automatic (cpus − 1, 1…4)', () => {
    expect(loadConfig({ ...PROD, ENGINE_WORKERS: '1' }).engineWorkers).toBe(1);
    expect(loadConfig({ ...PROD, ENGINE_WORKERS: '0' }).engineWorkers).toBe(0);
    expect(loadConfig({ ...PROD, ENGINE_WORKERS: '3' }).engineWorkers).toBe(3);
    expect(loadConfig({ ...PROD, ENGINE_WORKERS: '' }).ENGINE_WORKERS).toBe('auto');
    expect(resolveEngineWorkers('auto', 1)).toBe(1);
    expect(resolveEngineWorkers('auto', 2)).toBe(1);
    expect(resolveEngineWorkers('auto', 12)).toBe(4);
    expect(() => loadConfig({ ...PROD, ENGINE_WORKERS: 'many' })).toThrow();
  });
  it('development without DEV_INMEMORY still needs the Supabase settings', () => {
    expect(() => loadConfig({ NODE_ENV: 'development' })).toThrow(/Missing required/);
    const dev = loadConfig({ NODE_ENV: 'development', DEV_INMEMORY: '1' });
    expect(dev.inMemory).toBe(true);
    expect(dev.cookieSecure).toBe(false);
  });
});
