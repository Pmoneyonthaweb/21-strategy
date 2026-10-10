/**
 * Engine worker thread: receives compute jobs from the pool (engine/pool.ts) and answers with the reduced result.
 * Bundled to server/dist/engineWorker.js by scripts/hosted/buildServer.ts; under tsx it runs from source.
 */
import { parentPort } from 'node:worker_threads';
import { compute, ComputeError, type ComputeJob } from './compute';
import { engineRegistry } from './registry';

export interface WorkerRequest {
  readonly id: number;
  readonly job: ComputeJob;
}

export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: ReturnType<typeof compute> }
  | { readonly id: number; readonly ok: false; readonly code: 'INVALID_STATE' | 'ENGINE_UNAVAILABLE' | 'INTERNAL'; readonly message: string };

if (!parentPort) throw new Error('engine worker started outside a worker thread');
const port = parentPort;

// load the models now, so the first request does not pay for it
engineRegistry();

port.on('message', (msg: WorkerRequest) => {
  try {
    const result = compute(msg.job);
    port.postMessage({ id: msg.id, ok: true, result } satisfies WorkerResponse);
  } catch (error) {
    const code = error instanceof ComputeError ? error.code : 'INTERNAL';
    port.postMessage({ id: msg.id, ok: false, code, message: error instanceof Error ? error.message : String(error) } satisfies WorkerResponse);
  }
});

port.postMessage({ id: 0, ok: true, result: null } as unknown as WorkerResponse);
