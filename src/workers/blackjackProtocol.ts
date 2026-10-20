import type { BetResult, DecisionResult } from '../blackjack/engine';
import type { RecRequest } from '../blackjack/recommend';

export interface BjWorkerRequest {
  readonly id: number;
  readonly request: RecRequest;
}

export type BjWorkerResponse =
  | { readonly id: number; readonly signature: string; readonly ms: number; readonly kind: 'bet'; readonly bet: BetResult }
  | { readonly id: number; readonly signature: string; readonly ms: number; readonly kind: 'decision'; readonly decision: DecisionResult }
  | { readonly id: number; readonly signature: string; readonly ms: number; readonly kind: 'error'; readonly error: string };
