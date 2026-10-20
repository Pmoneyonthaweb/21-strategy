/**
 * Reading maze datasets and turning samples into training rows.
 *
 * A training ROW is one (sample, action) pair: the post-decision position of that action (a chance node – exactly what
 * the search evaluates at a leaf) and its label for the FUTURE value V(post) = label(action) − reward(action). Rows of
 * one sample share an id, so the trainer can fit within-sample DIFFERENCES (the part of a value that decides moves).
 *
 * Label honesty is carried into every row: `kind` (exact | rollout | search), the teacher, and a variance:
 *  - exact   : variance 0 (the whole maze below was solved)
 *  - rollout : sample variance / K of V^{π_c}; plus the PAIRED variance of differences to the sample's other actions
 *  - search  : unknown variance (an estimate, not a measurement) – used for diagnostics only by default
 *
 * SPLITS are by SOURCE GAME, never by row: every row of a game goes to the same split (consecutive positions of one
 * game are correlated). split = 'val' when game % 10 === 7, else 'train'. The reserved dev / final DECKS are a
 * different seed stream and never appear in any dataset (maze/scripts/checkLeakage.ts verifies).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { getCompactRules, type CompactRules } from '../../src/engine/compactGame';
import { extractFeatures, phaseOf } from '../../src/engine/features';
import { GAME_RULES } from '../../src/config/gameRules';
import type { PostState } from './labels';

export interface SampleAction {
  move: number;
  hold: number;
  target: number;
  reward: number;
  bust: boolean;
  gameOver: boolean;
  post: PostState;
}
export interface SampleLabel {
  kind: 'exact' | 'rollout' | 'search' | 'trunc' | 'trunc-cv' | 'rollout-cv';
  rawReturns?: number[][];
  teacher: string;
  values?: number[];
  returns?: number[][];
  K?: number;
  depth?: number;
}
export interface Sample {
  schema: string;
  id: string;
  group: string;
  source: string;
  game: number;
  cardIndex: number;
  sampleProb: number;
  key: string;
  rulesVersion: string;
  state: PostState & { card: number };
  tags: Record<string, unknown>;
  actions: SampleAction[];
  labels: SampleLabel[];
}

export function splitOf(game: number): 'train' | 'val' {
  return game % 10 === 7 ? 'val' : 'train';
}

export function* readSamples(dirs: string[]): Generator<Sample> {
  for (const dir of dirs) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl.gz')).sort();
    for (const f of files) {
      const text = gunzipSync(readFileSync(`${dir}/${f}`)).toString('utf8');
      for (const line of text.split('\n')) if (line.trim()) yield JSON.parse(line) as Sample;
    }
  }
}

/** Per-action label: mean of the action (reward + future), its variance, and the paired-difference variance. */
export interface ActionTarget {
  q: number;
  varQ: number;
  kind: SampleLabel['kind'];
}

export function primaryTargets(s: Sample): { kind: SampleLabel['kind']; q: number[]; varQ: number[]; pairedVar: number[][] | null } | null {
  const ex = s.labels.find((l) => l.kind === 'exact');
  if (ex && ex.values) return { kind: 'exact', q: ex.values, varQ: ex.values.map(() => 0), pairedVar: null };
  // full rollouts first; truncated (bootstrapped) rollouts only when a sample has no full rollout
  // luck-corrected labels first (same expectation, far lower variance), then plain full rollouts, then truncated
  const ro = s.labels.find((l) => l.kind === 'rollout-cv') ?? s.labels.find((l) => l.kind === 'trunc-cv') ?? s.labels.find((l) => l.kind === 'rollout') ?? s.labels.find((l) => l.kind === 'trunc');
  if (ro && ro.returns) {
    const K = ro.returns[0]!.length;
    const q = ro.returns.map((row) => row.reduce((a, b) => a + b, 0) / K);
    const varQ = ro.returns.map((row, i) => row.reduce((a, b) => a + (b - q[i]!) ** 2, 0) / (K - 1) / K);
    const pairedVar = ro.returns.map((ra, i) =>
      ro.returns!.map((rb, j) => {
        if (i === j) return 0;
        const d = ra.map((x, k) => x - rb[k]!);
        const md = q[i]! - q[j]!;
        return d.reduce((a, b) => a + (b - md) ** 2, 0) / (K - 1) / K;
      }),
    );
    return { kind: ro.kind, q, varQ, pairedVar };
  }
  return null;
}

const cr: CompactRules = getCompactRules(GAME_RULES);
const colsBuf = new Int32Array(4);
const deckBuf = new Int32Array(16);

/** Features of a post-decision position, with the app's own extractor (feature count `nf`). */
export function postFeatures(p: PostState, nf: number, out = new Float64Array(nf)): Float64Array {
  for (let c = 0; c < 4; c++) colsBuf[c] = p.cols[c]!;
  deckBuf.fill(0);
  for (let r = 0; r < 10; r++) deckBuf[r] = p.deck[r]!;
  const full = new Float64Array(Math.max(nf, 113));
  extractFeatures(colsBuf, deckBuf, p.n, p.holds, p.busts, p.streak, p.score, false, cr, full, 0, nf);
  for (let i = 0; i < nf; i++) out[i] = full[i]!;
  return out;
}

export { phaseOf };
