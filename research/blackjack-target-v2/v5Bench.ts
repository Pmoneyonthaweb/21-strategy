import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { v5Experiments } from './v5Experiments';
import { train, type Model } from './model';
import { DEFAULT_SCENARIO, play, TARGET, type AuditChoice } from './sim';

export const scenario = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };
const trainStart = 8_400_000;
const trainGames = 10_000;
const [prefix, startArg, sizeArg, ...requested] = process.argv.slice(2);
const start = Number(startArg);
const size = Number(sizeArg);
if (!prefix || !Number.isSafeInteger(start) || start <= trainStart + trainGames || !Number.isSafeInteger(size) || size < 1) throw new Error('Usage: v5Bench.ts OUTPUT_PREFIX START_SEED SHOES [POLICIES...]');
const cache = prefix + '.models.json';
const models: Model[] = existsSync(cache) ? JSON.parse(readFileSync(cache, 'utf8')) as Model[] : [undefined, 0, 1, 2].map(limit => train(scenario, trainStart, trainGames, limit));
if (!existsSync(cache)) writeFileSync(cache, JSON.stringify(models));
const implementations = v5Experiments(scenario, models[0]!, models.slice(1));
const names = (requested.length ? requested : Object.keys(implementations)) as (keyof typeof implementations)[];
if (new Set(names).size !== names.length || names.some(n => !Object.hasOwn(implementations, n))) throw new Error('Invalid policy names');
const sha = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const inputs = ['v5Bench.ts','v5Experiments.ts','v4Experiments.ts','lateExperiments.ts','rollout.ts','shoeRollout.ts','model.ts','endgame.ts','sim.ts','policies.ts', '../../src/blackjack/match.ts','../../src/blackjack/rules.ts'];
const config = { start, size, names, scenario, training: [trainStart, trainGames], modelHash: sha(JSON.stringify(models)), sourceHash: sha(inputs.map(p => readFileSync(new URL(p, import.meta.url), 'utf8')).join('\n')) };
type Stats = { score: number; bankroll: number; bankrupt: boolean; drawdown: number; meanBetMs: number; meanActMs: number; betCalls: number; actCalls: number; exactBets: number; lateOffers: number; earlyActions: number };
type Row = { seed: number; results: Record<string, Stats> };
const path = prefix + '.json';
const previous = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as { config: typeof config; rows: Row[] } : { config, rows: [] };
if (JSON.stringify(previous.config) !== JSON.stringify(config) || previous.rows.length > size || previous.rows.some((row, i) => row.seed !== start + i)) throw new Error('Checkpoint mismatch');
const rows = previous.rows;
const isAudit = (v: unknown): v is AuditChoice => typeof v === 'object' && v !== null;
const mean = (v: number[]) => v.reduce((sum, x) => sum + x, 0) / Math.max(1, v.length);
function runs(seed: number, name: keyof typeof implementations): Stats {
  const p = implementations[name];
  let exactBets = 0;
  let lateOffers = 0;
  let earlyActions = 0;
  const g = play(seed, scenario, {
    bet(s, time) {
      const result = p.bet(s, time);
      if (s.count.undealt + 4 <= 12) lateOffers++;
      if (isAudit(result) && result.basis === 'exact late-shoe betting') exactBets++;
      return result;
    },
    act(s, time) {
      const result = p.act(s, time);
      if (s.count.undealt > scenario.cut && isAudit(result) && result.basis === 'exact round with approximate continuation') earlyActions++;
      return result;
    },
  });
  return { score: g.score, bankroll: g.bankroll, bankrupt: g.bankrupt, drawdown: g.drawdown, meanBetMs: mean(g.latency.bets), meanActMs: mean(g.latency.actions), betCalls: g.latency.bets.length, actCalls: g.latency.actions.length, exactBets, lateOffers, earlyActions };
}
for (let i = rows.length; i < size; i++) {
  const seed = start + i;
  rows.push({ seed, results: Object.fromEntries(names.map(name => [name, runs(seed, name)])) });
  if ((i + 1) % 50 === 0 || i === size - 1) {
    writeFileSync(path + '.tmp', JSON.stringify({ config, rows }));
    renameSync(path + '.tmp', path);
    console.log(JSON.stringify({ completed: i + 1, size, hits: Object.fromEntries(names.map(n => [n, rows.filter(r => r.results[n]!.score >= TARGET).length])) }));
  }
}
