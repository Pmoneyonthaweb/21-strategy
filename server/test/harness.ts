import { closeUsageStreams } from '../src/http/routes/usage';
/**
 * Test harness: a real Express app on a random port, a fresh migrated embedded-Postgres database, the in-memory
 * credential store, the engine pool running inline. `client()` is a tiny fetch wrapper with a cookie jar and the
 * CSRF header, so tests drive the exact HTTP surface the browser uses.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { loadConfig, type ServerConfig } from '../src/config';
import { silentLogger } from '../src/log';
import { Repo } from '../src/db/repo';
import { MemoryAuthProvider } from '../src/auth/provider';
import { RateLimiter } from '../src/auth/rateLimit';
import { EnginePool } from '../src/engine/pool';
import type { ServerContext } from '../src/services/context';
import { createCustomer, type CreateCustomerInput } from '../src/services/accounts';
import { createTestDb, type TestDb } from './testDb';
import { CSRF_HEADER, CSRF_VALUE } from '../src/auth/csrf';

export interface Harness {
  readonly ctx: ServerContext;
  readonly db: TestDb;
  readonly auth: MemoryAuthProvider;
  readonly baseUrl: string;
  readonly repo: Repo;
  client(): Client;
  /** Create an account through the service layer (what the admin API calls) and return its password. */
  createAccount(input: Partial<CreateCustomerInput> & { username: string }): Promise<{ id: string; username: string; password: string }>;
  close(): Promise<void>;
}

export interface Client {
  cookie: string | null;
  readonly jar: Map<string, string>;
  get(path: string, headers?: Record<string, string>): Promise<Res>;
  post(path: string, body?: unknown, headers?: Record<string, string>): Promise<Res>;
  put(path: string, body?: unknown, headers?: Record<string, string>): Promise<Res>;
  patch(path: string, body?: unknown, headers?: Record<string, string>): Promise<Res>;
  del(path: string, headers?: Record<string, string>): Promise<Res>;
  login(username: string, password: string, code?: string): Promise<Res>;
}

export interface Res {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly headers: Headers;
}

export interface HarnessOptions {
  readonly env?: Partial<Record<string, string>>;
  /** Replace the engine pool (e.g. a slow or failing one). */
  readonly engines?: EnginePool;
  /** Reuse an existing database (simulates a backend restart / redeploy on the same data). */
  readonly db?: TestDb;
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const overrides = options.env ?? {};
  const ownsDb = !options.db;
  const db = options.db ?? (await createTestDb());
  const config: ServerConfig = loadConfig({
    NODE_ENV: 'test',
    DEV_INMEMORY: '1',
    SESSION_SECRET: 'test-secret-test-secret-test-secret-0123456789',
    ADMIN_MFA_REQUIRED: 'true',
    COOKIE_SECURE: 'false',
    ENGINE_WORKERS: '0',
    TRUST_PROXY: '1',
    ...overrides,
  });
  const auth = new MemoryAuthProvider();
  const repo = new Repo(db.pool);
  const engines = options.engines ?? new EnginePool({ workers: 0 });
  const ctx: ServerContext = { config, repo, auth, engines, limiter: new RateLimiter(), log: silentLogger };
  const app = createApp(ctx);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const streams = new Set<AbortController>();
  const client = (): Client => {
    let stream:AbortController|null=null;
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> => {
      if(method === 'POST' && path === '/api/engine/recommend' && !stream && jar.size>0){
        const me=await call('GET','/api/me');
        const account=me.body['account'] as {role?:string}|undefined;
        const access=me.body['access'] as {status?:string}|undefined;
        if(account?.role==='customer' && access?.status==='active'){
          stream=new AbortController();streams.add(stream);
          const response=await fetch(baseUrl+'/api/presence/usage',{method:'POST',headers:{'Content-Type':'application/json',[CSRF_HEADER]:CSRF_VALUE,origin:baseUrl,cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:JSON.stringify({tabId:'test_engine_tab'}),signal:stream.signal});
          if(response.ok)await response.body!.getReader().read();
        }
      }
      const h: Record<string, string> = { [CSRF_HEADER]: CSRF_VALUE, origin: baseUrl, ...headers };
      if (jar.size > 0) h['cookie'] = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      if (body !== undefined && !('content-type' in h)) h['content-type'] = 'application/json';
      const res = await fetch(baseUrl + path, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), redirect: 'manual' });
      for (const sc of res.headers.getSetCookie()) {
        const [pair, ...attrs] = sc.split(';');
        const [k, v] = pair!.split('=');
        const maxAge = attrs.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith('max-age='));
        if (maxAge && Number(maxAge.split('=')[1]) <= 0) jar.delete(k!);
        else jar.set(k!, v ?? '');
      }
      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        parsed = { raw: text };
      }
      return { status: res.status, body: parsed, headers: res.headers };
    };
    const c: Client = {
      get cookie() {
        return jar.get(config.COOKIE_NAME) ?? null;
      },
      set cookie(v: string | null) {
        if (v === null) jar.delete(config.COOKIE_NAME);
        else jar.set(config.COOKIE_NAME, v);
      },
      jar,
      get: (p, h) => call('GET', p, undefined, h),
      post: (p, b, h) => call('POST', p, b, h),
      put: (p, b, h) => call('PUT', p, b, h),
      patch: (p, b, h) => call('PATCH', p, b, h),
      del: (p, h) => call('DELETE', p, undefined, h),
      login: (username, password, code) => call('POST', '/api/auth/login', { username, password, code }),
    };
    return c;
  };

  return {
    ctx,
    db,
    auth,
    baseUrl,
    repo,
    client,
    async createAccount(input) {
      const created = await createCustomer(
        ctx,
        {
          planPreset: 'regular',
          durationKind: 'daily',
          activationMode: 'first_login',
          ...input,
        },
        null,
      );
      return { id: created.account.id, username: created.account.username, password: created.password };
    },
    async close() {
      for(const stream of streams)stream.abort();
      await closeUsageStreams(ctx);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await engines.close();
      if (ownsDb) await db.close();
    },
  };
}

