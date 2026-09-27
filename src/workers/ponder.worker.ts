/**
 * BACKGROUND PONDERING worker (see engine/ponderCore.ts). Receives the position before the next card,
 * pre-searches the next decision for every rank that can arrive – inside the 12-card window with the exact
 * endgame solver (OPTIMAL_WORKER_SEARCH, phase 13) – and posts one result per rank.
 *
 *   main → worker : { type: 'ponder', id, state }   – newest request wins; older work stops at the next step
 *                   { type: 'cancel', id }
 *   worker → main : { type: 'result', id, rank, precomputed }   (one per rank)
 *                   { type: 'done', id }
 *                   { type: 'error', message }                  – after which the worker does nothing more
 *
 * One search step (one rank) cannot be interrupted; it is off the main thread and its result carries its
 * request id, so the main thread drops anything that belongs to an older position.
 */
import { GAME_RULES } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { getCompactRules } from '../engine/compactGame';
import { fromPonderState, ponderSteps, type PonderState } from '../engine/ponderCore';
import { createSearchV2, OPTIMAL_WORKER_SEARCH, type SearchV2 } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import type { PonderRequest, PonderResponse } from './ponderProtocol';

const ctx = self as unknown as { postMessage(msg: PonderResponse): void; onmessage: ((e: MessageEvent<PonderRequest>) => void) | null };

let searcher: SearchV2 | null = null;
let current = 0;
let broken = false;

function getSearcher(): SearchV2 {
  if (!searcher) searcher = createSearchV2(loadValueModel(optimalModel()), getCompactRules(GAME_RULES), OPTIMAL_WORKER_SEARCH);
  return searcher;
}

const yieldToEvents = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function run(id: number, state: PonderState): Promise<void> {
  // let a burst of requests settle: only the newest one does any work
  await yieldToEvents();
  if (id !== current || broken) return;
  const steps = ponderSteps(getSearcher(), fromPonderState(state));
  for (;;) {
    if (id !== current || broken) return;
    const step = steps.next();
    if (step.done) break;
    if (id !== current) return; // superseded while this rank was being searched: nobody needs the result
    ctx.postMessage({ type: 'result', id, rank: step.value.rank, precomputed: step.value.precomputed });
    await yieldToEvents();
  }
  if (id === current) ctx.postMessage({ type: 'done', id });
}

ctx.onmessage = (e: MessageEvent<PonderRequest>) => {
  if (broken) return;
  const msg = e.data;
  if (msg.type === 'cancel') {
    if (msg.id >= current) current = msg.id + 0.5; // no running request matches any more
    return;
  }
  current = msg.id;
  run(msg.id, msg.state).catch((err: unknown) => {
    broken = true;
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  });
};
