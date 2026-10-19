/**
 * END-TO-END RECOMMENDATION LATENCY under concurrent use – the HTTP round trip of POST /api/engine/recommend
 * exactly as the browser does it (one request per card, sequentially per player, N players in parallel).
 *
 * Local (starts the real server in DEV_INMEMORY mode, creates N accounts; the stack is temporary):
 *   npx tsx scripts/hosted/latency.ts --players 8 --decks 1 --workers 1 --engine engine_a
 *
 * Against a DEPLOYED instance (Render): create the test customers in the dashboard first (Custom plan with the engine
 * under test, immediate activation), then pass their credentials through the environment – never on the command line:
 *   LATENCY_ACCOUNTS="user1:pass1,user2:pass2" npx tsx scripts/hosted/latency.ts --base https://<service>.onrender.com --decks 1 --engine engine_a [--think 2500]
 * `--think` adds a realistic pause (ms) between a player's cards; 0 = saturation (every player sends the next card as
 * soon as the previous answer arrives). Server memory / pool statistics come from the OWNER-ONLY diagnostics endpoint
 * (/api/admin/diagnostics): pass LATENCY_OWNER="user:password" and, when the owner has MFA, a fresh code in
 * LATENCY_OWNER_CODE (both through the environment; the public /readyz carries no details). Without them the report
 * says so and skips the memory figures. Locally the seeded dev owner (no MFA) is used automatically.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createRng, shuffledDeck } from '../../src/engine/cards';
import { GAME_RULES } from '../../src/config/gameRules';
import { BLITZ_RULES } from '../../src/config/blitzRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import type { GameState, Rank } from '../../src/types/game';
import type { RecommendResponse } from '../../shared/api';

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? def) : def;
}

const decks = Number(arg('decks', '1'));
const workers = arg('workers', '1');
const engine = arg('engine', 'engine_a') as 'engine_a' | 'engine_b' | 'engine_c' | 'engine_blitz';
const port = Number(arg('port', '3100'));
const think = Number(arg('think', '0'));
const remoteBase = arg('base', '');
const base = remoteBase || `http://127.0.0.1:${port}`;
const rules = engine === 'engine_blitz' ? BLITZ_RULES : GAME_RULES;
const H = { 'content-type': 'application/json', 'x-requested-with': '52private', origin: base };

function startServer(): ChildProcess {
  const env = { ...process.env, NODE_ENV: 'development', DEV_INMEMORY: '1', PORT: String(port), APP_ORIGIN: base, COOKIE_SECURE: 'false', ADMIN_MFA_REQUIRED: 'false', ENGINE_WORKERS: workers, LOG_LEVEL: 'warn', DEV_PG_PORT: String(port + 1000), DEV_OWNER_PASSWORD: 'latency-owner-password-1', DEV_CUSTOMER_PASSWORD: 'latency-demo-password-1' };
  return spawn(process.execPath, ['--import', 'tsx', path.join('server', 'src', 'index.ts')], { env, stdio: ['ignore', 'inherit', 'inherit'] });
}

async function ready(): Promise<boolean> {
  try {
    return (await fetch(`${base}/readyz`)).ok;
  } catch {
    return false;
  }
}

async function waitReady(): Promise<void> {
  for (let i = 0; i < 600; i++) {
    if (await ready()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not become ready');
}

/** Owner-only diagnostics (memory, pool); null when no owner session is available. */
async function diagnostics(ownerCookie: string | null): Promise<Record<string, unknown> | null> {
  if (!ownerCookie) return null;
  try {
    const r = await fetch(`${base}/api/admin/diagnostics`, { headers: { cookie: ownerCookie } });
    return r.ok ? ((await r.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Owner login (optionally with an MFA code) for the diagnostics endpoint; null when not configured or refused. */
async function ownerSession(username: string, password: string, code: string | null): Promise<string | null> {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ username, password, code: code || undefined }) });
  if (!r.ok) return null;
  const body = (await r.json()) as { ok: boolean };
  if (!body.ok) return null; // MFA code needed – set LATENCY_OWNER_CODE
  return r.headers.getSetCookie()[0]!.split(';')[0]!;
}

interface Client {
  cookie: string;
  name: string;
}

async function login(username: string, password: string): Promise<Client> {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status} ${await r.text()}`);
  const body = (await r.json()) as { ok: boolean };
  if (!body.ok) throw new Error(`login ${username}: MFA required – use customer accounts, not the owner`);
  return { cookie: r.headers.getSetCookie()[0]!.split(';')[0]!, name: username };
}

async function createPlayer(owner: Client, i: number): Promise<Client> {
  const username = `lat${i.toString().padStart(3, '0')}`;
  const r = await fetch(`${base}/api/admin/accounts`, { method: 'POST', headers: { ...H, cookie: owner.cookie }, body: JSON.stringify({ username, planPreset: 'custom', engineIds: [engine], durationKind: 'daily', activationMode: 'immediate' }) });
  if (!r.ok) throw new Error(`create ${username} failed: ${r.status} ${await r.text()}`);
  const { password } = (await r.json()) as { password: string };
  return login(username, password);
}

function dto(g: GameState) {
  return { columns: g.columns, remainingDeck: g.remainingDeck, cardsProcessed: g.cardsProcessed, currentScore: g.currentScore, currentStreak: g.currentStreak, livesRemaining: g.livesRemaining, bustsUsed: g.bustsUsed, holdsRemaining: g.holdsRemaining, holdsUsed: g.holdsUsed, gameOver: g.gameOver, perfectRunStillPossible: g.perfectRunStillPossible };
}

async function playDecks(c: Client, seedBase: number, samples: number[], errors: { n: number; codes: Record<string, number> }): Promise<void> {
  for (let d = 0; d < decks; d++) {
    const deck = shuffledDeck(createRng(seedBase + d), rules);
    let state = createInitialState(rules);
    for (const card of deck) {
      if (state.gameOver) break;
      if (think > 0) await new Promise((r) => setTimeout(r, think * (0.5 + Math.random())));
      const t0 = performance.now();
      const r = await fetch(`${base}/api/engine/recommend`, { method: 'POST', headers: { ...H, cookie: c.cookie }, body: JSON.stringify({ engine, requestId: `r_${Math.random().toString(36).slice(2)}`, gameId: 'g_latency0001', revision: 1, card, state: dto(state) }) });
      const ms = performance.now() - t0;
      if (!r.ok) {
        errors.n++;
        const code = String(((await r.json().catch(() => ({}))) as { code?: string }).code ?? r.status);
        errors.codes[code] = (errors.codes[code] ?? 0) + 1;
        continue;
      }
      samples.push(ms);
      const res = (await r.json()) as RecommendResponse;
      const move = res.action === 'HOLD_AND_PLAY' && res.holdColumn !== null ? { type: 'HOLD_AND_PLAY' as const, holdColumn: res.holdColumn, column: res.column } : { type: 'PLAY' as const, column: res.column };
      const applied = applyCard(state, card as Rank, move, {}, rules);
      if (!applied.ok) throw new Error(`engine answer could not be applied: ${applied.error.message}`);
      state = applied.state;
    }
  }
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

async function main(): Promise<void> {
  let server: ChildProcess | null = null;
  const clients: Client[] = [];
  let ownerCookie: string | null = null;
  let diagnosticsNote = 'owner diagnostics available';
  try {
    if (remoteBase) {
      const accounts = (process.env['LATENCY_ACCOUNTS'] ?? '').split(',').filter(Boolean);
      if (accounts.length === 0) throw new Error('LATENCY_ACCOUNTS="user:pass,user:pass" is required with --base');
      if (!(await ready())) throw new Error(`${base}/readyz not reachable`);
      for (const a of accounts) {
        const [u, ...rest] = a.split(':');
        clients.push(await login(u!, rest.join(':')));
      }
      const owner = process.env['LATENCY_OWNER'] ?? '';
      if (owner) {
        const [u, ...rest] = owner.split(':');
        ownerCookie = await ownerSession(u!, rest.join(':'), process.env['LATENCY_OWNER_CODE'] ?? null);
        if (!ownerCookie) diagnosticsNote = 'owner login refused (wrong password, or MFA code missing / expired – set LATENCY_OWNER_CODE to a fresh code)';
      } else diagnosticsNote = 'LATENCY_OWNER not set – memory / pool figures skipped';
    } else {
      const players = Number(arg('players', '8'));
      server = startServer();
      await waitReady();
      const owner = await login('owner', 'latency-owner-password-1');
      ownerCookie = owner.cookie;
      for (let i = 0; i < players; i++) clients.push(await createPlayer(owner, i));
    }
    const before = await diagnostics(ownerCookie);
    // warm-up: a few cards so the models are loaded in every worker
    const warm = createInitialState(rules);
    for (let i = 0; i < 4; i++) await fetch(`${base}/api/engine/recommend`, { method: 'POST', headers: { ...H, cookie: clients[0]!.cookie }, body: JSON.stringify({ engine, requestId: `r_warm${i}`, gameId: 'g_latency0001', revision: 1, card: '7', state: dto(warm) }) }).then((r) => r.text());
    const samples: number[] = [];
    const errors = { n: 0, codes: {} as Record<string, number> };
    const t0 = performance.now();
    await Promise.all(clients.map((c, i) => playDecks(c, 900_000 + i * 100, samples, errors)));
    const wall = (performance.now() - t0) / 1000;
    const after = await diagnostics(ownerCookie);
    const sorted = [...samples].sort((a, b) => a - b);
    const mean = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
    const report = {
      target: remoteBase || 'local dev stack',
      engine,
      players: clients.length,
      decksPerPlayer: decks,
      thinkMs: think,
      workers: remoteBase ? ((before?.['engines'] as { workers?: number } | undefined)?.workers ?? 'unknown (no owner diagnostics)') : workers,
      diagnostics: diagnosticsNote,
      requests: sorted.length,
      errors: errors.n,
      errorCodes: errors.codes,
      wallSeconds: Number(wall.toFixed(1)),
      requestsPerSecond: Number((sorted.length / wall).toFixed(1)),
      latencyMs: { mean: Number(mean.toFixed(1)), p50: Number(pct(sorted, 50).toFixed(1)), p90: Number(pct(sorted, 90).toFixed(1)), p95: Number(pct(sorted, 95).toFixed(1)), p99: Number(pct(sorted, 99).toFixed(1)), max: Number((sorted[sorted.length - 1] ?? 0).toFixed(1)) },
      serverMemoryMb: { before: before?.['memoryMb'] ?? null, after: after?.['memoryMb'] ?? null },
      serverEngines: after?.['engines'] ?? null,
      budgets: after?.['budgets'] ?? null,
      clientMachine: { cpus: (await import('node:os')).cpus().length, node: process.version },
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    if (server) {
      server.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 500));
      server.kill('SIGKILL');
    }
  }
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
