/**
 * BLACKJACK ARENA – main-thread side of the engine worker.
 *
 * Staleness is impossible by construction: every request gets a new id, the answer carries the id AND the position
 * signature, and the client delivers an answer only when both match the latest request. Without a Worker (tests,
 * old browsers) the engine runs inline on a macrotask, with the same id discipline.
 */
import { evaluateBet, evaluateDecision } from './engine';
import type { RecRequest } from './recommend';
import type { BjWorkerRequest, BjWorkerResponse } from '../workers/blackjackProtocol';

export interface BjWorkerLike {
  postMessage(msg: BjWorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<BjWorkerResponse>) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export type RecDelivery = (res: BjWorkerResponse) => void;

function defaultFactory(): BjWorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('../workers/blackjack.worker.ts', import.meta.url), { type: 'module' }) as unknown as BjWorkerLike;
  } catch {
    return null;
  }
}

export class RecommendClient {
  private worker: BjWorkerLike | null = null;
  private workerBroken = false;
  private latestId = 0;
  private latestSig: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deliver: RecDelivery,
    private readonly factory: () => BjWorkerLike | null = defaultFactory,
    /** Inline fallback runs synchronously (tests) instead of on a macrotask. */
    private readonly inlineSync = false,
  ) {}

  get pendingId(): number {
    return this.latestId;
  }

  /** Evaluate `req`; every earlier request is implicitly cancelled. */
  request(req: RecRequest): void {
    const id = ++this.latestId;
    this.latestSig = req.signature;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const w = this.ensureWorker();
    if (w) {
      try {
        w.postMessage({ id, request: req });
        return;
      } catch {
        this.fail();
      }
    }
    const run = () => this.accept(computeInline(id, req));
    if (this.inlineSync) run();
    else this.timer = setTimeout(run, 0);
  }

  /** Forget the outstanding request (nothing to recommend in this phase). */
  cancel(): void {
    this.latestId++;
    this.latestSig = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  private accept(res: BjWorkerResponse): void {
    if (res.id !== this.latestId || res.signature !== this.latestSig) return; // stale: a newer position exists
    this.deliver(res);
  }

  private ensureWorker(): BjWorkerLike | null {
    if (this.workerBroken) return null;
    if (this.worker) return this.worker;
    const w = this.factory();
    if (!w) {
      this.workerBroken = true;
      return null;
    }
    w.onmessage = (e) => this.accept(e.data);
    w.onerror = () => this.fail();
    this.worker = w;
    return w;
  }

  private fail(): void {
    this.worker?.terminate();
    this.worker = null;
    this.workerBroken = true;
  }
}

export function computeInline(id: number, req: RecRequest): BjWorkerResponse {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  try {
    if (req.kind === 'bet') return { id, signature: req.signature, ms: now() - t0, kind: 'bet', bet: evaluateBet(req.input) };
    return { id, signature: req.signature, ms: now() - t0, kind: 'decision', decision: evaluateDecision(req.input) };
  } catch (err) {
    return { id, signature: req.signature, ms: now() - t0, kind: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}
