/** Messages between the main thread (hooks/ponderClient.ts) and the ponder worker (ponder.worker.ts). */
import type { PonderState } from '../engine/ponderCore';
import type { PrecomputedSearch } from '../engine/strategyEngineV2Live';

import type { PresetId } from '../config/presets';

/** `preset` selects the rules / model / search the worker ponders with (absent = Triumph, the historical behaviour). */
export type PonderRequest = { readonly type: 'ponder'; readonly id: number; readonly state: PonderState; readonly preset?: PresetId } | { readonly type: 'cancel'; readonly id: number };

export type PonderResponse =
  | { readonly type: 'result'; readonly id: number; readonly rank: number; readonly precomputed: PrecomputedSearch }
  | { readonly type: 'done'; readonly id: number }
  | { readonly type: 'error'; readonly message: string };
