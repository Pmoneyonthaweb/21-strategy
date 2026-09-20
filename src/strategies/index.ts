/**
 * Registry of learned strategies (value models). Generated model files live in
 * ./generated and are (re)listed in ./generated/index.ts by `npm run train`.
 * Every model carries its provenance and validation results; successful
 * models are never overwritten – a new version gets a new name.
 */
import type { ValueModelData } from '../engine/valueModel';
import { GENERATED_MODELS } from './generated/index';

export const STRATEGY_MODELS: Readonly<Record<string, ValueModelData>> = GENERATED_MODELS;

export function modelByName(name: string): ValueModelData {
  const m = STRATEGY_MODELS[name];
  if (!m) throw new Error(`Unknown strategy model "${name}" (available: ${Object.keys(STRATEGY_MODELS).join(', ') || 'none'})`);
  return m;
}

export function listModels(): readonly ValueModelData[] {
  return Object.values(STRATEGY_MODELS);
}
