/** Tiny in-memory localStorage stand-in for the node test environment (string values, insertion order). */
export class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  /** Every key that was written or removed (reads are not recorded). */
  readonly touched: string[] = [];

  constructor(initial: Readonly<Record<string, string>> = {}) {
    for (const [k, v] of Object.entries(initial)) this.map.set(k, v);
  }

  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.touched.push(key);
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.touched.push(key);
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}

/** A store whose every access throws (blocked cookies, quota, sandboxed frame). */
export const THROWING_STORAGE: Storage = {
  get length(): number {
    throw new Error('denied');
  },
  key(): string | null {
    throw new Error('denied');
  },
  getItem(): string | null {
    throw new Error('denied');
  },
  setItem(): void {
    throw new Error('denied');
  },
  removeItem(): void {
    throw new Error('denied');
  },
  clear(): void {
    throw new Error('denied');
  },
};
