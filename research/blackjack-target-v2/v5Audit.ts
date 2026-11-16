import { readFileSync, writeFileSync } from 'node:fs';
import { type Model } from './model';
import { DEFAULT_SCENARIO, play, TARGET, type AuditRecord } from './sim';
import { v5Experiments } from './v5Experiments';

const [modelsPath, freshPath, output] = process.argv.slice(2);
if (!modelsPath || !freshPath || !output) throw new Error('Usage: v5Audit.ts MODEL_CACHE FRESH_SHARD_JSON OUTPUT');
const scenario = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };
const models = JSON.parse(readFileSync(modelsPath, 'utf8')) as Model[];
const policies = v5Experiments(scenario, models[0]!, models.slice(1));
const rows = (JSON.parse(readFileSync(freshPath, 'utf8')) as { rows: { seed: number; results: Record<string, { score: number }> }[] }).rows;
function firstDifference(a: readonly AuditRecord[], b: readonly AuditRecord[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (JSON.stringify(a[i]!.state) !== JSON.stringify(b[i]!.state)) break;
    if (a[i]!.choice !== b[i]!.choice) return { live: a[i], combined: b[i] };
  }
  return null;
}
const examples = [];
for (const category of ['candidateOnly', 'controlOnly'] as const) {
  for (const row of rows) {
    const control = row.results.combined!.score >= TARGET;
    const candidate = row.results.wideActions!.score >= TARGET;
    if (category === 'candidateOnly' ? !candidate || control : !control || candidate) continue;
    const live = play(row.seed, scenario, policies.combined, { audit: true });
    const combined = play(row.seed, scenario, policies.wideActions, { audit: true });
    const decision = firstDifference(live.audit!, combined.audit!);
    if (!decision) continue;
    examples.push({ category, seed: row.seed, liveScore: live.score, combinedScore: combined.score, firstDifference: decision });
    if (examples.filter(e => e.category === category).length >= 3) break;
  }
}
writeFileSync(output, JSON.stringify({ scenario, examples }, null, 2) + '\n');
