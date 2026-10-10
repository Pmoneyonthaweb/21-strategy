/**
 * END-TO-END RECOMMENDATION LATENCY under concurrent use. Starts the real server (in-memory auth + embedded Postgres,
 * engine worker threads), creates N customer accounts, and has each play whole decks through POST /api/engine/recommend
 * exactly as the browser does (one request per card, sequentially per player). Reports p50 / p95 / p99 / max of the
 * HTTP round trip, per engine, for the tested concurrency.
 *
 *   npx tsx scripts/hosted/latency.ts --players 8 --decks 2 --workers 2 --engine engine_a
 *
 * The numbers are for THIS machine; a Render instance is slower (see docs/hosted/DEPLOY.md → Choosing resources).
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

const players = Number(arg('players', '8'));
const decks = Number(arg('decks', '2'));
const workers = arg('workers', '2');
const engine = arg('engine', 'engine_a') as 'engine_a' | 'engine_b' | 'engine_blitz';
const port = Number(arg('port', '3100'));
const base = `http://127.0.0.1:${port}`;
const rules = engine === 'engine_blitz' ? BLITZ_RULES : GAME_RULES;
const H = { 'content-type': 'application/json', 'x-requested-with': '52private', origin: base };

function startServer(): ChildProcess {
  const env = { ...process.env, NODE_ENV: 'development', DEV_INMEMORY: '1', PORT: String(port), APP_ORIGIN: base, COOKIE_SECURE: 'false', ADMIN_MFA_REQUIRED: 'false', ENGINE_WORKERS: workers, LOG_LEVEL: 'warn', DEV_PG_PORT: String(port + 1000), DEV_OWNER_PASSWORD: 'latency-owner-password-1', DEV_CUSTOMER_PASSWORD: 'latency-demo-password-1' };
  const child = spawn(process.execPath, ['--import', 'tsx', path.join('server', 'src', 'index.ts')], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  return child;
}

async function waitReady(): Promise<void> {
  for (let i = 0; i < 600; i++) {
    try {
      const r = await fetch(`${base}/readyz`);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not become ready');
}

interface Client {
  cookie: string;
}

async function login(username: string, password: string): Promise<Client> {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status}`);
  const cookie = r.headers.getSetCookie()[0]!.split(';')[0]!;
  return { cookie };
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

async function playDecks(c: Client, seedBase: number, samples: number[], errors: { n: number }): Promise<void> {
  for (let d = 0; d < decks; d++) {
    const deck = shuffledDeck(createRng(seedBase + d), rules);
    let state = createInitialState(rules);
    for (const card of deck) {
      if (state.gameOver) break;
      const t0 = performance.now();
      const r = await fetch(`${base}/api/engine/recommend`, { method: 'POST', headers: { ...H, cookie: c.cookie }, body: JSON.stringify({ engine, requestId: `r_${Math.random().toString(36).slice(2)}`, gameId: 'g_latency0001', revision: 1, card, state: dto(state) }) });
      const ms = performance.now() - t0;
      if (!r.ok) {
        errors.n++;
        await r.text();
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
  const server = startServer();
  try {
    await waitReady();
    const owner = await login('owner', 'latency-owner-password-1');
    const clients: Client[] = [];
    for (let i = 0; i < players; i++) clients.push(await createPlayer(owner, i));
    // warm-up: one card so the models are loaded in every worker
    await playDecksWarm(clients[0]!);
    const samples: number[] = [];
    const errors = { n: 0 };
    const t0 = performance.now();
    await Promise.all(clients.map((c, i) => playDecks(c, 900_000 + i * 100, samples, errors)));
    const wall = (performance.now() - t0) / 1000;
    const sorted = [...samples].sort((a, b) => a - b);
    const mean = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
    const report = {
      engine,
      players,
      decksPerPlayer: decks,
      workers,
      requests: sorted.length,
      errors: errors.n,
      wallSeconds: Number(wall.toFixed(1)),
      requestsPerSecond: Number((sorted.length / wall).toFixed(1)),
      latencyMs: { mean: Number(mean.toFixed(1)), p50: Number(pct(sorted, 50).toFixed(1)), p90: Number(pct(sorted, 90).toFixed(1)), p95: Number(pct(sorted, 95).toFixed(1)), p99: Number(pct(sorted, 99).toFixed(1)), max: Number((sorted[sorted.length - 1] ?? 0).toFixed(1)) },
      machine: { cpus: (await import('node:os')).cpus().length, node: process.version },
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 500));
    server.kill('SIGKILL');
  }
}

async function playDecksWarm(c: Client): Promise<void> {
  const state = createInitialState(rules);
  for (let i = 0; i < 4; i++) {
    await fetch(`${base}/api/engine/recommend`, { method: 'POST', headers: { ...H, cookie: c.cookie }, body: JSON.stringify({ engine, requestId: `r_warm${i}`, gameId: 'g_latency0001', revision: 1, card: '7', state: dto(state) }) }).then((r) => r.text());
  }
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
