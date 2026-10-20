/**
 * The ACTIVE game preset (config/presets.ts), persisted under its own localStorage key. Reading never throws and an
 * unknown stored value falls back to the default preset. The game store subscribes and swaps its rules / engine /
 * session when the preset changes (hooks/gameStore.ts switchPreset).
 */
import { useSyncExternalStore } from 'react';
import { DEFAULT_PRESET, PRESET_KEY, PRESETS, isPresetId, type GamePreset, type PresetId } from '../config/presets';

type PresetStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** PURE: the preset id to use for a stored text (null = absent). */
export function parsePresetId(raw: string | null): PresetId {
  if (raw === null) return DEFAULT_PRESET;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPresetId(parsed) ? parsed : DEFAULT_PRESET;
  } catch {
    return isPresetId(raw) ? raw : DEFAULT_PRESET;
  }
}

export function loadPresetId(storage: PresetStorage | null): PresetId {
  if (!storage) return DEFAULT_PRESET;
  try {
    return parsePresetId(storage.getItem(PRESET_KEY));
  } catch {
    return DEFAULT_PRESET;
  }
}

const store = browserStorage();
let current: PresetId = loadPresetId(store);
const listeners = new Set<() => void>();

export const presetStore = {
  get: (): PresetId => current,
  preset: (): GamePreset => PRESETS[current],
  set(id: PresetId): void {
    if (!isPresetId(id) || id === current) return;
    current = id;
    try {
      store?.setItem(PRESET_KEY, JSON.stringify(id));
    } catch {
      /* storage unavailable – the preset still applies for this session */
    }
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function usePreset(): GamePreset {
  const id = useSyncExternalStore(presetStore.subscribe, presetStore.get, presetStore.get);
  return PRESETS[id];
}
