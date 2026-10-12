/**
 * Small shared helpers for the server measurement tools: CLI arguments, percentiles, memory snapshots, deck files,
 * absolute high-resolution time (comparable across worker threads), machine description.
 */
import { readFileSync } from 'node:fs';
import { cpus, loadavg, totalmem, freemem } from 'node:os';
import { execSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? 'true' : v;
}
export function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}
export function numArg(name: string, def: number): number {
  const v = arg(name);
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number, got "${v}"`);
  return n;
}

/** Absolute time in ms (epoch-based, sub-ms resolution). Comparable between the main thread and worker threads. */
export function absNow(): number {
  return performance.timeOrigin + performance.now();
}

export interface Summary {
  n: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  min: number;
  sum: number;
}

/** Linear-interpolation percentile of an ascending array. */
export function pct(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const x = (sorted.length - 1) * p;
  const lo = Math.floor(x);
  const hi = Math.ceil(x);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (x - lo);
}

export function summarize(values: readonly number[]): Summary {
  const s = [...values].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    mean: s.length ? round3(sum / s.length) : NaN,
    p50: round3(pct(s, 0.5)),
    p95: round3(pct(s, 0.95)),
    p99: round3(pct(s, 0.99)),
    max: s.length ? round3(s[s.length - 1]!) : NaN,
    min: s.length ? round3(s[0]!) : NaN,
    sum: round3(sum),
  };
}

export function round3(x: number): number {
  return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x;
}

const MB = 1024 * 1024;
export interface MemSnap {
  rssMB: number;
  heapTotalMB: number;
  heapUsedMB: number;
  externalMB: number;
  arrayBuffersMB: number;
  /** Peak RSS of the process so far (process.resourceUsage().maxRSS, reported by Node in KiB). */
  maxRssMB: number;
}
export function memSnap(): MemSnap {
  const m = process.memoryUsage();
  return {
    rssMB: round3(m.rss / MB),
    heapTotalMB: round3(m.heapTotal / MB),
    heapUsedMB: round3(m.heapUsed / MB),
    externalMB: round3(m.external / MB),
    arrayBuffersMB: round3(m.arrayBuffers / MB),
    maxRssMB: round3((process.resourceUsage().maxRSS * 1024) / MB),
  };
}

export interface DeckFile {
  name: string;
  mode: string;
  setHash: string;
  decks: { id: string; ranks: number[] }[];
}
export function loadDecks(path: string, mode: 'bust' | 'undo'): DeckFile {
  const f = JSON.parse(readFileSync(path, 'utf8')) as DeckFile;
  const maxRank = mode === 'bust' ? 9 : 10;
  if (f.mode && f.mode !== mode) throw new Error(`${path} is a "${f.mode}" deck file, not "${mode}"`);
  for (const d of f.decks) {
    if (d.ranks.length !== 52 || d.ranks.some((r) => !Number.isInteger(r) || r < 0 || r > maxRank)) throw new Error(`${path}: deck ${d.id} is malformed`);
  }
  return f;
}

export function machine(): Record<string, unknown> {
  let commit = 'unknown';
  try {
    commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    /* not a checkout */
  }
  return {
    cpu: cpus()[0]?.model ?? 'unknown',
    cores: cpus().length,
    memoryGB: round3(totalmem() / 2 ** 30),
    freeMemoryGB: round3(freemem() / 2 ** 30),
    loadavg1_5_15: loadavg().map(round3),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    commit,
  };
}

/** ms of user+system CPU between two process.cpuUsage() / process.threadCpuUsage() readings. */
export function cpuMs(d: { user: number; system: number }): number {
  return (d.user + d.system) / 1000;
}

export function threadCpu(): { user: number; system: number } {
  return process.threadCpuUsage();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
