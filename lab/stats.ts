/** Fixed-sample paired inference. Screening is selection evidence, never confirmation. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a += 0x6d2b79f5; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function quantile(sorted: number[], p: number): number {
  if (!sorted.length) throw new Error('Empty sample');
  const x = (sorted.length - 1) * p, i = Math.floor(x);
  return sorted[i]! + (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!) * (x - i);
}
export function describe(values: number[]) {
  if (!values.length || values.some(x => !Number.isFinite(x))) throw new Error('Invalid sample');
  const sorted = [...values].sort((a, b) => a - b), n = sorted.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const histogram: Record<string, number> = {};
  for (const x of values) { const bin = String(Math.floor(x / 500) * 500); histogram[bin] = (histogram[bin] ?? 0) + 1; }
  return { n, mean, sd, median: quantile(sorted, .5), min: sorted[0]!, max: sorted[n - 1]!, p01: quantile(sorted, .01), p10: quantile(sorted, .1), p25: quantile(sorted, .25), p75: quantile(sorted, .75), p90: quantile(sorted, .9), p95: quantile(sorted, .95), p99: quantile(sorted, .99), worstDecileMean: sorted.slice(0, Math.max(1, Math.ceil(n / 10))).reduce((a, b) => a + b, 0) / Math.max(1, Math.ceil(n / 10)), below6000: values.filter(x => x < 6000).length / n, histogram };
}
export function paired(base: number[], candidate: number[], alpha = .05, seed = 520026, resamples = 10000) {
  if (base.length !== candidate.length || base.length < 2 || !(alpha > 0 && alpha < 1)) throw new Error('Paired inference needs >=2 aligned games and valid alpha');
  if (!Number.isInteger(resamples) || resamples < 100 || resamples > 1000000) throw new Error('Invalid bootstrap resample budget');
  if ([...base, ...candidate].some(x => !Number.isFinite(x))) throw new Error('Nonfinite paired scores');
  const resolutionSupported = resamples * alpha / 2 >= 20;
  const difference = candidate.map((x, i) => x - base[i]!);
  const summary = describe(difference), random = rng(seed), boot: number[] = [];
  for (let k = 0; k < resamples; k++) { let total = 0; for (let i = 0; i < difference.length; i++) total += difference[Math.floor(random() * difference.length)]!; boot.push(total / difference.length); }
  boot.sort((a, b) => a - b);
  const ci = [quantile(boot, alpha / 2), quantile(boot, 1 - alpha / 2)] as [number, number];
  // A sample of one, or a coincidentally constant nonzero tiny sample, cannot establish improvement.
  const direction = base.length < 30 || !resolutionSupported || summary.sd === 0 ? 'INCONCLUSIVE' : ci[0] > 0 ? 'POSITIVE' : ci[1] < 0 ? 'NEGATIVE' : 'INCONCLUSIVE';
  return { ...summary, ci, resolutionSupported, inference: 'development percentile bootstrap; not a finite-sample coverage guarantee', confidence: 1 - alpha, alpha, bootstrapSeed: seed, resamples, direction, wins: difference.filter(x => x > 0).length / base.length, losses: difference.filter(x => x < 0).length / base.length, ties: difference.filter(x => x === 0).length / base.length, effectSize: summary.sd ? summary.mean / summary.sd : 0, standardError: summary.sd / Math.sqrt(base.length) };
}
export type Comparison = ReturnType<typeof paired>;
export function gate(result: Comparison, practical: number, safety: boolean, latency: boolean): string {
  if (!safety) return 'REJECTED_SAFETY';
  if (!latency) return 'REJECTED_LATENCY';
  if (!Number.isFinite(practical) || practical < 0) throw new Error('Invalid practical margin');
  if (result.n < 30 || !result.resolutionSupported) return 'INCONCLUSIVE';
  if (result.sd === 0 && result.mean >= 0) return 'INCONCLUSIVE';
  if (result.ci[1] < 0) return 'REJECTED_WEAKER';
  if (result.ci[0] > practical) return 'QUALIFIED';
  return 'INCONCLUSIVE';
}
/** An infinite family of final attempts has total type-I allocation <= familyAlpha. */
export function finalAlpha(attempt: number, familyAlpha = .05): number {
  if (!Number.isInteger(attempt) || attempt < 1 || !(familyAlpha > 0 && familyAlpha < 1)) throw new Error('Invalid final attempt/alpha');
  return familyAlpha / (attempt * (attempt + 1));
}
