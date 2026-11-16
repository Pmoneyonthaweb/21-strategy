import { readFileSync, writeFileSync } from 'node:fs';
import { lateExperiments } from './lateExperiments';
import { type Model } from './model';
import { DEFAULT_SCENARIO, play, TARGET } from './sim';

/** Off-policy diagnostic: does visible composition improve prediction of live-policy final outcomes? */
const scenario = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };
type Row = { shoe: number; basic: number[]; extra: number[]; hit: number };
const logistic = (x: number) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, x))));
const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i]!, 0);
function collect(start: number, count: number, model: Model): Row[] {
  const live = lateExperiments(scenario, model, []).live;
  const rows: Row[] = [];
  for (let seed = start; seed < start + count; seed++) {
    const game = play(seed, scenario, live, { audit: true });
    for (const decision of game.audit!) {
      if (typeof decision.choice !== 'number') continue;
      const s = decision.state;
      const n = s.unseen.reduce((sum, x) => sum + x, 0);
      if (n !== s.undealt + s.unknown) throw new Error('Prediction sees an invalid public count');
      const gap = Math.max(-2, Math.min(2, (s.bankroll - TARGET) / 2_000));
      const cards = (n - 26) / 26;
      const ace = (s.unseen[0]! / n - 1 / 13) * 5;
      const ten = (s.unseen.slice(9).reduce((a, b) => a + b, 0) / n - 4 / 13) * 3;
      const basic = [1, gap, cards, gap * cards, gap * gap, cards * cards];
      rows.push({ shoe: seed, basic, extra: [ace, ten, ace * gap, ten * gap], hit: Number(game.score >= TARGET) });
    }
  }
  return rows;
}
function fit(rows: Row[], composition: boolean): number[] {
  const size = rows[0]!.basic.length + (composition ? rows[0]!.extra.length : 0);
  let w = new Array<number>(size).fill(0);
  // Full batch gradient descent with a shared deterministic update rule and ridge penalty.
  for (let epoch = 0; epoch < 500; epoch++) {
    const grad = new Array<number>(size).fill(0);
    for (const row of rows) {
      const x = composition ? [...row.basic, ...row.extra] : row.basic;
      const e = logistic(dot(w, x)) - row.hit;
      for (let i = 0; i < size; i++) grad[i]! += e * x[i]!;
    }
    w = w.map((v, i) => v - 0.5 * (grad[i]! / rows.length + (i ? 0.002 * v : 0)));
  }
  return w;
}
function evaluate(rows: Row[], wBase: number[], wComposition: number[]) {
  const perShoe = new Map<number, { base: number; composition: number; count: number }>();
  let baseBrier = 0, compositionBrier = 0, baseLogLoss = 0, compositionLogLoss = 0;
  for (const row of rows) {
    const base = logistic(dot(wBase, row.basic));
    const composition = logistic(dot(wComposition, [...row.basic, ...row.extra]));
    const old = perShoe.get(row.shoe) ?? { base: 0, composition: 0, count: 0 };
    const a = (base - row.hit) ** 2, b = (composition - row.hit) ** 2;
    old.base += a; old.composition += b; old.count++;
    perShoe.set(row.shoe, old);
    baseBrier += a; compositionBrier += b;
    baseLogLoss -= row.hit ? Math.log(Math.max(base, 1e-10)) : Math.log(Math.max(1 - base, 1e-10));
    compositionLogLoss -= row.hit ? Math.log(Math.max(composition, 1e-10)) : Math.log(Math.max(1 - composition, 1e-10));
  }
  const deltas = [...perShoe.values()].map(x => (x.composition - x.base) / x.count);
  const mean = deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
  const se = Math.sqrt(deltas.reduce((sum, d) => sum + (d - mean) ** 2, 0) / (deltas.length * (deltas.length - 1)));
  return { validationShoes: perShoe.size, validationOffers: rows.length, baseBrier: baseBrier / rows.length, compositionBrier: compositionBrier / rows.length, baseLogLoss: baseLogLoss / rows.length, compositionLogLoss: compositionLogLoss / rows.length, perShoeBrierDifference: mean, paired95: [mean - 1.96 * se, mean + 1.96 * se] };
}
const [cache, output, trainStartArg, trainShoesArg, validationStartArg, validationShoesArg] = process.argv.slice(2);
const trainStart = Number(trainStartArg), trainShoes = Number(trainShoesArg), validationStart = Number(validationStartArg), validationShoes = Number(validationShoesArg);
if (!cache || !output || ![trainStart, trainShoes, validationStart, validationShoes].every(Number.isSafeInteger) || trainShoes < 1 || validationShoes < 2 || trainStart + trainShoes > validationStart)
  throw new Error('Usage: continuationStudy.ts MODEL_CACHE OUT TRAIN_START TRAIN_SHOES VALIDATION_START VALIDATION_SHOES');
const [model] = JSON.parse(readFileSync(cache, 'utf8')) as Model[];
const train = collect(trainStart, trainShoes, model!);
const wBase = fit(train, false), wComposition = fit(train, true);
const validation = collect(validationStart, validationShoes, model!);
writeFileSync(output, JSON.stringify({ scenario, training: [trainStart, trainShoes], validation: [validationStart, validationShoes], trainOffers: train.length, weights: { basic: wBase, composition: wComposition }, ...evaluate(validation, wBase, wComposition) }, null, 2) + '\n');
