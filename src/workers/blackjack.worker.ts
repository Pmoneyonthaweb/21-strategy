/**
 * BLACKJACK ARENA – the engine in a worker. One request in, one answer out, tagged with the request id; the client
 * discards any answer whose id is not the latest, so a slow enumeration can never overwrite a newer position.
 */
import { evaluateBet, evaluateDecision } from '../blackjack/engine';
import type { BjWorkerRequest, BjWorkerResponse } from './blackjackProtocol';

self.onmessage = (e: MessageEvent<BjWorkerRequest>) => {
  const msg = e.data;
  const t0 = performance.now();
  try {
    const result = msg.request.kind === 'bet' ? { kind: 'bet' as const, bet: evaluateBet(msg.request.input) } : { kind: 'decision' as const, decision: evaluateDecision(msg.request.input) };
    const res: BjWorkerResponse = { id: msg.id, signature: msg.request.signature, ms: performance.now() - t0, ...result };
    (self as unknown as Worker).postMessage(res);
  } catch (err) {
    const res: BjWorkerResponse = { id: msg.id, signature: msg.request.signature, ms: performance.now() - t0, kind: 'error', error: err instanceof Error ? err.message : String(err) };
    (self as unknown as Worker).postMessage(res);
  }
};
