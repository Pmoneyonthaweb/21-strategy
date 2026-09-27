/**
 * Small pool of simulation workers. A run is split into contiguous game-index
 * ranges; because deck i is always derived from (seed, i), results are
 * identical no matter how many workers run it.
 */
import type { GameState, Rank } from '../types/game';
import type { StrategyWeights } from '../config/strategyWeights';
import { mergeAccumulators, type PolicyId, type RolloutResult, type SimAccumulator } from '../engine/simulator';
import type { BenchJob, RuleOverrides, WorkerRequest, WorkerResponse } from './protocol';
import type { DeckReplayJob, EngineLine, ForesightBudget, ForesightResult, PracticeJob, PracticeResult } from '../coach/types';

export function defaultPoolSize(): number {
  const hc = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  return Math.max(1, Math.min(8, hc - 1));
}

let nextId = 1;

function spawn(): Worker {
  return new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' });
}

export interface RunHandle<T> {
  readonly promise: Promise<T>;
  cancel(): void;
}

export interface SimRequest {
  readonly games: number;
  readonly seed: number;
  readonly policy: PolicyId;
  readonly depth: number;
  readonly weights: StrategyWeights;
  readonly rules?: RuleOverrides;
  /** 'optimal' = the production engine (see SimJob.engine). */
  readonly engine?: 'optimal';
}

/** Run a Monte-Carlo job across `size` fresh workers. */
export function runPooledSimulation(req: SimRequest, onProgress?: (done: number, total: number) => void, size = defaultPoolSize()): RunHandle<SimAccumulator> {
  const workers: Worker[] = [];
  let cancelled = false;
  const threads = Math.max(1, Math.min(size, req.games));
  const per = Math.ceil(req.games / threads);
  const done = new Array<number>(threads).fill(0);
  let rejectAll: (e: Error) => void = () => {};

  const promise = new Promise<SimAccumulator>((resolve, reject) => {
    rejectAll = reject;
    const parts: Promise<SimAccumulator>[] = [];
    for (let t = 0; t < threads; t++) {
      const games = Math.min(per, req.games - t * per);
      if (games <= 0) break;
      const w = spawn();
      workers.push(w);
      const id = nextId++;
      parts.push(
        new Promise<SimAccumulator>((res, rej) => {
          w.onmessage = (e: MessageEvent<WorkerResponse>) => {
            const m = e.data;
            if (m.id !== id) return;
            if (m.type === 'progress') {
              done[t] = m.done;
              onProgress?.(done.reduce((a, b) => a + b, 0), req.games);
            } else if (m.type === 'sim-done') {
              done[t] = games;
              onProgress?.(done.reduce((a, b) => a + b, 0), req.games);
              res(m.acc);
            } else if (m.type === 'error') {
              rej(new Error(m.message));
            }
          };
          w.onerror = (ev) => rej(new Error(ev.message || 'Worker failed'));
          const msg: WorkerRequest = {
            type: 'sim',
            id,
            job: { games, seed: req.seed, startIndex: t * per, policy: req.policy, depth: req.depth, weights: req.weights, rules: req.rules, engine: req.engine },
            progressEvery: Math.max(50, Math.min(2000, Math.floor(games / 20))),
          };
          w.postMessage(msg);
        }),
      );
    }
    Promise.all(parts)
      .then((accs) => resolve(mergeAccumulators(accs)))
      .catch(reject)
      .finally(() => workers.forEach((w) => w.terminate()));
  });

  return {
    promise,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      workers.forEach((w) => w.terminate());
      rejectAll(new Error('Cancelled'));
    },
  };
}

/** One-shot request to a fresh worker (cancel = terminate). `onProgress` sees the worker's 'progress' messages. */
function oneShot<T>(build: (id: number) => WorkerRequest, pick: (m: WorkerResponse) => T | undefined, onProgress?: (done: number) => void): RunHandle<T> {
  const w = spawn();
  const id = nextId++;
  let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    rejectFn = reject;
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'error') reject(new Error(m.message));
      if (m.type === 'progress') {
        onProgress?.(m.done);
        return;
      }
      const v = pick(m);
      if (v !== undefined) resolve(v);
    };
    w.onerror = (ev) => reject(new Error(ev.message || 'Worker failed'));
    w.postMessage(build(id));
  }).finally(() => w.terminate());
  return {
    promise,
    cancel() {
      w.terminate();
      rejectFn(new Error('Cancelled'));
    },
  };
}

export function runRollout(
  state: GameState,
  card: Rank,
  moves: readonly number[],
  samples: number,
  weights: StrategyWeights,
  policy: PolicyId = 'fast',
): RunHandle<RolloutResult[]> {
  return oneShot(
    (id) => ({ type: 'rollout', id, state, card, moves, samples, weights, policy }),
    (m) => (m.type === 'rollout-done' ? m.results : undefined),
  );
}

export function runWorkerBenchmark(job: BenchJob): RunHandle<number[]> {
  return oneShot(
    (id) => ({ type: 'bench', id, job }),
    (m) => (m.type === 'bench-done' ? m.result.samples : undefined),
  );
}

// ---------------------------------------------------------------------------
// COACH (src/coach/types.ts) – one fresh worker per request; cancel() terminates it.
// ---------------------------------------------------------------------------

/** One engine (production or a challenger) on one explicit deck order – what it would have scored on that deck. */
export function runDeckReplay(job: DeckReplayJob): RunHandle<EngineLine> {
  return oneShot(
    (id) => ({ type: 'deck-replay', id, job }),
    (m) => (m.type === 'deck-replay-done' ? m.line : undefined),
  );
}

/** The perfect-foresight maximum of a deck order (exact when the budget suffices – see src/engine/clairvoyant.ts). */
export function runForesight(deck: readonly number[], budget: ForesightBudget): RunHandle<ForesightResult> {
  return oneShot(
    (id) => ({ type: 'foresight', id, deck, budget }),
    (m) => (m.type === 'foresight-done' ? m.result : undefined),
  );
}

/**
 * Paired practice in ONE worker: engineA and engineB play the same seeded decks, alternating per deck, so the
 * progress (decks finished by both) is fair. Splitting across workers is not needed – a practice run is a few
 * hundred decks at most and the browser keeps one core free for the game.
 */
export function runPractice(job: PracticeJob, onProgress?: (done: number, total: number) => void): RunHandle<PracticeResult> {
  return oneShot(
    (id) => ({ type: 'practice', id, job, progressEvery: Math.max(1, Math.min(5, Math.floor(job.games / 20))) }),
    (m) => (m.type === 'practice-done' ? m.result : undefined),
    (done) => onProgress?.(done, job.games),
  );
}
