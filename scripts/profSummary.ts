/**
 * Summarise V8 .cpuprofile files (from `node --cpu-prof`): self time by function, as percentages.
 *
 *   npx tsx scripts/profSummary.ts sim-results/prof [--top 25]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

interface ProfNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  children?: number[];
}
interface Profile {
  nodes: ProfNode[];
  samples: number[];
  timeDeltas: number[];
}

const dir = process.argv[2] ?? 'sim-results/prof';
const topArg = process.argv.indexOf('--top');
const top = topArg >= 0 ? Number(process.argv[topArg + 1]) : 25;
const files = readdirSync(dir).filter((f) => f.endsWith('.cpuprofile'));
if (files.length === 0) throw new Error(`no .cpuprofile in ${dir}`);

// The main-thread profile is the largest file (worker/loader profiles are tiny).
const file = files.map((f) => ({ f, size: readFileSync(join(dir, f)).length })).sort((a, b) => b.size - a.size)[0]!.f;
const prof = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Profile;
const byId = new Map(prof.nodes.map((n) => [n.id, n]));
const self = new Map<string, number>();
let total = 0;
for (let i = 0; i < prof.samples.length; i++) {
  const n = byId.get(prof.samples[i]!)!;
  const dt = prof.timeDeltas[i] ?? 0;
  const url = n.callFrame.url.replace(/^.*[\\/]/, '');
  const name = `${n.callFrame.functionName || '(anonymous)'}${url ? `  [${url}:${n.callFrame.lineNumber + 1}]` : ''}`;
  self.set(name, (self.get(name) ?? 0) + dt);
  total += dt;
}
console.log(`\n${file} · ${(total / 1000).toFixed(0)} ms sampled\n`);
console.log('  self %   self ms   function');
for (const [name, t] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, top)) {
  console.log(`  ${((100 * t) / total).toFixed(1).padStart(5)}   ${(t / 1000).toFixed(0).padStart(7)}   ${name}`);
}
