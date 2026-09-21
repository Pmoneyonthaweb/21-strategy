/**
 * Settings migration: 'twentyone.settings.v1' (strategy mode, engine, depth, budget, custom V1
 * weights + display prefs) → 'twentyone.settings.v2' (display prefs ONLY). Whatever an earlier build –
 * or a hand edit – left in storage, loading must yield valid settings, keep every valid display
 * pref, remove the v1 key and leave the saved game and the recorded results untouched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { createSession, deserializeSession, enterCard, serializeSession } from '../engine/session';
import { recommendMove } from '../engine/strategyEngine';
import { DEFAULT_SETTINGS, LEGACY_SETTINGS_KEY, SETTINGS_KEY, loadSettings, migrateSettings, type AppSettings } from '../hooks/settingsStore';
import { RESULTS_KEY } from '../hooks/realResults';
import type { Rank } from '../types/game';
import { MemoryStorage, THROWING_STORAGE } from './memoryStorage';

const SESSION_KEY = 'twentyone.session.v1';
const PREF_KEYS = ['debug', 'feedback', 'practiceTimer', 'showDeck', 'showExplanation'];

/** The display prefs an earlier build had stored – all different from the defaults, so "preserved" is visible. */
const OLD_PREFS = { showExplanation: false, showDeck: false, practiceTimer: true, debug: true, feedback: true };

function expectValid(s: AppSettings): void {
  expect(Object.keys(s).sort()).toEqual(PREF_KEYS);
  for (const v of Object.values(s)) expect(typeof v).toBe('boolean');
}

/** A real saved game (a few cards in), exactly as the store writes it. */
function savedSessionText(): string {
  let session = createSession();
  for (const card of ['7', 'T', 'A', '5', '9', 'T'] as Rank[]) session = enterCard(session, card, (st, c) => recommendMove(st, c, { engine: 'fast' }));
  expect(session.lastError).toBeNull();
  return JSON.stringify(serializeSession(session));
}

describe('migrateSettings (pure)', () => {
  it('nothing stored → the defaults', () => {
    expect(migrateSettings(null, null)).toEqual(DEFAULT_SETTINGS);
  });

  const selections: [string, Record<string, unknown>][] = [
    ...['CLASSIC', 'SAFE', 'SCORE', 'HIGH_ROLL', 'DYNAMIC'].map((m): [string, Record<string, unknown>] => [`strategyMode ${m}`, { strategyMode: m }]),
    ...['fast', 'expectimax', 'turbo'].map((e): [string, Record<string, unknown>] => [`engine ${e}`, { strategyMode: 'CLASSIC', engine: e }]),
    ['maxDepth "x"', { engine: 'expectimax', maxDepth: 'x' }],
    ['timeBudgetMs -5', { engine: 'expectimax', timeBudgetMs: -5 }],
    ['custom weights with unknown keys', { customWeights: { emptyColumn: 250, notAWeight: 'boom', nested: { a: [1, 2] } }, customWeightsName: 'mine' }],
    ['custom weights that are not an object', { customWeights: 'garbage', customWeightsName: 42 }],
    ['everything at once', { strategyMode: 'HIGH_ROLL', engine: 'turbo', maxDepth: 99, timeBudgetMs: 1e9, customWeights: [1, 2, 3], customWeightsName: null, somethingNew: { x: 1 } }],
  ];
  it.each(selections)('v1 with %s → display prefs kept, the rest dropped', (_name, strategyPart) => {
    const migrated = migrateSettings(null, JSON.stringify({ ...strategyPart, ...OLD_PREFS }));
    expectValid(migrated);
    expect(migrated).toEqual(OLD_PREFS);
    // and with no display prefs stored at all: the defaults
    expect(migrateSettings(null, JSON.stringify(strategyPart))).toEqual(DEFAULT_SETTINGS);
  });

  it.each(['[1,2]', 'null', '{', '', '42', '"SCORE"', 'true', 'undefined'])('malformed v1 text %j → the defaults, no throw', (raw) => {
    expect(migrateSettings(null, raw)).toEqual(DEFAULT_SETTINGS);
    expect(migrateSettings(raw, null)).toEqual(DEFAULT_SETTINGS);
  });

  it('a bad field yields the default for THAT field only', () => {
    const migrated = migrateSettings(null, JSON.stringify({ showExplanation: 'no', showDeck: false, practiceTimer: 1, debug: null, feedback: true }));
    expectValid(migrated);
    // v1 migration copies real booleans only
    expect(migrated).toEqual({ ...DEFAULT_SETTINGS, showDeck: false, feedback: true });
  });

  it('v2 wins over v1; v2 is whitelisted and coerced, unknown keys are ignored', () => {
    const v2 = JSON.stringify({ showDeck: false, debug: 'true', feedback: 1, practiceTimer: 'yes', strategyMode: 'SAFE', engine: 'fast', __proto__x: true });
    const s = migrateSettings(v2, JSON.stringify(OLD_PREFS));
    expectValid(s);
    expect(s).toEqual({ ...DEFAULT_SETTINGS, showDeck: false, debug: true, feedback: true });
    expect(s).not.toHaveProperty('strategyMode');
    expect(s).not.toHaveProperty('engine');
  });

  it('an unreadable v2 falls back to migrating v1', () => {
    expect(migrateSettings('{', JSON.stringify(OLD_PREFS))).toEqual(OLD_PREFS);
    expect(migrateSettings('[]', JSON.stringify(OLD_PREFS))).toEqual(OLD_PREFS);
  });

  it('prototype keys in the stored object never leak into the settings', () => {
    const s = migrateSettings(null, '{"__proto__":{"debug":true},"constructor":{"prototype":{"debug":true}},"showDeck":false}');
    expect(s).toEqual({ ...DEFAULT_SETTINGS, showDeck: false });
    expect(({} as Record<string, unknown>).debug).toBeUndefined();
  });
});

describe('loadSettings (storage)', () => {
  const v1Texts: string[] = [
    JSON.stringify({ strategyMode: 'CLASSIC', engine: 'fast', maxDepth: 3, timeBudgetMs: 35, customWeights: null, customWeightsName: null, ...OLD_PREFS }),
    JSON.stringify({ strategyMode: 'DYNAMIC', engine: 'turbo', maxDepth: 'x', timeBudgetMs: -5, customWeights: { bogus: true }, ...OLD_PREFS }),
    '[1,2]',
    'null',
    '{',
  ];

  it.each(v1Texts)('v1 %j: writes v2, removes v1, leaves the saved game and the results byte-identical', (v1) => {
    const session = savedSessionText();
    const results = JSON.stringify([{ id: 1, at: '2026-09-20T10:00:00.000Z', score: 8200, opponent: null, mode: 'SAFE', notes: '' }]);
    const storage = new MemoryStorage({ [LEGACY_SETTINGS_KEY]: v1, [SESSION_KEY]: session, [RESULTS_KEY]: results });

    const settings = loadSettings(storage);

    expectValid(settings);
    expect(settings).toEqual(v1.startsWith('{"') ? OLD_PREFS : DEFAULT_SETTINGS);
    expect(storage.getItem(LEGACY_SETTINGS_KEY)).toBeNull();
    expect(JSON.parse(storage.getItem(SETTINGS_KEY)!)).toEqual(settings);
    // only the two settings keys were ever written or removed
    expect(new Set(storage.touched)).toEqual(new Set([SETTINGS_KEY, LEGACY_SETTINGS_KEY]));
    expect(storage.getItem(SESSION_KEY)).toBe(session);
    expect(storage.getItem(RESULTS_KEY)).toBe(results);
    // … and the saved game still loads: it never held any strategy selection
    expect(session).not.toContain('strategyMode');
    const restored = deserializeSession(JSON.parse(storage.getItem(SESSION_KEY)!), GAME_RULES);
    expect(restored).not.toBeNull();
    expect(restored!.game.cardsProcessed).toBe(6);

    // a second load is a plain v2 read: same settings, nothing written
    storage.touched.length = 0;
    expect(loadSettings(storage)).toEqual(settings);
    expect(storage.touched).toEqual([]);
  });

  it('an existing v2 is used as is; a stale v1 next to it is removed without overriding it', () => {
    const storage = new MemoryStorage({
      [SETTINGS_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, showDeck: false }),
      [LEGACY_SETTINGS_KEY]: JSON.stringify({ strategyMode: 'SAFE', ...OLD_PREFS }),
    });
    expect(loadSettings(storage)).toEqual({ ...DEFAULT_SETTINGS, showDeck: false });
    expect(storage.getItem(LEGACY_SETTINGS_KEY)).toBeNull();
    expect(JSON.parse(storage.getItem(SETTINGS_KEY)!)).toEqual({ ...DEFAULT_SETTINGS, showDeck: false });
  });

  it('a fresh install writes nothing', () => {
    const storage = new MemoryStorage();
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(storage.touched).toEqual([]);
  });

  it('a store that throws on every access yields the defaults', () => {
    expect(loadSettings(THROWING_STORAGE)).toEqual(DEFAULT_SETTINGS);
  });

  it('a read-only store keeps the migrated prefs for this session and keeps v1 for the next attempt', () => {
    const storage = new MemoryStorage({ [LEGACY_SETTINGS_KEY]: JSON.stringify({ strategyMode: 'SCORE', ...OLD_PREFS }) });
    storage.setItem = () => {
      throw new Error('quota');
    };
    expect(loadSettings(storage)).toEqual(OLD_PREFS);
    expect(storage.getItem(LEGACY_SETTINGS_KEY)).not.toBeNull();
  });
});

describe('the app stores on top of a v1 install', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('settings migrate at start-up, the saved game is restored, and set() persists display prefs only', async () => {
    const session = savedSessionText();
    const storage = new MemoryStorage({
      [LEGACY_SETTINGS_KEY]: JSON.stringify({ strategyMode: 'HIGH_ROLL', engine: 'turbo', maxDepth: 'x', timeBudgetMs: -5, customWeights: { bogus: 1 }, ...OLD_PREFS, feedback: false }),
      [SESSION_KEY]: session,
    });
    vi.stubGlobal('localStorage', storage);
    vi.resetModules();
    const { settingsStore } = await import('../hooks/settingsStore');
    const { gameStore } = await import('../hooks/gameStore');

    expect(settingsStore.get()).toEqual({ ...OLD_PREFS, feedback: false });
    expect(storage.getItem(LEGACY_SETTINGS_KEY)).toBeNull();
    expect(storage.getItem(SESSION_KEY)).toBe(session);
    expect(gameStore.getSnapshot().session.game.cardsProcessed).toBe(6);

    // a stray key in a patch (an old caller, a hand edit) is never persisted
    settingsStore.set({ showDeck: true, ...({ strategyMode: 'SAFE' } as object) });
    expect(settingsStore.get()).toEqual({ ...OLD_PREFS, feedback: false, showDeck: true });
    expect(Object.keys(JSON.parse(storage.getItem(SETTINGS_KEY)!) as object).sort()).toEqual(PREF_KEYS);
  });
});
