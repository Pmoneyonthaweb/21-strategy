/**
 * Server configuration – every value comes from the environment; nothing secret has a default. The schema is
 * the documentation (see .env.example, render.yaml and docs/hosted/DEPLOY.md).
 *
 * Production is never allowed to run insecure: DEV_INMEMORY (the in-memory credential store + seeded demo accounts),
 * COOKIE_SECURE=false and ADMIN_MFA_REQUIRED=false are REFUSED when NODE_ENV=production, not merely defaulted.
 */
import os from 'node:os';
import { createHmac } from 'node:crypto';
import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : /^(1|true|yes|on)$/i.test(v)));

const int = (def: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : Number(v)))
    .pipe(z.number().int().min(min).max(max));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(3000, 1, 65535),
  /** The public origin of the site (scheme + host), used for CSRF origin checks and cookie flags. */
  APP_ORIGIN: z.string().url().optional(),
  DATABASE_URL: z.string().min(1).optional(),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  /** ≥ 32 random characters: HMAC key of the session tokens (rotating it signs everyone out). */
  SESSION_SECRET: z.string().min(32).optional(),
  /**
   * Domain of the opaque internal auth identities `<random id>@<domain>`. Supabase Auth rejects the reserved TLDs
   * (.invalid, .example, .test, .localhost – verified against the live API on 2026-10-10), so this must be a real
   * domain under your control: by default `id.<host of APP_ORIGIN>` (e.g. id.52private.onrender.com). No mail is
   * ever sent to these addresses and they are never shown to anyone.
   */
  INTERNAL_IDENTITY_DOMAIN: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i)
      .optional(),
  ),
  /** Number of proxy hops whose X-Forwarded-For is trusted (Render: 1). 0 = never trust forwarded headers. */
  TRUST_PROXY: int(0, 0, 8),
  /** Interface to listen on. Unset = every interface (Render). Behind a local tunnel (cloudflared) set 127.0.0.1. */
  HOST: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  /**
   * Header that carries the real client address when a trusted proxy sets it authoritatively (Cloudflare:
   * `cf-connecting-ip`). Only honoured when TRUST_PROXY > 0; otherwise X-Forwarded-For (via Express) applies.
   */
  CLIENT_IP_HEADER: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[a-z0-9-]+$/i).optional()),
  /** Header with a coarse region code set by a trusted proxy (Cloudflare: `cf-ipcountry`); recorded with logins. */
  CLIENT_REGION_HEADER: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[a-z0-9-]+$/i).optional()),
  COOKIE_SECURE: bool,
  COOKIE_NAME: z.string().min(1).default('sp_session'),
  SESSION_IDLE_HOURS: int(24 * 7, 1, 24 * 365),
  SESSION_ABSOLUTE_DAYS: int(30, 1, 365),
  ADMIN_MFA_REQUIRED: bool,
  /** Optional bookmark-only owner route. Never put this in a VITE_* variable. */
  ADMIN_PATH: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().regex(/^\/owner\/[a-f0-9]{32,64}$/, 'use /owner/ followed by 32–64 random lowercase hex characters').optional(),
  ),
  /**
   * Engine worker threads: a number ≥ 1 = that many threads; "0" = compute inline on the event loop (no isolation,
   * tiny instances only); unset or "" = automatic (CPUs − 1, between 1 and 4). Resolved into `engineWorkers`.
   */
  ENGINE_WORKERS: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? 'auto' : Number(v)))
    .pipe(z.union([z.literal('auto'), z.number().int().min(0).max(32)])),
  ENGINE_TIMEOUT_MS: int(8000, 500, 60_000),
  /** Search budget per decision outside the exact-endgame window (the browser app uses 28 ms + background pre-search). */
  ENGINE_TIME_BUDGET_MS: int(80, 10, 30_000),
  /** Budget inside the 12-card exact-endgame window, where the exact solver needs the time. */
  ENGINE_ENDGAME_BUDGET_MS: int(400, 10, 30_000),
  ENGINE_QUEUE_MAX: int(64, 1, 10_000),
  /** Per-account cap of recommendations in flight (a slow client cannot hold every worker). */
  ENGINE_PER_ACCOUNT_MAX: int(2, 1, 16),
  LOGIN_IP_RETENTION_DAYS: int(30, 1, 3650),
  PRESENCE_STALE_SECONDS: int(90, 10, 3600),
  HEARTBEAT_SECONDS: int(25, 5, 600),
  MAX_GAME_RECORD_BYTES: int(600_000, 10_000, 5_000_000),
  SITE_NAME: z.string().min(1).default('52 Private'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /** Test / development only: run everything in memory without Supabase or Postgres. Refused in production. */
  DEV_INMEMORY: bool,
});

export type Env = z.infer<typeof EnvSchema>;

export interface ServerConfig extends Env {
  readonly isProduction: boolean;
  readonly cookieSecure: boolean;
  readonly adminMfaRequired: boolean;
  /** Unlisted entry point; authentication and owner/MFA authorization are still required. */
  readonly adminPath: string;
  readonly inMemory: boolean;
  /**
   * The domain for generated opaque identities (`<random>@<domain>`): INTERNAL_IDENTITY_DOMAIN when the owner
   * controls one. In production there is NO derived fallback (a tunnel hostname is someone else's domain and
   * changes on every restart): null means every account needs an explicit identity e-mail, entered by the owner
   * when creating it. Outside production the derived local placeholder keeps tests and the dev stack working.
   */
  readonly identityDomain: string | null;
  /** Resolved ENGINE_WORKERS: a thread count (0 = inline), never ambiguous. */
  readonly engineWorkers: number;
}

/**
 * Development / test only: a fixed local placeholder for the in-memory credential store. Never a real hostname –
 * an identity under someone else's domain is not acceptable even for a dry run, and production has no default at all.
 */
export function defaultIdentityDomain(_appOrigin: string | undefined): string {
  return 'id.52private.local.dev';
}

export function isLoopback(host: string | undefined): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

export function resolveEngineWorkers(setting: 'auto' | number, cpus: number): number {
  if (setting === 'auto') return Math.max(1, Math.min(4, cpus - 1));
  return setting;
}

const DEV_SESSION_SECRET = 'dev-only-in-memory-session-secret-not-for-production';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server configuration: ${issues}`);
  }
  const e = parsed.data;
  const isProduction = e.NODE_ENV === 'production';
  const inMemory = e.DEV_INMEMORY === true;
  if (isProduction && inMemory) throw new Error('DEV_INMEMORY is refused in production');
  if (!inMemory) {
    const missing = (['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SESSION_SECRET'] as const).filter((k) => !e[k]);
    if (missing.length > 0) throw new Error(`Missing required environment variables: ${missing.join(', ')} (set DEV_INMEMORY=1 for a local in-memory run)`);
  } else if (!e.SESSION_SECRET) {
    e.SESSION_SECRET = DEV_SESSION_SECRET;
  }
  if (isProduction) {
    if (!e.APP_ORIGIN) throw new Error('APP_ORIGIN is required in production (e.g. https://your-site.onrender.com)');
    if (!e.APP_ORIGIN.startsWith('https://')) throw new Error('APP_ORIGIN must be an https:// origin in production');
    if (e.COOKIE_SECURE === false) throw new Error('COOKIE_SECURE=false is refused in production');
    if (e.ADMIN_MFA_REQUIRED === false) throw new Error('ADMIN_MFA_REQUIRED=false is refused in production');
    if (e.SESSION_SECRET === DEV_SESSION_SECRET || /CHANGE-ME/i.test(e.SESSION_SECRET ?? '')) throw new Error('SESSION_SECRET is a placeholder');
    if (/PLACEHOLDER/i.test(`${e.SUPABASE_URL} ${e.SUPABASE_ANON_KEY} ${e.SUPABASE_SERVICE_ROLE_KEY} ${e.DATABASE_URL}`)) throw new Error('a Supabase setting still holds a placeholder value');
    // A proxy header is only authoritative when nothing but the proxy can reach the server: trusting a hop does
    // not authenticate the header, the loopback bind does (cloudflared on the same machine is the only client).
    if ((e.CLIENT_IP_HEADER || e.CLIENT_REGION_HEADER) && !isLoopback(e.HOST)) throw new Error('CLIENT_IP_HEADER / CLIENT_REGION_HEADER require HOST=127.0.0.1 (or ::1) in production: the header is only trustworthy when the proxy on this machine is the only possible client');
  }
  return {
    ...e,
    isProduction,
    cookieSecure: isProduction ? true : (e.COOKIE_SECURE ?? false),
    adminMfaRequired: isProduction ? true : (e.ADMIN_MFA_REQUIRED ?? false),
    // Stable across restarts, specific to this installation, and never compiled into the browser bundle.
    adminPath: e.ADMIN_PATH ?? `/owner/${createHmac('sha256', e.SESSION_SECRET!).update('52private:owner-entry:v1').digest('hex')}`,
    inMemory,
    identityDomain: e.INTERNAL_IDENTITY_DOMAIN ?? (isProduction ? null : defaultIdentityDomain(e.APP_ORIGIN)),
    engineWorkers: resolveEngineWorkers(e.ENGINE_WORKERS, os.cpus().length || 1),
  };
}
