/**
 * Persistent-runner bookkeeping.
 *
 * A supervisor holds `runner.lock` for its lifetime. The lock is advisory: it
 * prevents two supervisors from driving the same output directory, and it lets
 * `resume` hand the campaign back to a live supervisor instead of starting a
 * second copy. A killed process leaves a stale lock; the next supervisor sees
 * the pid is gone and takes over.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

export interface RunnerLock {
  readonly schema: 'decision-lab-runner-lock-v1';
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
  readonly configPath: string;
  readonly outDir: string;
}

export interface RunnerState {
  readonly schema: 'decision-lab-runner-state-v1';
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly status: 'running' | 'paused' | 'error' | 'terminal';
  readonly configPath: string;
  readonly outDir: string;
  readonly attempt: number;
  readonly lastError?: string;
}

const LOCK = 'runner.lock';
const STATE = 'runner.json';

function writeJson(path: string, value: unknown): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function readRunnerLock(outDir: string): RunnerLock | null {
  const path = join(outDir, LOCK);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as RunnerLock;
  } catch {
    return null;
  }
}

/** Pid of a live supervisor for this output directory, if any. */
export function supervisorPid(outDir: string): number | null {
  const lock = readRunnerLock(outDir);
  return lock && isPidAlive(lock.pid) ? lock.pid : null;
}

export function acquireRunnerLock(outDir: string, configPath: string): RunnerLock {
  mkdirSync(outDir, { recursive: true });
  const existing = readRunnerLock(outDir);
  if (existing && existing.pid !== process.pid && isPidAlive(existing.pid)) {
    throw new Error(`A supervisor is already running for ${outDir} (pid ${existing.pid})`);
  }
  const lock: RunnerLock = {
    schema: 'decision-lab-runner-lock-v1',
    pid: process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
    configPath,
    outDir,
  };
  writeJson(join(outDir, LOCK), lock);
  return lock;
}

export function releaseRunnerLock(outDir: string): void {
  const lock = readRunnerLock(outDir);
  if (lock?.pid === process.pid) rmSync(join(outDir, LOCK), { force: true });
}

export function writeRunnerState(outDir: string, state: RunnerState): void {
  writeJson(join(outDir, STATE), state);
}
