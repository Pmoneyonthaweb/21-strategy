/**
 * Main-thread side of BACKGROUND PONDERING (engine/ponderCore.ts, workers/ponder.worker.ts).
 *
 *   request(game) – after every change of the position: ask the worker to pre-search the next decision
 *   lookup(game, card) – when the card is entered: the pre-searched values for EXACTLY this position and
 *                        card, or null (then the engine searches now, as it always did); inside the 12-card
 *                        window they are the exact solver's values (phase 13) and count as the EXACT endgame
 *
 * Staleness is impossible by construction: results are stored under the full-position key of the request
 * they belong to, results of any older request id are dropped on arrival, and the cache is cleared on
 * every new request. Pondering is an optimisation only: when the worker cannot be created or reports an
 * error, it is switched off for the rest of the session and the app plays exactly as without it.
 */
import type { GameState, Rank } from '../types/game';
import { PRESETS, type GamePreset } from '../config/presets';
import { rankIndex } from '../engine/cards';
import { compactFromGame } from '../engine/compactGame';
import { PonderCache, ponderKey, ponderSignature, ponderStateKey, toPonderState, wantsPonder } from '../engine/ponderCore';
import type { PrecomputedSearch } from '../engine/strategyEngineV2Live';
import type { PonderRequest, PonderResponse } from '../workers/ponderProtocol';

/** The part of a Worker the client uses (tests inject a fake). */
export interface PonderWorkerLike {
  postMessage(msg: PonderRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<PonderResponse>) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessageerror: ((e: unknown) => void) | null;
}

export interface PonderStats {
  readonly available: boolean;
  readonly requests: number;
  readonly results: number;
  readonly hits: number;
  readonly misses: number;
  readonly errors: number;
  readonly lastDepth: number;
  readonly lastNodes: number;
  /** Positions whose pre-search ran to the end, and the wall time from request to the last result (ms). */
  readonly completed: number;
  readonly lastPositionMs: number;
  readonly maxPositionMs: number;
  readonly totalPositionMs: number;
}

const now: () => number = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

function defaultFactory(): PonderWorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('../workers/ponder.worker.ts', import.meta.url), { type: 'module' }) as unknown as PonderWorkerLike;
}

export class PonderClient {
  private worker: PonderWorkerLike | null = null;
  private disabled = false;
  private id = 0;
  private stateKey: string | null = null;
  private readonly cache = new PonderCache(16);
  /** The preset being pondered: its rules / model / search identify every key, so a switch can never serve stale values. */
  private preset: GamePreset = PRESETS.triumph;
  private sig = ponderSignature(this.preset.model, this.preset.rules, this.preset.workerSearch);
  private pendingWhileHidden: GameState | null = null;
  private counters = { requests: 0, results: 0, hits: 0, misses: 0, errors: 0, lastDepth: 0, lastNodes: 0, completed: 0, lastPositionMs: 0, maxPositionMs: 0, totalPositionMs: 0 };
  private requestedAt = 0;

  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'visible' && this.pendingWhileHidden) {
      const g = this.pendingWhileHidden;
      this.pendingWhileHidden = null;
      this.request(g);
    }
  };

  constructor(private readonly factory: () => PonderWorkerLike | null = defaultFactory) {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Switch the game preset (rules, model, search). Clears everything pondered so far. */
  setPreset(preset: GamePreset): void {
    if (preset.id === this.preset.id) return;
    this.preset = preset;
    this.sig = ponderSignature(preset.model, preset.rules, preset.workerSearch);
    this.id++;
    this.cache.clear();
    this.stateKey = null;
    this.pendingWhileHidden = null;
    this.cancel();
  }

  /** Pre-search the next decision of `game`. Cheap to call after every change; never throws. */
  request(game: GameState): void {
    try {
      this.id++;
      this.cache.clear();
      this.stateKey = null;
      this.pendingWhileHidden = null; // only the newest position is ever worth pondering
      if (this.disabled || game.gameOver) return this.cancel();
      const s = compactFromGame(game, null, this.preset.rules);
      if (!wantsPonder(s)) return this.cancel();
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.pendingWhileHidden = game;
        return this.cancel();
      }
      const worker = this.ensureWorker();
      if (!worker) return;
      this.stateKey = ponderStateKey(this.sig, s);
      this.counters.requests++;
      this.requestedAt = now();
      worker.postMessage({ type: 'ponder', id: this.id, state: toPonderState(s), preset: this.preset.id });
    } catch {
      this.fail();
    }
  }

  /** The pre-searched decision for exactly this position and card, or null. Never throws. */
  lookup(game: GameState, card: Rank): PrecomputedSearch | null {
    try {
      if (this.disabled || this.stateKey === null || game.gameOver) return null;
      const key = ponderStateKey(this.sig, compactFromGame(game, null, this.preset.rules));
      if (key !== this.stateKey) return null; // not the position that was pondered
      const hit = this.cache.get(ponderKey(key, rankIndex(card)));
      if (hit) this.counters.hits++;
      else this.counters.misses++;
      return hit;
    } catch {
      return null;
    }
  }

  cancel(): void {
    if (this.worker && !this.disabled) {
      try {
        this.worker.postMessage({ type: 'cancel', id: this.id });
      } catch {
        this.fail();
      }
    }
  }

  stats(): PonderStats {
    return { available: !this.disabled && this.worker !== null, ...this.counters };
  }

  /** Stop for good (tests / teardown / hot module replacement). */
  dispose(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.fail(false);
  }

  private ensureWorker(): PonderWorkerLike | null {
    if (this.disabled) return null;
    if (this.worker) return this.worker;
    let w: PonderWorkerLike | null = null;
    try {
      w = this.factory();
    } catch {
      w = null;
    }
    if (!w) {
      this.disabled = true; // no workers here (Node, old browser, blocked): play without pondering
      return null;
    }
    w.onmessage = (e) => this.onMessage(e.data);
    w.onerror = () => this.fail();
    w.onmessageerror = () => this.fail();
    this.worker = w;
    return w;
  }

  private onMessage(msg: PonderResponse): void {
    if (msg.type === 'error') return this.fail();
    if (msg.type === 'done') {
      if (msg.id !== this.id) return;
      const ms = now() - this.requestedAt;
      this.counters.completed++;
      this.counters.lastPositionMs = ms;
      this.counters.maxPositionMs = Math.max(this.counters.maxPositionMs, ms);
      this.counters.totalPositionMs += ms;
      return;
    }
    if (msg.type !== 'result' || msg.id !== this.id || this.stateKey === null) return; // an older position: drop
    this.counters.results++;
    this.counters.lastDepth = msg.precomputed.depth;
    this.counters.lastNodes = msg.precomputed.nodes;
    this.cache.set(ponderKey(this.stateKey, msg.rank), msg.precomputed);
  }

  private fail(countError = true): void {
    if (countError) this.counters.errors++;
    this.disabled = true;
    this.stateKey = null;
    this.cache.clear();
    const w = this.worker;
    this.worker = null;
    if (w) {
      try {
        w.terminate();
      } catch {
        /* already gone */
      }
    }
  }
}
