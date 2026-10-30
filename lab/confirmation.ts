import { describe } from './stats';

export const confirmationPolicy = Object.freeze({ version: 2, objective: 'mean', scoreMax: 100000, perfectMargin: .01, tailMargin: .005, tailThreshold: 6000, familyAlpha: .05, maxAttempts: 3, latencyP95: 78, latencyMax: 150 });
/** 100000 is a deliberately loose upper bound for implemented rules: <=52 clears,
 * each <=1000 base +1000 streak, with at most 26 clears (each needs >=2 cards),
 * plus 1000 Perfect. The bound must be re-audited if rules change. */
export function binaryUpper(events: number, n: number, alpha: number) {
  if (!Number.isInteger(events) || !Number.isInteger(n) || n < 1 || events < 0 || events > n || !(alpha > 0 && alpha < 1)) throw new Error('Invalid binary bound');
  // Exact one-sided binomial zero-event bound; Hoeffding otherwise (conservative).
  return events === 0 ? -Math.expm1(Math.log(alpha) / n) : Math.min(1, events / n + Math.sqrt(Math.log(1 / alpha) / (2 * n)));
}
export function pairedBinary(base: boolean[], candidate: boolean[], alpha: number) {
  if (base.length !== candidate.length || !base.length) throw new Error('Invalid paired binary sample');
  const n = base.length, gains = base.filter((b, i) => !b && candidate[i]).length, losses = base.filter((b, i) => b && !candidate[i]).length;
  const lower = -binaryUpper(losses, n, alpha / 2); // discard uncertain benefit: safe conservative lower bound
  const upper = binaryUpper(gains, n, alpha / 2);
  return { n, gains, losses, difference: (gains - losses) / n, lower, upper, method: 'paired discordance: exact zero-event/Hoeffding bounds; benefits discarded in non-inferiority bound' };
}
export function confirmation(base: number[], candidate: number[], basePerfect: boolean[], candidatePerfect: boolean[], practical: number, alpha: number) {
  const n = base.length, max = confirmationPolicy.scoreMax;
  if (n < 2 || candidate.length !== n || basePerfect.length !== n || candidatePerfect.length !== n || !(alpha > 0 && alpha < 1) || !Number.isFinite(practical) || practical < 0) throw new Error('Invalid confirmation sample');
  if ([...base, ...candidate].some(x => !Number.isFinite(x) || x < 0 || x > max)) throw new Error('Scoring bound violated; evaluator review required');
  const differences = candidate.map((x, i) => x - base[i]!);
  const summary = describe(differences);
  // Union-bound allocation across three required constraints; independent pairs assumed.
  const componentAlpha = alpha / 3;
  const radius = 2 * max * Math.sqrt(Math.log(1 / componentAlpha) / (2 * n));
  const meanLower = summary.mean - radius;
  const perfect = pairedBinary(basePerfect, candidatePerfect, componentAlpha);
  const tail = pairedBinary(base.map(x => x < confirmationPolicy.tailThreshold), candidate.map(x => x < confirmationPolicy.tailThreshold), componentAlpha);
  const eligible = n >= 30 && summary.sd > 0;
  const qualified = eligible && meanLower > practical && perfect.lower >= -confirmationPolicy.perfectMargin && tail.upper <= confirmationPolicy.tailMargin;
  return { n, alpha, componentAlpha, mean: summary.mean, meanLower, perfect, tail, eligible, qualified, decision: qualified ? 'MANUAL_RESEARCH_REVIEW_REQUIRED' : 'INCONCLUSIVE_CONFIRMATION', method: 'fixed-sample bounded Hoeffding mean + paired discordance guardrails; conservative, no Gaussian/bootstrap coverage assumption', warning: 'Loose score bound can require impractically large N. Automatic promotion remains locked.' };
}
export function samplePlan(differences: number[], practical: number, alpha: number, budget: number) {
  if (differences.length < 2 || practical <= 0 || !(alpha > 0 && alpha < 1) || !Number.isInteger(budget) || budget < 2) throw new Error('Invalid planning inputs');
  const sd = describe(differences).sd;
  // Conservative normal planning approximation, not a guarantee or promotion test.
  const z = Math.sqrt(2 * Math.log(1 / alpha));
  const approximateN = Math.ceil(((z + .842) * sd / practical) ** 2);
  return { developmentN: differences.length, sd, practical, alpha, approximateN, budget, feasibleApproximation: budget >= approximateN && differences.length >= 30, warning: '80% power normal approximation from development variance; finite-sample confirmation and guardrails can require much more. Tiny pilot variance is unreliable.' };
}
