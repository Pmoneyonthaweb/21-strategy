/**
 * In-memory sliding-window rate limiter (one web service, so one process). Keys are short strings such as
 * `login:ip:<ip>`; a bucket forgets itself after its window, so legitimate users sharing an address are delayed,
 * never permanently blocked.
 */
export interface RateLimitResult {
  readonly ok: boolean;
  readonly remaining: number;
  readonly retryAfterMs: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  check(key: string, limit: number, windowMs: number): RateLimitResult {
    const t = this.now();
    this.sweep(t);
    const arr = (this.buckets.get(key) ?? []).filter((x) => t - x < windowMs);
    if (arr.length >= limit) {
      this.buckets.set(key, arr);
      return { ok: false, remaining: 0, retryAfterMs: windowMs - (t - arr[0]!) };
    }
    arr.push(t);
    this.buckets.set(key, arr);
    return { ok: true, remaining: limit - arr.length, retryAfterMs: 0 };
  }

  /** Forget a key (after a successful login the failed-attempt counter resets). */
  reset(key: string): void {
    this.buckets.delete(key);
  }

  /** Forget everything (tests). */
  clear(): void {
    this.buckets.clear();
  }

  private sweep(t: number): void {
    if (t - this.lastSweep < 60_000) return;
    this.lastSweep = t;
    for (const [k, arr] of this.buckets) if (arr.length === 0 || t - arr[arr.length - 1]! > 3_600_000) this.buckets.delete(k);
  }
}
