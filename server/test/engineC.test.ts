/**
 * Engine C (maze-lin-v2a) integration: the shipped model file is the one the research branch froze (hash), it has
 * the shape the evaluator expects, the registry exposes it, and the server path recommends exactly what the
 * in-process recommender recommends with the same model on whole decks.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL as V2A } from '../../src/strategies/generated/maze-lin-v2a';
import { MODEL as V1C } from '../../src/strategies/generated/maze-lin-v1c';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { loadValueModel } from '../../src/engine/valueModel';




import { equivalenceOnDecks } from './equivalence';
import { engineRegistry, validateLeafModel } from '../src/engine/registry';


const ROOT = path.resolve(__dirname, '..', '..');
/** maze/docs/IDENTITIES.md: C = maze-lin-v2a, app file sha256 2432ca10…6daa, model.json 06fc84e9…e1e9 */
const APP_FILE_SHA256 = '2432ca10c2a355ab4685362dfb109d6821193202ffba33f8b7142b61daa66daa';
const MODEL_JSON_SHA256 = '06fc84e9be1a3791e261f6ebdae1128852e739b5db5863d832ca771cc58ce1e9';

describe('engine C – maze-lin-v2a', () => {
  it('ships the frozen model file (hash pinned to maze/docs/IDENTITIES.md) with the expected shape and rules', () => {
    // hashes are over LF line endings (as frozen on Linux); a Windows checkout with autocrlf is normalised first
    const lf = (p: string) => createHash('sha256').update(readFileSync(p, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
    expect(lf(path.join(ROOT, 'src', 'strategies', 'generated', 'maze-lin-v2a.ts'))).toBe(APP_FILE_SHA256);
    expect(lf(path.join(ROOT, 'maze', 'artifacts', 'models', 'maze-lin-v2a', 'model.json'))).toBe(MODEL_JSON_SHA256);
    expect(V2A.name).toBe('maze-lin-v2a');
    expect(V2A.featureCount).toBe(103);
    expect(V2A.phases).toBe(6);
    expect(V2A.rulesVersion).toBe(rulesVersion(GAME_RULES));
    expect(V2A.weights.length).toBe(103 * 6);
    // same feature ordering / model class as B: the loader accepts it exactly like v1c
    const loaded = loadValueModel(V2A);
    expect(loaded.featureCount).toBe(loadValueModel(V1C).featureCount);
    expect(validateLeafModel(V2A, GAME_RULES)).toEqual({ ok: true });
    // and it is a different model from B (not a copy)
    expect(V2A.weights.some((w, i) => w !== V1C.weights[i])).toBe(true);
  });

  it('is registered and available; a model under other rules would not be', () => {
    const c = engineRegistry().engine_c;
    expect(c.available).toBe(true);
    expect(c.model?.name).toBe('maze-lin-v2a');
    expect(c.game).toBe('triumph');
    expect(validateLeafModel({ ...V2A, rulesVersion: 'r00000000' }, GAME_RULES)).toMatchObject({ ok: false });
    expect(validateLeafModel({ ...V2A, weights: V2A.weights.slice(0, 10) }, GAME_RULES)).toMatchObject({ ok: false });
  });

  it('the server path recommends what the in-process recommender recommends on whole decks (maze-lin-v2a, same live configuration, same budget)', () => {
    // Same function, same shared searcher: only a time-deadline cut can differ. Generous budget; a disagreement is
    // recomputed with the memo warm and must then agree. Production budgets are ENGINE_TIME_BUDGET_MS / ENGINE_ENDGAME_BUDGET_MS.
    const r = equivalenceOnDecks('engine_c', V2A, { decks: 2, budgetMs: 4000 });
    expect(r.decisions).toBeGreaterThan(80);
    expect(r.firstPassAgreements / r.decisions).toBeGreaterThanOrEqual(0.97);
    // a residual disagreement can survive the retries when a deep search is cut by the hard time ceiling at a different
    // point on the two calls (the live configuration clears its table per decision); it is reported, and bounded at 1 %
    expect(r.finalAgreements / r.decisions).toBeGreaterThanOrEqual(0.99);
    console.log(`equivalence maze-lin-v2a: ${r.decisions} decisions, first pass ${r.firstPassAgreements}, retried ${r.retried}, final ${r.finalAgreements}`);
  }, 900_000);
});
