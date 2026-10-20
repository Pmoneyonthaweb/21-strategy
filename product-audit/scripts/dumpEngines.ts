/** Print engine specs (label, policy, model, search config) as JSON – run inside a checkout: npx tsx <this> name1 name2 */
import { createHash } from 'node:crypto';
import { engineSpec } from '../../scripts/engines';
const out = process.argv.slice(2).map((name) => {
  const s = engineSpec(name) as unknown as { label: string; policy: string; model?: { name?: string; version?: number | string; rulesVersion?: string; weights?: unknown }; search?: unknown };
  const search = JSON.stringify(s.search ?? null, (_k, v) => (v === Infinity ? 'Infinity' : v));
  return {
    name,
    label: s.label,
    policy: s.policy,
    model: s.model ? { name: s.model.name ?? null, version: s.model.version ?? null, rulesVersion: s.model.rulesVersion ?? null, weightsSha256: createHash('sha256').update(JSON.stringify(s.model.weights ?? null)).digest('hex') } : null,
    search: JSON.parse(search),
    searchSha256: createHash('sha256').update(search).digest('hex'),
  };
});
console.log(JSON.stringify(out, null, 2));
