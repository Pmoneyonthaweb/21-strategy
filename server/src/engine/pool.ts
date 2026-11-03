/**
 * ENGINE WORKER POOL. Recommendations run in worker threads so a search never blocks the HTTP event loop, and a
 * queue with a per-account cap keeps one customer from holding every worker. A job that overruns its timeout kills
 * its worker (replaced immediately) and fails with ENGINE_TIMEOUT. With `workers: 0` (tests, tiny instances) jobs
 * run inline on the event loop – same code, no isolation.
 */
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { compute, ComputeError, type ComputeJob, type ComputeResult } from './compute';
import type { WorkerRequest, WorkerResponse } from './worker';

export type EngineFailureCode = 'INVALID_STATE' | 'ENGINE_UNAVAILABLE' | 'ENGINE_BUSY' | 'ENGINE_TIMEOUT' | 'INTERNAL';

export class EngineFailure extends Error {
  constructor(
    readonly code: EngineFailureCode,
    message: string,
  ) {
    super(message);
  }
}

export interface EnginePoolOptions {
  /** 0 = inline; undefined = automatic (cpus − 1, between 1 and 4). */
  readonly workers?: number;
  readonly timeoutMs?: number;
  readonly queueMax?: number;
  readonly perAccountMax?: number;
  /** Worker script (built: server/dist/engineWorker.js; dev: ./worker.ts under tsx). */
  readonly workerUrl?: URL | string;
  readonly onEvent?: (event: { type: 'worker_started' | 'worker_crashed' | 'worker_timeout'; detail?: string }) => void;
}

interface Queued {
  readonly job: ComputeJob;
  readonly accountKey: string;
  readonly resolve: (r: ComputeResult) => void;
  readonly reject: (e: EngineFailure) => void;
  readonly enqueuedAt: number;
}

interface Slot {
  worker: Worker;
  busy: Queued | null;
  ready: boolean;
  timer: NodeJS.Timeout | null;
  requestId: number;
}

export interface EnginePoolStats {
  readonly workers: number;
  readonly busy: number;
  readonly queued: number;
  readonly completed: number;
  readonly failed: number;
  readonly timeouts: number;
  readonly crashes: number;
  readonly inline: boolean;
}

export function defaultWorkerCount(): number {
  const cpus = os.cpus().length || 1;
  return Math.max(1, Math.min(4, cpus - 1));
}

export class EnginePool {
  private readonly slots: Slot[] = [];
  private readonly queue: Queued[] = [];
  private readonly inFlight = new Map<string, number>();
  private readonly inline: boolean;
  private readonly timeoutMs: number;
  private readonly queueMax: number;
  private readonly perAccountMax: number;
  private readonly workerUrl: URL | string;
  private readonly onEvent: NonNullable<EnginePoolOptions['onEvent']>;
  private closed = false;
  private nextId = 1;
  private counters = { completed: 0, failed: 0, timeouts: 0, crashes: 0 };

  constructor(options: EnginePoolOptions = {}) {
    const workers = options.workers ?? defaultWorkerCount();
    this.inline = workers === 0;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.queueMax = options.queueMax ?? 64;
    this.perAccountMax = options.perAccountMax ?? 2;
    this.workerUrl = options.workerUrl ?? new URL('./worker.ts', import.meta.url);
    this.onEvent = options.onEvent ?? (() => undefined);
    if (!this.inline) for (let i = 0; i < workers; i++) this.spawn();
  }

  stats(): EnginePoolStats {
    return {
      workers: this.slots.length,
      busy: this.slots.filter((s) => s.busy).length,
      queued: this.queue.length,
      inline: this.inline,
      ...this.counters,
    };
  }

  /** Resolves once every worker reported ready (or immediately inline). */
  async ready(timeoutMs = 60_000): Promise<void> {
    if (this.inline) return;
    const t0 = Date.now();
    while (this.slots.some((s) => !s.ready)) {
      if (Date.now() - t0 > timeoutMs) throw new Error('engine workers did not become ready');
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  run(job: ComputeJob, accountKey: string): Promise<ComputeResult> {
    if (this.closed) return Promise.reject(new EngineFailure('ENGINE_BUSY', 'engine pool is closed'));
    if (this.inline) {
      try {
        const r = compute(job);
        this.counters.completed++;
        return Promise.resolve(r);
      } catch (error) {
        this.counters.failed++;
        return Promise.reject(toFailure(error));
      }
    }
    if ((this.inFlight.get(accountKey) ?? 0) >= this.perAccountMax) return Promise.reject(new EngineFailure('ENGINE_BUSY', 'too many recommendations in flight for this account'));
    if (this.queue.length >= this.queueMax) return Promise.reject(new EngineFailure('ENGINE_BUSY', 'the engine queue is full – try again in a moment'));
    return new Promise<ComputeResult>((resolve, reject) => {
      this.inFlight.set(accountKey, (this.inFlight.get(accountKey) ?? 0) + 1);
      this.queue.push({ job, accountKey, resolve, reject, enqueuedAt: Date.now() });
      this.pump();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const q of this.queue.splice(0)) q.reject(new EngineFailure('ENGINE_BUSY', 'server shutting down'));
    await Promise.all(this.slots.map((s) => s.worker.terminate().catch(() => undefined)));
    this.slots.length = 0;
  }

  private spawn(): Slot {
    const worker = new Worker(this.workerUrl, { stdout: false, stderr: false });
    const slot: Slot = { worker, busy: null, ready: false, timer: null, requestId: 0 };
    worker.on('message', (msg: WorkerResponse) => this.onMessage(slot, msg));
    worker.on('error', (err: Error) => this.onCrash(slot, `worker error: ${err.message}`));
    worker.on('exit', (code) => {
      if (!this.closed) this.onCrash(slot, `worker exited with code ${code}`);
    });
    this.slots.push(slot);
    return slot;
  }

  private onMessage(slot: Slot, msg: WorkerResponse): void {
    if (msg.id === 0) {
      slot.ready = true;
      this.onEvent({ type: 'worker_started' });
      this.pump();
      return;
    }
    const q = slot.busy;
    if (!q || msg.id !== slot.requestId) return; // a late answer from a timed-out job
    this.finish(slot);
    if (msg.ok) {
      this.counters.completed++;
      q.resolve(msg.result);
    } else {
      this.counters.failed++;
      q.reject(new EngineFailure(msg.code, msg.message));
    }
    this.pump();
  }

  private onCrash(slot: Slot, detail: string): void {
    const idx = this.slots.indexOf(slot);
    if (idx < 0) return;
    this.slots.splice(idx, 1);
    const q = slot.busy;
    if (slot.timer) clearTimeout(slot.timer);
    if (q) {
      this.release(q);
      this.counters.failed++;
      q.reject(new EngineFailure('INTERNAL', 'engine worker crashed'));
    }
    this.counters.crashes++;
    this.onEvent({ type: 'worker_crashed', detail });
    if (!this.closed) {
      this.spawn();
      this.pump();
    }
  }

  private finish(slot: Slot): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    if (slot.busy) this.release(slot.busy);
    slot.busy = null;
  }

  private release(q: Queued): void {
    const n = (this.inFlight.get(q.accountKey) ?? 1) - 1;
    if (n <= 0) this.inFlight.delete(q.accountKey);
    else this.inFlight.set(q.accountKey, n);
  }

  private pump(): void {
    for (const slot of this.slots) {
      if (slot.busy || !slot.ready) continue;
      const q = this.queue.shift();
      if (!q) return;
      slot.busy = q;
      slot.requestId = this.nextId++;
      slot.timer = setTimeout(() => this.onTimeout(slot), this.timeoutMs);
      slot.worker.postMessage({ id: slot.requestId, job: q.job } satisfies WorkerRequest);
    }
  }

  private onTimeout(slot: Slot): void {
    const q = slot.busy;
    if (!q) return;
    this.counters.timeouts++;
    this.onEvent({ type: 'worker_timeout' });
    // the worker is mid-search and cannot be interrupted: replace it
    slot.busy = null;
    slot.timer = null;
    this.release(q);
    q.reject(new EngineFailure('ENGINE_TIMEOUT', 'the engine did not answer in time'));
    const idx = this.slots.indexOf(slot);
    if (idx >= 0) this.slots.splice(idx, 1);
    slot.worker.removeAllListeners('exit');
    slot.worker.terminate().catch(() => undefined);
    if (!this.closed) {
      this.spawn();
      this.pump();
    }
  }
}

function toFailure(error: unknown): EngineFailure {
  if (error instanceof EngineFailure) return error;
  if (error instanceof ComputeError) return new EngineFailure(error.code, error.message);
  return new EngineFailure('INTERNAL', error instanceof Error ? error.message : String(error));
}
