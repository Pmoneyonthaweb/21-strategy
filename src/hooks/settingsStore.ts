/**
 * Minimal persisted settings (localStorage). Deliberately tiny: the gameplay
 * screen must stay uncluttered.
 *
 * Settings are ordinary DISPLAY preferences only. The strategy is not a setting: the app always
 * plays with the one production engine (src/config/optimalEngine.ts). Settings saved by earlier
 * builds (strategy mode, engine, search depth, time budget, custom V1 weights) are migrated once:
 * the display preferences are kept, everything else is dropped.
 */
import { useSyncExternalStore } from 'react';

export interface AppSettings {
  readonly showExplanation: boolean;
  readonly showDeck: boolean;
  readonly practiceTimer: boolean;
  /** Developer toggle: debug panel + development tooling (Simulation Lab). */
  readonly debug: boolean;
  readonly feedback: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  showExplanation: true,
  showDeck: true,
  practiceTimer: false,
  debug: false,
  feedback: false,
};

export const SETTINGS_KEY = 'twentyone.settings.v2';
/** Written by builds that still had strategy modes / engine / depth / budget / custom weights. Read once, then removed. */
export const LEGACY_SETTINGS_KEY = 'twentyone.settings.v1';

/** The whitelist: nothing else is ever read from, or written to, storage. */
const PREF_KEYS = Object.keys(DEFAULT_SETTINGS) as readonly (keyof AppSettings)[];

/** The stored object, or null when the text is absent, not JSON, or not a plain object (null, array, number, …). */
function parseObject(raw: string | null): Readonly<Record<string, unknown>> | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** v2 values: booleans, plus the unambiguous spellings a hand-edited store might contain. Anything else = "not set". */
function coerceBoolean(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === 'true') return true;
  if (v === 0 || v === 'false') return false;
  return undefined;
}

function pickPrefs(obj: Readonly<Record<string, unknown>>, read: (v: unknown) => boolean | undefined): AppSettings {
  const out: Record<keyof AppSettings, boolean> = { ...DEFAULT_SETTINGS };
  for (const key of PREF_KEYS) {
    // own properties only – a stored "__proto__"/"constructor" can never leak in
    const v = Object.prototype.hasOwnProperty.call(obj, key) ? read(obj[key]) : undefined;
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * PURE: the settings to use, given the raw stored texts (null = key absent).
 *
 *  - v2 present and readable → its whitelisted keys, coerced to boolean; unknown keys are ignored.
 *  - otherwise v1 present → MIGRATION: only the whitelisted display prefs that are real booleans are
 *    copied. strategyMode / engine / maxDepth / timeBudgetMs / customWeights / customWeightsName and
 *    anything else are dropped without being interpreted (so a weights blob that made the old loader
 *    throw – and wipe every setting – is simply ignored).
 *  - a bad field yields the default for THAT field only; malformed JSON yields the defaults. Never throws.
 */
export function migrateSettings(rawV2: string | null, rawV1: string | null): AppSettings {
  const v2 = parseObject(rawV2);
  if (v2) return pickPrefs(v2, coerceBoolean);
  const v1 = parseObject(rawV1);
  if (v1) return pickPrefs(v1, (v) => (typeof v === 'boolean' ? v : undefined));
  return DEFAULT_SETTINGS;
}

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Load (and migrate once). Touches exactly two keys – the v2 settings and the legacy v1 settings –
 * and never the saved game or the recorded results. The legacy key is removed only after the v2
 * settings were written, so a full or read-only store loses nothing.
 */
export function loadSettings(storage: SettingsStorage): AppSettings {
  let rawV2: string | null = null;
  let rawV1: string | null = null;
  try {
    rawV2 = storage.getItem(SETTINGS_KEY);
    rawV1 = storage.getItem(LEGACY_SETTINGS_KEY);
  } catch {
    return DEFAULT_SETTINGS;
  }
  const settings = migrateSettings(rawV2, rawV1);
  if (rawV1 !== null) {
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      storage.removeItem(LEGACY_SETTINGS_KEY);
    } catch {
      /* storage unavailable – the migration simply runs again on the next load */
    }
  }
  return settings;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // access denied (blocked cookies / sandboxed frame)
  }
}

const store = browserStorage();
let current: AppSettings = store ? loadSettings(store) : DEFAULT_SETTINGS;
const listeners = new Set<() => void>();

export const settingsStore = {
  get: (): AppSettings => current,
  set(patch: Partial<AppSettings>): void {
    current = pickPrefs({ ...current, ...patch }, coerceBoolean);
    try {
      store?.setItem(SETTINGS_KEY, JSON.stringify(current));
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
