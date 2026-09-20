/**
 * Minimal persisted settings (localStorage). Deliberately tiny: the gameplay
 * screen must stay uncluttered.
 */
import { useSyncExternalStore } from 'react';
import type { EngineId } from '../types/game';
import { parseWeights, type StrategyWeights } from '../config/strategyWeights';
import { MAX_DECISION_TIME_MS } from '../engine/strategyEngine';

export interface AppSettings {
  readonly engine: EngineId;
  readonly showExplanation: boolean;
  readonly showDeck: boolean;
  readonly practiceTimer: boolean;
  readonly debug: boolean;
  readonly feedback: boolean;
  /** Expectimax hard budget (ms) – never exceeded by the live UI. */
  readonly timeBudgetMs: number;
  readonly maxDepth: number;
  /** Custom strategy weights for live play (null = built-in defaults). */
  readonly customWeights: StrategyWeights | null;
  readonly customWeightsName: string | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  engine: 'expectimax',
  showExplanation: true,
  showDeck: true,
  practiceTimer: false,
  debug: false,
  feedback: false,
  timeBudgetMs: MAX_DECISION_TIME_MS,
  maxDepth: 2,
  customWeights: null,
  customWeightsName: null,
};

const KEY = 'twentyone.settings.v1';

function load(): AppSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged: AppSettings = { ...DEFAULT_SETTINGS, ...parsed };
    return {
      ...merged,
      engine: merged.engine === 'fast' ? 'fast' : 'expectimax',
      customWeights: merged.customWeights ? parseWeights(merged.customWeights) : null,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let current: AppSettings = typeof localStorage !== 'undefined' ? load() : DEFAULT_SETTINGS;
const listeners = new Set<() => void>();

export const settingsStore = {
  get: (): AppSettings => current,
  set(patch: Partial<AppSettings>): void {
    current = { ...current, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* storage unavailable – settings still apply for this session */
    }
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useSettings(): AppSettings {
  return useSyncExternalStore(settingsStore.subscribe, settingsStore.get, settingsStore.get);
}
