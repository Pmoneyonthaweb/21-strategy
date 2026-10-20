/**
 * State contract `maze-state/1` (shared by the TypeScript tools and the Rust core) and a persistent client for the
 * Rust `maze-solve` process.
 *
 * Convention: at a DECISION node the revealed card is ALREADY removed from `deck` (exactly like the app's
 * CompactState after `s.deck[r]--`). At a CHANCE node no card is revealed. Values are expected ADDITIONAL points; the
 * banked score is not part of the state (it does not change any future reward).
 *
 * Columns are carried as summaries {count, hard, ace, sevens} – the four facts the app's 10-bit column code packs –
 * in PHYSICAL order, so an action's `target` / `hold` index is the screen column.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { unpackCode } from '../../src/engine/columnTable';
import type { CompactState } from '../../src/engine/compactGame';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';

export const STATE_CONTRACT = 'maze-state/1';
export const RULES_VERSION = rulesVersion(GAME_RULES);

export interface MazeCol {
  count: number;
  hard: number;
  ace: boolean;
  sevens: boolean;
}
export interface MazeState {
  contract: string;
  rulesVersion: string;
  cols: MazeCol[];
  deck: number[];
  holds: number;
  busts: number;
  streak: number;
}

export function toMazeState(s: CompactState): MazeState {
  return {
    contract: STATE_CONTRACT,
    rulesVersion: RULES_VERSION,
    cols: Array.from(s.cols, (code) => {
      const u = unpackCode(code);
      return { count: u.cardCount, hard: u.hardTotal, ace: u.hasAce, sevens: u.allSevens };
    }),
    deck: Array.from(s.deck.subarray(0, 10)),
    holds: s.holds,
    busts: s.busts,
    streak: s.streak,
  };
}

export interface RustActionValue {
  hold: number | null;
  target: number;
  value: number;
}
export interface RustResult {
  id: string;
  status: 'exact' | 'incomplete' | 'error';
  value?: number | null;
  actions?: RustActionValue[];
  expanded?: number;
  ms?: number;
  error?: string;
}

/** One persistent `maze-solve` process (rules + memo loaded once). Requests are answered in order. */
export class RustMaze {
  private proc: ChildProcessWithoutNullStreams;
  private pending: ((r: RustResult) => void)[] = [];
  private seq = 0;

  constructor(opts: { bin?: string; rules?: string; maxExpanded?: number; unsafe?: boolean } = {}) {
    const bin = opts.bin ?? 'maze/rust/maze-core/target/release/maze-solve';
    const args = ['--rules', opts.rules ?? `maze/config/rules-${RULES_VERSION}.json`];
    if (opts.maxExpanded !== undefined) args.push('--max-expanded', String(opts.maxExpanded));
    if (opts.unsafe) args.push('--unsafe');
    this.proc = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stderr.on('data', (d) => process.stderr.write(`[maze-solve] ${d}`));
    createInterface({ input: this.proc.stdout }).on('line', (line) => {
      const cb = this.pending.shift();
      if (cb) cb(JSON.parse(line) as RustResult);
    });
  }

  private request(body: object): Promise<RustResult> {
    return new Promise((resolve) => {
      this.pending.push(resolve);
      this.proc.stdin.write(JSON.stringify({ id: String(this.seq++), ...body }) + '\n');
    });
  }

  chance(state: MazeState): Promise<RustResult> {
    return this.request({ kind: 'chance', state });
  }

  /** `state.deck` must already exclude `card`. */
  decision(state: MazeState, card: number): Promise<RustResult> {
    return this.request({ kind: 'decision', card, state });
  }

  close(): void {
    this.proc.stdin.end();
  }
}
