/**
 * REGRESSION INVESTIGATION (product audit, BENCHMARK_METHOD.md §9) – mode "bust" (Triumph 21, GAME_RULES).
 *
 * For every (deck, new engine, old engine) case taken from the benchmark replays:
 *  1. FIRST DIVERGENCE – both engines played the same deck, so their games are identical until their moves first lead to
 *     different positions. Moves that differ only by column symmetry (e.g. a card into empty column 2 instead of empty
 *     column 3) give equivalent positions and are recorded as "cosmetic"; the first SUBSTANTIVE divergence is the first
 *     card whose two moves lead to positions that are not column permutations of each other. The common position before
 *     that card is rebuilt from the replays (both prefixes must reproduce it), and each engine's full move list must
 *     reproduce its recorded score (any mismatch is reported loudly).
 *  2. The position is described (columns, totals, STAYs/Holds, busts, streak, score, cards to come, the card, each move).
 *  3. Both moves are evaluated IN EXPECTATION from that position – never on the realised deck:
 *       · ≤ EXACT_MAX_CARDS cards after the decision: the repo's exact endgame solver with a PLAIN objective;
 *       · otherwise: paired rollouts with common random numbers under a fixed continuation policy.
 *  4. The divergence is classified (engine endgame window vs search, Hold vs plain, busts) and a verdict is given.
 *
 * CONTINUATION POLICY (rollouts) – chosen by measurement (--calibrate, 2026-10-07, Node 26, while the 7-thread final benchmark
 * ran on the same 8-core machine, so upper bounds): optimal@nodes=300+eg=6+egx=inf+egp=0 costs ≈ 98 / 65 / 32 / 16 ms CPU per
 * playout at 49 / 37 / 25 / 13 cards to come → one case with N = 300 (600 playouts) ≤ ≈ 59 s CPU (49 to come), typically
 * 10–40 s. Measured alternatives: nodes=400+eg=8 ≈ 144 ms (86 s/case), nodes=250+eg=8 ≈ 119 ms, nodes=400+eg=6 ≈ 115 ms
 * (69 s/case), nodes=250+eg=6 ≈ 85 ms – all at 49 to come. A 300-node search is the same engine at ≈ 1/27 of its
 * 8,000-node budget; it is a fixed, stated policy for BOTH moves, not the engines' own continuation.
 * EXACT SOLVER COST (cold memo, all root moves, same load): 10 cards after the decision 3–8 s, 11 cards 12–62 s; 12 cards
 * can take several minutes (only the two divergent moves are solved here, which roughly halves that). --exact-max-states
 * caps it (an unfinished solve falls back to rollouts, reported).
 *
 * Usage (from the repository root):
 *   npx tsx product-audit/regressions/investigate.ts --set smoke --from-summary product-audit/results/smoke/analysis/BENCHMARK_SUMMARY.json \
 *       --pairs "optimal@m=maze-lin-v1c:optimal,optimal:optimal6" --rollouts 40 --out product-audit/regressions/smoke.json
 *   npx tsx product-audit/regressions/investigate.ts --set final --from-summary product-audit/BENCHMARK_SUMMARY.json --rollouts 300 \
 *       --out product-audit/regressions/final.json
 * Options: --pairs "new:old,..." (engine names or tier labels Latest / Experimental / "Last Gen"), --decks "id,id,..." (or
 * indices), --rollouts N (300), --policy-nodes B (300), --policy-eg K (6), --exact-max-cards C (12), --exact-memo-log2 L (22),
 * --exact-max-states S (Infinity; an unfinished solve falls back to rollouts, reported), --max-cases K (new cases per run;
 * the --out file is a resumable store: finished cases with the same settings are kept and not recomputed), --force,
 * --md <path> (default product-audit/regressions/REGRESSIONS-<set>.md), --replays <dir>, --calibrate (time the
 * continuation policy and exit), --self-test (column-permutation / determinism check on the selected cases, no files written).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME_RULES } from '../../src/config/gameRules';
import { compactApply, copyCompact, createCompactState, encodeMove, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { F_T21, F_T5, F_T521, F_T777 } from '../../src/engine/columnTable';
import { EndgameSolver } from '../../src/engine/endgameSolver';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { rankAt } from '../../src/engine/cards';
import { chooserFor, engineSpec } from '../../scripts/engines';

// ---------------------------------------------------------------------------------------------------------------------
// Constants, CLI
// ---------------------------------------------------------------------------------------------------------------------

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RULES = GAME_RULES;
const CR = getCompactRules(RULES);
const T = CR.table;
const NCOL = RULES.columnCount;

const TIER_TO_ENGINE: Record<string, string> = { Latest: 'optimal', Experimental: 'optimal@m=maze-lin-v1c', 'Last Gen': 'optimal6' };
const ENGINE_TO_TIER: Record<string, string> = Object.fromEntries(Object.entries(TIER_TO_ENGINE).map(([k, v]) => [v, k]));

interface Args {
  set: string;
  pairs: { newE: string; oldE: string }[] | null;
  decks: string[] | null;
  fromSummary: string | null;
  rollouts: number;
  policyNodes: number;
  policyEg: number;
  exactMaxCards: number;
  exactMemoLog2: number;
  exactMaxStates: number;
  maxCases: number;
  force: boolean;
  out: string;
  md: string;
  replays: string;
  calibrate: boolean;
  selfTest: boolean;
}

function engineName(label: string): string {
  const t = label.trim();
  return TIER_TO_ENGINE[t] ?? t;
}

function parseArgs(argv: string[]): Args {
  const m = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) throw new Error(`Unexpected argument "${a}"`);
    const k = a.slice(2);
    if (k === 'force' || k === 'calibrate' || k === 'self-test') {
      flags.add(k);
      continue;
    }
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`--${k} needs a value`);
    m.set(k, v);
    i++;
  }
  const known = new Set(['set', 'pairs', 'decks', 'from-summary', 'rollouts', 'policy-nodes', 'policy-eg', 'exact-max-cards', 'exact-memo-log2', 'exact-max-states', 'max-cases', 'out', 'md', 'replays']);
  for (const k of m.keys()) if (!known.has(k)) throw new Error(`Unknown option --${k}`);
  const set = m.get('set') ?? 'smoke';
  if (!/^[a-z0-9-]+$/.test(set)) throw new Error(`Bad --set "${set}"`);
  const num = (k: string, d: number) => {
    const v = m.get(k);
    if (v === undefined) return d;
    const n = v === 'inf' || v === 'Infinity' ? Infinity : Number(v);
    if (!(n >= 0)) throw new Error(`Bad --${k} "${v}"`);
    return n;
  };
  const pairs = m.has('pairs')
    ? m
        .get('pairs')!
        .split(',')
        .filter((p) => p.trim() !== '')
        .map((p) => {
          // engine names contain no ':' (optimal@m=..., optimal6) – split on the LAST ':' so tier labels work too
          const at = p.lastIndexOf(':');
          if (at <= 0) throw new Error(`Bad pair "${p}" (want new:old)`);
          return { newE: engineName(p.slice(0, at)), oldE: engineName(p.slice(at + 1)) };
        })
    : null;
  const decks = m.has('decks')
    ? m
        .get('decks')!
        .split(',')
        .map((d) => d.trim())
        .filter((d) => d !== '')
        .map((d) => (/^\d+$/.test(d) ? `bust-${set}-${d.padStart(4, '0')}` : d))
    : null;
  const rollouts = num('rollouts', 300);
  if (!Number.isInteger(rollouts) || rollouts < 2) throw new Error('--rollouts must be an integer ≥ 2');
  return {
    set,
    pairs,
    decks,
    fromSummary: m.get('from-summary') ?? null,
    rollouts,
    policyNodes: num('policy-nodes', 300),
    policyEg: num('policy-eg', 6),
    exactMaxCards: num('exact-max-cards', 12),
    exactMemoLog2: num('exact-memo-log2', 22),
    exactMaxStates: num('exact-max-states', Infinity),
    maxCases: num('max-cases', Infinity),
    force: flags.has('force'),
    out: m.get('out') ?? join('product-audit', 'regressions', `${set}.json`),
    md: m.get('md') ?? join('product-audit', 'regressions', `REGRESSIONS-${set}.md`),
    replays: m.get('replays') ?? join('product-audit', 'replays', set, 'bust'),
    calibrate: flags.has('calibrate'),
    selfTest: flags.has('self-test'),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Replays and decks
// ---------------------------------------------------------------------------------------------------------------------

interface ReplayRec {
  engine: string;
  set: string;
  index: number;
  score: number;
  cards: number[];
  moves: number[];
}

const sanitize = (engine: string) => engine.replace(/[^A-Za-z0-9=+.-]/g, '_');
const replayCache = new Map<string, Map<number, ReplayRec>>();

function loadReplays(dir: string, engine: string): Map<number, ReplayRec> {
  const hit = replayCache.get(engine);
  if (hit) return hit;
  const file = join(dir, `${sanitize(engine)}.jsonl`);
  if (!existsSync(file)) throw new Error(`No replay file for engine "${engine}": ${file}`);
  const out = new Map<number, ReplayRec>();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    const j = JSON.parse(line) as { engine: string; set: string; index: number; score: number; cards: string; moves: string };
    const toNums = (s: string) => (s === '' ? [] : s.split(',').map((x) => Number(x)));
    out.set(j.index, { engine: j.engine, set: j.set, index: j.index, score: j.score, cards: toNums(j.cards), moves: toNums(j.moves) });
  }
  replayCache.set(engine, out);
  return out;
}

/** Deck file (product-audit/decks/bust-<set>-*.json) by deck id, when present – used only to cross-check the replays' cards. */
function loadDeckFile(set: string): Map<string, number[]> | null {
  const dir = join(ROOT, 'product-audit', 'decks');
  if (!existsSync(dir)) return null;
  const f = readdirSync(dir).find((n) => n.startsWith(`bust-${set}-`) && n.endsWith('.json'));
  if (!f) return null;
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { decks: { id: string; ranks: number[] }[] };
  return new Map(j.decks.map((d) => [d.id, d.ranks]));
}

const deckIndex = (id: string) => {
  const mm = /(\d+)$/.exec(id);
  if (!mm) throw new Error(`Cannot read a deck index from "${id}"`);
  return Number(mm[1]);
};

// ---------------------------------------------------------------------------------------------------------------------
// Game replay with per-column card lists
// ---------------------------------------------------------------------------------------------------------------------

interface Track {
  s: CompactState;
  lanes: number[][];
}

function newTrack(): Track {
  const s = createCompactState(NCOL);
  resetCompactForNewGame(s, RULES);
  return { s, lanes: Array.from({ length: NCOL }, () => []) };
}

function cloneTrack(t: Track): Track {
  const s = createCompactState(NCOL);
  copyCompact(t.s, s);
  return { s, lanes: t.lanes.map((l) => [...l]) };
}

/** Legality of move `m` for card `r` (already removed from the deck) – null when legal, else the reason. */
function illegal(s: CompactState, r: number, m: number): string | null {
  const h = moveHold(m);
  const t = moveTarget(m);
  if (!(t >= 0 && t < NCOL)) return `target column ${t} out of range`;
  if (h < -1 || h >= NCOL) return `hold column ${h} out of range`;
  if (h >= 0) {
    if (s.holds <= 0) return 'Hold with no Hold left';
    if (s.cols[h] === 0) return `Hold of the empty column ${h}`;
  }
  if (r < 0 || r >= CR.nr) return `rank ${r} out of range`;
  return null;
}

/** Deal card `r` and apply move `m` (card lists follow the column codes). Returns the STEP outcome copy. */
function step(tr: Track, r: number, m: number): { points: number; base: number; streakBonus: number; perfect: number; bust: boolean; scored: boolean; flags: number; gameOver: boolean } {
  const s = tr.s;
  const h = moveHold(m);
  const t = moveTarget(m);
  compactApply(s, r, h, t, CR);
  const o = { points: STEP.points, base: STEP.basePoints, streakBonus: STEP.streakBonus, perfect: STEP.perfectBonus, bust: STEP.bust, scored: STEP.scored, flags: STEP.flags, gameOver: STEP.gameOver };
  if (h >= 0) tr.lanes[h] = [];
  if (s.cols[t] === 0) tr.lanes[t] = [];
  else tr.lanes[t]!.push(r);
  return o;
}

function deal(s: CompactState, r: number): boolean {
  if (!(s.deck[r]! > 0)) return false;
  s.deck[r]!--;
  s.n--;
  return true;
}

/** Full replay of a recorded game: legality, end-of-game consistency and the recorded score. */
function verifyReplay(rec: ReplayRec): { ok: boolean; score: number; problems: string[] } {
  const problems: string[] = [];
  const tr = newTrack();
  if (rec.cards.length !== rec.moves.length) problems.push(`${rec.cards.length} cards but ${rec.moves.length} moves`);
  let over = false;
  const n = Math.min(rec.cards.length, rec.moves.length);
  for (let i = 0; i < n; i++) {
    if (over) {
      problems.push(`cards recorded after the game ended (card ${i + 1})`);
      break;
    }
    const r = rec.cards[i]!;
    if (!deal(tr.s, r)) {
      problems.push(`card ${i + 1} (rank ${r}) is not in the remaining deck`);
      break;
    }
    const bad = illegal(tr.s, r, rec.moves[i]!);
    if (bad) {
      problems.push(`card ${i + 1}: illegal move ${rec.moves[i]} (${bad})`);
      break;
    }
    over = step(tr, r, rec.moves[i]!).gameOver;
  }
  if (!over && problems.length === 0) problems.push(`game not over after ${n} cards (busts ${tr.s.busts}, ${tr.s.n} cards left)`);
  if (tr.s.score !== rec.score) problems.push(`replayed score ${tr.s.score} ≠ recorded ${rec.score}`);
  return { ok: problems.length === 0, score: tr.s.score, problems };
}

/** Canonical key of a position (columns as a multiset – lane symmetry; every other field verbatim). */
function canon(s: CompactState): string {
  const cols = Array.from(s.cols).sort((a, b) => a - b);
  return `${cols.join('.')}|${Array.from(s.deck.subarray(0, CR.nr)).join('.')}|${s.n}|${s.holds}|${s.holdsUsed}|${s.busts}|${s.streak}|${s.score}`;
}

/** Column permutation p with a.cols[c] === b.cols[p[c]] (null when none exists). */
function columnMap(a: CompactState, b: CompactState): number[] | null {
  const used = new Array<boolean>(NCOL).fill(false);
  const p: number[] = [];
  for (let c = 0; c < NCOL; c++) {
    // prefer the identity, so an unpermuted board maps to itself
    let k = !used[c] && b.cols[c] === a.cols[c] ? c : -1;
    if (k < 0) for (let d = 0; d < NCOL; d++) if (!used[d] && b.cols[d] === a.cols[c]) { k = d; break; }
    if (k < 0) return null;
    used[k] = true;
    p.push(k);
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------------------

const RANK_LABEL = (r: number) => rankAt(r as Parameters<typeof rankAt>[0]);
const handName = (f: number) => (f & F_T521 ? 'five-card 21' : f & F_T5 ? 'five-card hand' : f & F_T777 ? '7-7-7' : f & F_T21 ? '21' : 'clear');

function totalWords(code: number): string {
  const hard = T.hard[code]!;
  const best = T.total[code]!;
  return best !== hard ? `${hard}/${best} soft` : `${hard}`;
}

function laneWords(code: number, cards: number[]): string {
  if (code === 0) return 'empty';
  return `${cards.map(RANK_LABEL).join(' ')} = ${totalWords(code)}`;
}

function deckWords(s: CompactState): string {
  const parts: string[] = [];
  for (let r = 0; r < CR.nr; r++) if (s.deck[r]! > 0) parts.push(`${RANK_LABEL(r)}×${s.deck[r]}`);
  return parts.join(' ');
}

/** "Hold col 2 (discards 9 5) then play col 2: total 10" – columns numbered 1…4 (raw target + 1). */
function moveWords(tr: Track, r: number, m: number): { words: string; bust: boolean; scores: boolean; isHold: boolean; points: number; gameOver: boolean } {
  const h = moveHold(m);
  const t = moveTarget(m);
  const w = cloneTrack(tr);
  const o = step(w, r, m);
  let pre = '';
  if (h >= 0) pre = `Hold col ${h + 1} (discards ${tr.lanes[h]!.map(RANK_LABEL).join(' ')}) then `;
  const wasEmpty = (h === t ? 0 : tr.s.cols[t]!) === 0;
  let what: string;
  if (o.bust) {
    const code = h === t ? 0 : tr.s.cols[t]!;
    what = `play col ${t + 1}: BUSTS (${T.hard[code]! + (r + 1)} > 21), bust ${w.s.busts} of ${CR.maxLives}`;
  } else if (o.scored) {
    const bonus = o.streakBonus > 0 ? ` + ${o.streakBonus} streak bonus` : '';
    what = `play col ${t + 1}: makes ${handName(o.flags)} (+${o.base}${bonus}, streak → ${w.s.streak})`;
  } else {
    what = `play col ${t + 1}${wasEmpty ? ' (empty)' : ''}: total ${totalWords(w.s.cols[t]!)} (${w.lanes[t]!.length} card${w.lanes[t]!.length === 1 ? '' : 's'})`;
  }
  if (o.perfect > 0) what += `, last card: +${o.perfect} no-bust award`;
  if (o.gameOver && !(o.perfect > 0) && w.s.n > 0) what += ' – GAME OVER (third bust)';
  return { words: pre + what, bust: o.bust, scores: o.scored, isHold: h >= 0, points: o.points, gameOver: o.gameOver };
}

// ---------------------------------------------------------------------------------------------------------------------
// Statistics, RNG
// ---------------------------------------------------------------------------------------------------------------------

/** Inverse standard normal CDF (Acklam). */
function invNorm(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - pl) return -invNorm(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/** Student-t quantile (Cornish–Fisher expansion around the normal; accurate to ~1e-3 for df ≥ 5). */
function tQuantile(p: number, df: number): number {
  const z = invNorm(p);
  const z3 = z ** 3;
  const z5 = z ** 5;
  const z7 = z ** 7;
  const z9 = z ** 9;
  return (
    z +
    (z3 + z) / (4 * df) +
    (5 * z5 + 16 * z3 + 3 * z) / (96 * df ** 2) +
    (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df ** 3) +
    (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / (92160 * df ** 4)
  );
}

/** SHA-256 counter-mode stream: block k = sha256("<seed>|<k>"), read as eight big-endian uint32 words. */
class ShaStream {
  private buf: Buffer = Buffer.alloc(0);
  private pos = 32;
  private k = 0;
  constructor(private readonly seed: string) {}
  u32(): number {
    if (this.pos >= 32) {
      this.buf = createHash('sha256').update(`${this.seed}|${this.k++}`).digest();
      this.pos = 0;
    }
    const v = this.buf.readUInt32BE(this.pos);
    this.pos += 4;
    return v;
  }
  /** Uniform integer in [0, n) by rejection sampling (no modulo bias). */
  below(n: number): number {
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      const x = this.u32();
      if (x < limit) return x % n;
    }
  }
}

/** Uniformly random order of the remaining cards (Fisher–Yates over the sorted multiset). */
function sampleOrder(s: CompactState, seed: string): number[] {
  const pool: number[] = [];
  for (let r = 0; r < CR.nr; r++) for (let c = 0; c < s.deck[r]!; c++) pool.push(r);
  const rng = new ShaStream(seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool;
}

const cpuMs = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};

// ---------------------------------------------------------------------------------------------------------------------
// Evaluators
// ---------------------------------------------------------------------------------------------------------------------

/** Continuation policy for the rollouts: Latest's search at a reduced, deterministic budget (see methodText). */
function policyName(a: Args): string {
  return `optimal@nodes=${a.policyNodes}+eg=${a.policyEg}+egx=inf+egp=0`;
}

let policy: ((s: CompactState, r: number) => number) | null = null;
function getPolicy(a: Args): (s: CompactState, r: number) => number {
  if (!policy) policy = chooserFor(engineSpec(policyName(a))).choose;
  return policy;
}

/** Engines replayed from another revision (no spec at HEAD) are described by their HEAD-equivalent config. */
const ENGINE_ALIAS: Record<string, string> = { 'lastgen-6c036de': 'optimal6' };

let exactSolver: EndgameSolver | null = null;
function getExactSolver(a: Args): EndgameSolver {
  // PLAIN objective: bustPenalty 0, safeOnly false, targetBonus 0 (the constructor defaults) – see methodText
  if (!exactSolver) exactSolver = new EndgameSolver(CR, { memoSizeLog2: a.exactMemoLog2 });
  return exactSolver;
}

/** Exact solvers under an ENGINE'S OWN endgame objective (diagnostic only), one per objective. */
const ownSolvers = new Map<string, EndgameSolver>();
function ownObjective(engine: string): { key: string; opts: { bustPenalty: number; safeOnly: boolean; target?: number; targetBonus?: number } } | null {
  const sc = engineSpec(ENGINE_ALIAS[engine] ?? engine).search;
  if (!sc?.endgame) return null;
  const safeOnly = sc.endgameSafeOnly ?? sc.innerSafeMoves === true;
  const tgt = sc.endgameTarget && sc.endgameTarget.bonus > 0 ? sc.endgameTarget : undefined;
  const opts = { bustPenalty: sc.bustPenalty ?? 0, safeOnly, ...(tgt ? { target: tgt.score, targetBonus: tgt.bonus } : {}) };
  return { key: JSON.stringify(opts), opts };
}

/**
 * DIAGNOSTIC (decisions inside an engine's exact window): the two moves valued under each engine's OWN endgame objective
 * (its solver options: bust penalty, safe-only move lists, 9,000-target bonus). If an engine's own objective prefers the
 * move it played, the divergence is explained by the objective (a deliberate trade against plain expectation); if not,
 * that engine's in-game solve most likely did not finish within its budget and the search decided.
 */
function evalOwnObjectives(a: Args, s: CompactState, r: number, mNew: number, mOld: number, engines: { role: 'new' | 'old'; engine: string }[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const { role, engine } of engines) {
    const obj = ownObjective(engine);
    if (!obj) continue;
    // an engine whose endgame objective IS the plain one (Last Gen) reuses the plain solver and its warm memo
    const plain = obj.opts.bustPenalty === 0 && !obj.opts.safeOnly && !obj.opts.targetBonus;
    let solver = plain ? getExactSolver(a) : ownSolvers.get(obj.key);
    if (!solver) {
      solver = new EndgameSolver(CR, { memoSizeLog2: 20, ...obj.opts });
      ownSolvers.set(obj.key, solver);
    }
    const res = solver.solve(s, r, [mNew, mOld], Infinity, a.exactMaxStates);
    if (!res.telemetry.complete) {
      out.push({ role, engine, solverOptions: obj.opts, complete: false });
      continue;
    }
    const vNew = s.score + res.values[0]!;
    const vOld = s.score + res.values[1]!;
    const own = role === 'new' ? vNew - vOld : vOld - vNew;
    out.push({
      role,
      engine,
      solverOptions: obj.opts,
      complete: true,
      valueNewMove: vNew,
      valueOldMove: vOld,
      ownMoveMargin: own,
      reading:
        own > 0.5
          ? `${engine}'s own objective prefers the move it played by ${own.toFixed(1)} (objective units) – explained by its objective`
          : own < -0.5
            ? `${engine}'s own objective prefers the OTHER move by ${(-own).toFixed(1)} – its in-game solve most likely did not finish (budget) and the search decided`
            : `${engine}'s own objective rates both moves equal (tie)`,
    });
  }
  return out;
}

interface ExactEval {
  method: 'exact';
  api: string;
  expectedFinalNew: number;
  expectedFinalOld: number;
  diff: number;
  statesExpanded: number;
  solveMs: number;
}
interface RolloutEval {
  method: 'rollouts';
  policy: string;
  rollouts: number;
  seedPattern: string;
  meanFinalNew: number;
  meanFinalOld: number;
  diff: number;
  sdDiff: number;
  seDiff: number;
  ci95: [number, number];
  tQuantile: number;
  differingRollouts: number;
  meanBustsNew: number;
  meanBustsOld: number;
  noBustRateNew: number;
  noBustRateOld: number;
  exactFallbackNote?: string;
}

function evalExact(a: Args, s: CompactState, r: number, mNew: number, mOld: number): ExactEval | null {
  const solver = getExactSolver(a);
  const res = solver.solve(s, r, [mNew, mOld], Infinity, a.exactMaxStates);
  if (!res.telemetry.complete) return null;
  const vNew = s.score + res.values[0]!;
  const vOld = s.score + res.values[1]!;
  return {
    method: 'exact',
    api: `new EndgameSolver(getCompactRules(GAME_RULES), { memoSizeLog2: ${a.exactMemoLog2} }).solve(position, card, [newMove, oldMove]) + banked score`,
    expectedFinalNew: vNew,
    expectedFinalOld: vOld,
    diff: vNew - vOld,
    statesExpanded: res.telemetry.expanded,
    solveMs: res.telemetry.timeMs,
  };
}

function evalRollouts(a: Args, s: CompactState, r: number, mNew: number, mOld: number, deckId: string, j: number): RolloutEval {
  const choose = getPolicy(a);
  const N = a.rollouts;
  const w = createCompactState(NCOL);
  const finals = [new Float64Array(N), new Float64Array(N)];
  const busts = [0, 0];
  const noBust = [0, 0];
  for (let i = 0; i < N; i++) {
    const order = sampleOrder(s, `regress|${deckId}|${j}|${i}`);
    [mNew, mOld].forEach((m, arm) => {
      copyCompact(s, w);
      compactApply(w, r, moveHold(m), moveTarget(m), CR);
      let over = STEP.gameOver;
      for (let k = 0; k < order.length && !over; k++) {
        const c = order[k]!;
        w.deck[c]!--;
        w.n--;
        const mv = choose(w, c);
        compactApply(w, c, moveHold(mv), moveTarget(mv), CR);
        over = STEP.gameOver;
      }
      finals[arm]![i] = w.score;
      busts[arm]! += w.busts;
      if (w.busts === 0) noBust[arm]!++;
    });
  }
  let sum0 = 0;
  let sum1 = 0;
  let sd = 0;
  let differ = 0;
  for (let i = 0; i < N; i++) {
    sum0 += finals[0]![i]!;
    sum1 += finals[1]![i]!;
    if (finals[0]![i] !== finals[1]![i]) differ++;
  }
  const mean = (sum0 - sum1) / N;
  for (let i = 0; i < N; i++) sd += (finals[0]![i]! - finals[1]![i]! - mean) ** 2;
  sd = Math.sqrt(sd / (N - 1));
  const se = sd / Math.sqrt(N);
  const tq = tQuantile(0.975, N - 1);
  return {
    method: 'rollouts',
    policy: policyName(a),
    rollouts: N,
    seedPattern: 'sha256 counter mode, seed "regress|<deck>|<card index j>|<rollout i>", block k = sha256(seed + "|" + k)',
    meanFinalNew: sum0 / N,
    meanFinalOld: sum1 / N,
    diff: mean,
    sdDiff: sd,
    seDiff: se,
    ci95: [mean - tq * se, mean + tq * se],
    tQuantile: tq,
    differingRollouts: differ,
    meanBustsNew: busts[0]! / N,
    meanBustsOld: busts[1]! / N,
    noBustRateNew: noBust[0]! / N,
    noBustRateOld: noBust[1]! / N,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// One case
// ---------------------------------------------------------------------------------------------------------------------

interface CaseInput {
  deck: string;
  newE: string;
  oldE: string;
  summary?: { diff: number; new: number; old: number; list: string };
}

interface EngineEndgame {
  windowCards: number;
  objective: string;
}

function engineEndgame(engine: string): EngineEndgame {
  const sc = engineSpec(ENGINE_ALIAS[engine] ?? engine).search;
  const eg = sc?.endgame;
  if (!sc || !eg) return { windowCards: 0, objective: 'no exact endgame' };
  const safe = sc.endgameSafeOnly ?? sc.innerSafeMoves === true;
  const tgt = sc.endgameTarget && sc.endgameTarget.bonus > 0 ? ` + ${sc.endgameTarget.bonus} × P(final ≥ ${sc.endgameTarget.score})` : '';
  return {
    windowCards: eg.maxCards,
    objective: `E[final score]${tgt}${sc.bustPenalty ? ` − ${sc.bustPenalty} × E[busts]` : ''}, ${safe ? 'safe-only moves' : 'full move list'}; budget ${eg.maxExpanded === Infinity ? '∞' : eg.maxExpanded.toLocaleString('en-US')} states/decision${eg.ponderExpanded ? ` + ${eg.ponderExpanded.toLocaleString('en-US')} pondered` : ''}`,
  };
}

function settingsKey(a: Args): string {
  return `N=${a.rollouts}|policy=${policyName(a)}|exact≤${a.exactMaxCards}|maxStates=${a.exactMaxStates}`;
}

function runCase(a: Args, c: CaseInput, decks: Map<string, number[]> | null, oldOverride?: ReplayRec): Record<string, unknown> {
  const c0 = cpuMs();
  const w0 = performance.now();
  const idx = deckIndex(c.deck);
  const recN = loadReplays(a.replays, c.newE).get(idx);
  const recO = oldOverride ?? loadReplays(a.replays, c.oldE).get(idx);
  const base: Record<string, unknown> = {
    key: `${c.deck}|${c.newE}|${c.oldE}`,
    settings: settingsKey(a),
    deck: c.deck,
    deckIndex: idx,
    pair: { new: { engine: c.newE, tier: ENGINE_TO_TIER[c.newE] ?? null }, old: { engine: c.oldE, tier: ENGINE_TO_TIER[c.oldE] ?? null } },
  };
  const problems: string[] = [];
  if (!recN || !recO) {
    problems.push(`replay missing: ${!recN ? c.newE : ''} ${!recO ? c.oldE : ''}`.trim());
    return { ...base, integrity: { ok: false, problems }, verdict: 'not evaluated (replay missing)' };
  }
  const vN = verifyReplay(recN);
  const vO = verifyReplay(recO);
  for (const p of vN.problems) problems.push(`${c.newE}: ${p}`);
  for (const p of vO.problems) problems.push(`${c.oldE}: ${p}`);
  const L = Math.min(recN.cards.length, recO.cards.length);
  for (let i = 0; i < L; i++)
    if (recN.cards[i] !== recO.cards[i]) {
      problems.push(`the two replays deal different cards at card ${i + 1} (${recN.cards[i]} vs ${recO.cards[i]})`);
      break;
    }
  const deckRanks = decks?.get(c.deck);
  if (deckRanks) {
    for (const rec of [recN, recO])
      for (let i = 0; i < rec.cards.length; i++)
        if (rec.cards[i] !== deckRanks[i]) {
          problems.push(`${rec.engine}: card ${i + 1} is ${rec.cards[i]}, the deck file says ${deckRanks[i]}`);
          break;
        }
  }
  if (c.summary && (c.summary.new !== recN.score || c.summary.old !== recO.score))
    problems.push(`summary scores (${c.summary.new} vs ${c.summary.old}) ≠ replay scores (${recN.score} vs ${recO.score})`);
  const recorded = { newScore: recN.score, oldScore: recO.score, realisedGap: recN.score - recO.score, summary: c.summary ?? null };

  // ---- 1. first divergence
  const tn = newTrack();
  const to = newTrack();
  let literal = -1;
  const cosmetic: number[] = [];
  let j = -1;
  for (let i = 0; i < Math.min(recN.moves.length, recO.moves.length); i++) {
    const r = recN.cards[i]!;
    if (canon(tn.s) !== canon(to.s)) {
      problems.push(`positions differ before card ${i + 1} although no substantive divergence was found (internal error)`);
      break;
    }
    if (recN.moves[i] !== recO.moves[i] && literal < 0) literal = i;
    const bn = cloneTrack(tn);
    const bo = cloneTrack(to);
    deal(tn.s, r);
    deal(to.s, r);
    const on = step(tn, r, recN.moves[i]!);
    const oo = step(to, r, recO.moves[i]!);
    if (canon(tn.s) !== canon(to.s)) {
      j = i;
      tn.s = bn.s;
      tn.lanes = bn.lanes;
      to.s = bo.s;
      to.lanes = bo.lanes;
      break;
    }
    if (recN.moves[i] !== recO.moves[i]) cosmetic.push(i);
    if (on.gameOver || oo.gameOver) break;
  }
  if (j < 0) {
    if (recN.score !== recO.score) problems.push('no substantive divergence, yet the recorded scores differ');
    const cost = { cpuMs: cpuMs() - c0, wallMs: performance.now() - w0 };
    return { ...base, recorded, integrity: { ok: problems.length === 0, problems, newReplay: vN, oldReplay: vO }, divergence: null, verdict: 'no substantive divergence (games equivalent)', cost };
  }
  // the common position before card j: the NEW engine's board; the old engine's move is renumbered onto it
  const r = recN.cards[j]!;
  const S = tn.s;
  const map = columnMap(to.s, tn.s);
  if (!map) problems.push('the two positions before the divergence are not column permutations of each other (internal error)');
  const prefixIdentical = Array.from(tn.s.cols).every((v, k) => v === to.s.cols[k]) && canon(tn.s) === canon(to.s);
  const mNew = recN.moves[j]!;
  const mOldRaw = recO.moves[j]!;
  const mOld = map ? encodeMove(moveHold(mOldRaw) >= 0 ? map[moveHold(mOldRaw)]! : -1, map[moveTarget(mOldRaw)]!) : mOldRaw;
  deal(S, r); // the card being decided is removed from the deck (the solver's / chooser's convention)
  const bad = illegal(S, r, mNew) ?? illegal(S, r, mOld);
  if (bad) problems.push(`illegal move at the divergence: ${bad}`);

  // ---- 2. position
  const wN = moveWords(tn, r, mNew);
  const wO = moveWords(tn, r, mOld);
  const position = {
    columns: Array.from({ length: NCOL }, (_, k) => ({ col: k + 1, cards: tn.lanes[k]!.map(RANK_LABEL), total: T.total[S.cols[k]!]!, hard: T.hard[S.cols[k]!]!, words: laneWords(S.cols[k]!, tn.lanes[k]!) })),
    holdsLeft: S.holds,
    busts: S.busts,
    livesLeft: CR.maxLives - S.busts,
    streak: S.streak,
    score: S.score,
    card: RANK_LABEL(r),
    cardNumber: j + 1,
    cardsToComeAfter: S.n,
    cardsLeftIncludingThis: S.n + 1,
    remainingDeck: deckWords(S),
  };

  // ---- 4. classification
  const egN = engineEndgame(c.newE);
  const egO = engineEndgame(c.oldE);
  const inWin = (eg: EngineEndgame) => S.n + 1 <= eg.windowCards;
  const windowWords =
    inWin(egN) && inWin(egO)
      ? 'endgame window – both engines decide with the exact solver (when the solve finishes within its budget)'
      : inWin(egN) || inWin(egO)
        ? 'endgame window for one engine only'
        : 'search (value-model search; outside the exact window)';
  const holdKind = wN.isHold && wO.isHold ? 'Hold vs Hold' : wN.isHold ? 'Hold (new) vs plain (old)' : wO.isHold ? 'plain (new) vs Hold (old)' : 'plain vs plain';
  const bustKind = wN.bust && wO.bust ? 'both moves bust' : wN.bust ? 'new move busts' : wO.bust ? 'old move busts' : 'neither move busts';
  const classification = {
    window: inWin(egN) || inWin(egO) ? 'endgame' : 'search',
    windowWords,
    holdKind,
    bustKind,
    newEndgame: egN,
    oldEndgame: egO,
    objectiveNote:
      inWin(egN) || inWin(egO)
        ? egN.objective !== egO.objective
          ? 'Inside the window the two engines optimise DIFFERENT endgame objectives (see newEndgame/oldEndgame); a plain-expectation loss can be the price of the other objective.'
          : 'Both engines run the same exact-endgame objective here; a divergence means at least one solve did not finish within its budget (search fallback).'
        : null,
  };

  // ---- 3. evaluation
  let evaluation: ExactEval | RolloutEval;
  let fallback: string | undefined;
  if (S.n <= a.exactMaxCards) {
    const ex = evalExact(a, S, r, mNew, mOld);
    if (ex) evaluation = ex;
    else {
      fallback = `exact solve stopped at --exact-max-states ${a.exactMaxStates}; rollouts used instead`;
      evaluation = { ...evalRollouts(a, S, r, mNew, mOld, c.deck, j), exactFallbackNote: fallback };
    }
  } else evaluation = evalRollouts(a, S, r, mNew, mOld, c.deck, j);

  const ownObjectives =
    S.n <= a.exactMaxCards && (inWin(egN) || inWin(egO))
      ? evalOwnObjectives(a, S, r, mNew, mOld, [
          ...(inWin(egN) ? [{ role: 'new' as const, engine: c.newE }] : []),
          ...(inWin(egO) ? [{ role: 'old' as const, engine: c.oldE }] : []),
        ])
      : null;

  let verdict: string;
  if (evaluation.method === 'exact') {
    const d = evaluation.diff;
    verdict = Math.abs(d) < 0.5 ? 'not confirmed: the two moves are equal in expectation (exact)' : d < 0 ? `confirmed: new move worse in expectation (exact, ${d.toFixed(1)} points)` : `confirmed: new move better in expectation (exact, +${d.toFixed(1)} points)`;
  } else {
    const [lo, hi] = evaluation.ci95;
    verdict = hi < 0 ? 'confirmed: new move worse in expectation (95 % interval below 0)' : lo > 0 ? 'confirmed: new move better in expectation (95 % interval above 0)' : 'not confirmed (within noise)';
  }
  const expectedGap = evaluation.diff;
  const note =
    `Realised gap on this deck ${recorded.realisedGap >= 0 ? '+' : ''}${recorded.realisedGap}; expected gap of the first divergent decision ${expectedGap >= 0 ? '+' : ''}${expectedGap.toFixed(1)}` +
    `${evaluation.method === 'rollouts' ? ` (± ${(evaluation.tQuantile * evaluation.seDiff).toFixed(1)})` : ''}. ` +
    'The rest of the realised gap is mostly the luck of the card sequence after the divergence (plus later decisions, which differ once the boards differ); one deck is not evidence.';

  const cost = { cpuMs: cpuMs() - c0, wallMs: performance.now() - w0 };
  return {
    ...base,
    recorded,
    integrity: { ok: problems.length === 0, problems, newReplay: { ok: vN.ok, score: vN.score }, oldReplay: { ok: vO.ok, score: vO.score } },
    divergence: {
      index: j,
      cardNumber: j + 1,
      literalFirstIndex: literal,
      cosmeticBefore: cosmetic.map((i) => i + 1),
      prefixIdentical,
      prefixEquivalent: map !== null,
      oldColumnsOnNewBoard: map ? map.map((x) => x + 1) : null,
    },
    position,
    moves: {
      new: { code: mNew, hold: moveHold(mNew), target: moveTarget(mNew), ...wN },
      old: { code: mOld, recordedCode: mOldRaw, hold: moveHold(mOld), target: moveTarget(mOld), ...wO },
    },
    classification,
    evaluation,
    ownObjectives,
    verdict,
    note,
    cost,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------------------------------

function methodText(a: Args): Record<string, string> {
  return {
    exact:
      `≤ ${a.exactMaxCards} cards after the decision: new EndgameSolver(getCompactRules(GAME_RULES), { memoSizeLog2: ${a.exactMemoLog2} }) from ` +
      'src/engine/endgameSolver.ts, method solve(position, card, [newMove, oldMove]) (rootMove evaluates ANY legal Hold/target pair). ' +
      'Options left at their defaults: bustPenalty 0, safeOnly false, targetBonus 0 → value = exact E[future points] (this card + every later ' +
      'reward + the no-bust award) over all uniformly random orders of the remaining cards, with the full move list and expectation-maximising ' +
      'play afterwards; + banked score = exact expected final score. It is the same objective as endgameSolverFor(cr, 20, 0, false, {}) ' +
      '(shared key "0:open:-"), but a private instance with a larger memo. NOT createSearchV2(...).solveEndgame: for Latest/Experimental that ' +
      "searcher's solver carries production's objective (+1,500 × P(final ≥ 9,000), safe-only moves).",
    rollouts:
      `otherwise: ${a.rollouts} paired rollouts. Card orders: uniform permutations of the remaining cards (Fisher–Yates, rejection-sampled ` +
      'integers from a SHA-256 counter-mode stream seeded "regress|<deck>|<card index j>|<rollout i>"); the SAME orders for both moves. ' +
      `Continuation policy (fixed, both arms): engineSpec("${policyName(a)}") = the Latest engine (streak-full-v2 value model, production ` +
      `search and safety rules) with a ${a.policyNodes}-node budget and its exact endgame for the last ${a.policyEg} cards with an unbounded ` +
      'state budget and no pondering, so every decision is a pure function of the position (no clock, no memo-dependent cut-offs). ' +
      'Reported: mean final score per move, paired mean difference, SD, SE and a 95 % Student-t interval.',
    verdict:
      'confirmed (worse/better) only when the exact difference is ≥ 0.5 points or the 95 % interval excludes 0; otherwise not confirmed. ' +
      'Both moves are evaluated under the SAME continuation (optimal play for exact, the fixed policy for rollouts), not under each engine’s own later play.',
    divergence:
      'first SUBSTANTIVE divergence: the first card whose two moves lead to positions that are not column permutations of each other; ' +
      'earlier move differences that only swap equivalent columns are listed as cosmetic. The old engine’s move is renumbered onto the new ' +
      'engine’s board when the boards are permuted. Columns are numbered 1–4 (raw move target + 1).',
  };
}

const fmt = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
const sgn = (x: number, d = 1) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`;
const esc = (s: string) => s.replace(/\|/g, '\\|');

function markdown(a: Args, cases: Record<string, any>[], meta: Record<string, unknown>): string {
  const L: string[] = [];
  L.push(`# Regression investigation – set \`${a.set}\`, mode bust (Triumph 21)`);
  L.push('');
  L.push(`Generated by \`product-audit/regressions/investigate.ts\` (${new Date().toISOString()}). ${cases.length} case(s). Data: \`${relative(ROOT, resolve(ROOT, a.out))}\`.`);
  L.push('');
  L.push('## Method');
  const mt = methodText(a);
  for (const k of ['divergence', 'exact', 'rollouts', 'verdict']) L.push(`- **${k}**: ${mt[k]}`);
  L.push('');
  const problems = cases.filter((c) => c.integrity && !c.integrity.ok);
  L.push('## Integrity');
  if (problems.length === 0) L.push('All replays re-played legally, ended correctly and reproduced their recorded scores; both prefixes reproduced the common position; cards match the deck file where present.');
  else for (const c of problems) L.push(`- **${c.key}**: ${c.integrity.problems.map(esc).join('; ')}`);
  L.push('');
  L.push('## Cases');
  L.push('');
  L.push('| deck | new − old | realised gap | card # (cards left incl. it) | card | new move | old move | class | method | E[new] | E[old] | Δ new−old | 95 % CI / exact | verdict | CPU s |');
  L.push('|---|---|---:|---|---|---|---|---|---|---:|---:|---:|---|---|---:|');
  const order = [...cases].sort((x, y) => (x.key < y.key ? -1 : 1)).sort((x, y) => `${x.pair.new.engine}|${x.pair.old.engine}`.localeCompare(`${y.pair.new.engine}|${y.pair.old.engine}`) || (x.recorded?.realisedGap ?? 0) - (y.recorded?.realisedGap ?? 0));
  for (const c of order) {
    const pair = `${c.pair.new.tier ?? c.pair.new.engine} − ${c.pair.old.tier ?? c.pair.old.engine}`;
    if (!c.divergence || !c.evaluation) {
      L.push(`| ${c.deck} | ${pair} | ${c.recorded ? sgn(c.recorded.realisedGap, 0) : '–'} | – | – | – | – | – | – | – | – | – | – | ${esc(c.verdict)} | ${c.cost ? fmt(c.cost.cpuMs / 1000, 1) : '–'} |`);
      continue;
    }
    const e = c.evaluation;
    const cls = `${c.classification.window}; ${c.classification.holdKind}; ${c.classification.bustKind}`;
    const ci = e.method === 'exact' ? 'exact' : `[${sgn(e.ci95[0])}, ${sgn(e.ci95[1])}]`;
    const en = e.method === 'exact' ? e.expectedFinalNew : e.meanFinalNew;
    const eo = e.method === 'exact' ? e.expectedFinalOld : e.meanFinalOld;
    const meth = e.method === 'exact' ? 'exact solver' : `${e.rollouts} rollouts`;
    const cb: number[] = c.divergence.cosmeticBefore;
    const cosm = cb.length ? ` (cosmetic earlier: ${cb.length > 4 ? `${cb.slice(0, 3).join(', ')} … ${cb.length} cards` : cb.join(', ')})` : '';
    L.push(
      `| ${c.deck} | ${pair} | ${sgn(c.recorded.realisedGap, 0)} | ${c.divergence.cardNumber}${cosm} (${c.position.cardsLeftIncludingThis}) | ${c.position.card} | ${esc(c.moves.new.words)} | ${esc(c.moves.old.words)} | ${esc(cls)} | ${meth} | ${fmt(en, 1)} | ${fmt(eo, 1)} | ${sgn(e.diff)} | ${ci} | ${esc(c.verdict)} | ${fmt(c.cost.cpuMs / 1000, 1)} |`,
    );
  }
  L.push('');
  // summary per pair
  L.push('## Summary per pair');
  const byPair = new Map<string, Record<string, any>[]>();
  for (const c of cases) {
    const k = `${c.pair.new.tier ?? c.pair.new.engine} − ${c.pair.old.tier ?? c.pair.old.engine}`;
    byPair.set(k, [...(byPair.get(k) ?? []), c]);
  }
  for (const [k, cs] of byPair) {
    const ev = cs.filter((c) => c.evaluation);
    const worse = ev.filter((c) => String(c.verdict).startsWith('confirmed: new move worse')).length;
    const better = ev.filter((c) => String(c.verdict).startsWith('confirmed: new move better')).length;
    const exact = ev.filter((c) => c.evaluation.method === 'exact').length;
    const sumD = ev.reduce((s, c) => s + c.evaluation.diff, 0);
    const sumR = ev.reduce((s, c) => s + c.recorded.realisedGap, 0);
    L.push(
      `- **${k}**: ${cs.length} case(s), ${ev.length} evaluated (${exact} exact, ${ev.length - exact} rollouts): ${worse} confirmed worse, ${better} confirmed better, ${ev.length - worse - better} not confirmed. ` +
        `Sum of realised gaps ${sgn(sumR, 0)} vs sum of expected first-divergence gaps ${sgn(sumD)}.`,
    );
  }
  L.push('');
  L.push('Selection caveat: cases chosen as the largest realised losses/gains are selected on luck; read the expected-value column, not the realised gap.');
  const nRoll = cases.filter((c) => c.evaluation?.method === 'rollouts').length;
  if (nRoll > 0)
    L.push(
      `Multiple comparisons: with ${nRoll} rollout case(s) at the 95 % level, about ${(0.05 * nRoll).toFixed(1)} "confirmed" verdict(s) are expected by chance even if no move differed in expectation; a single confirmed rollout case is weak evidence on its own (exact verdicts have no sampling error).`,
    );
  L.push('');
  L.push('## Positions');
  for (const c of order) {
    if (!c.divergence) continue;
    const p = c.position;
    L.push('');
    L.push(`### ${c.deck} – ${c.pair.new.tier ?? c.pair.new.engine} (${c.pair.new.engine}) vs ${c.pair.old.tier ?? c.pair.old.engine} (${c.pair.old.engine})`);
    L.push(
      `Recorded ${c.recorded.newScore} vs ${c.recorded.oldScore} (gap ${sgn(c.recorded.realisedGap, 0)}). First substantive divergence at card ${p.cardNumber} of 52` +
        `${c.divergence.literalFirstIndex >= 0 && c.divergence.literalFirstIndex + 1 !== p.cardNumber ? ` (first literal move difference at card ${c.divergence.literalFirstIndex + 1}, column-symmetric)` : ''}` +
        `${c.divergence.prefixIdentical ? '' : `; boards are column permutations (old engine's columns 1–4 = new engine's ${c.divergence.oldColumnsOnNewBoard?.join(', ')})`}.`,
    );
    L.push('');
    L.push(`- Board: ${p.columns.map((x: any) => `col ${x.col}: ${x.words}`).join(' · ')}`);
    L.push(`- Holds left ${p.holdsLeft}, busts ${p.busts} (lives left ${p.livesLeft}), streak ${p.streak}, score ${p.score}; card **${p.card}**; ${p.cardsToComeAfter} cards to come after it: ${p.remainingDeck}`);
    L.push(`- New (${c.pair.new.engine}): ${c.moves.new.words}`);
    L.push(`- Old (${c.pair.old.engine}): ${c.moves.old.words}${c.moves.old.recordedCode !== c.moves.old.code ? ` (recorded code ${c.moves.old.recordedCode}, renumbered)` : ''}`);
    L.push(`- Class: ${c.classification.windowWords}; ${c.classification.holdKind}; ${c.classification.bustKind}.${c.classification.objectiveNote ? ' ' + c.classification.objectiveNote : ''}`);
    if (c.classification.window === 'endgame') L.push(`- Endgame objectives: new – ${c.classification.newEndgame.objective}; old – ${c.classification.oldEndgame.objective}.`);
    const e = c.evaluation;
    if (e.method === 'exact') L.push(`- Exact (plain objective): E[final] new ${e.expectedFinalNew.toFixed(2)}, old ${e.expectedFinalOld.toFixed(2)}, Δ ${sgn(e.diff, 2)} (${e.statesExpanded.toLocaleString('en-US')} states, ${(e.solveMs / 1000).toFixed(1)} s).`);
    else
      L.push(
        `- Rollouts (${e.rollouts}, ${e.policy}): mean final new ${e.meanFinalNew.toFixed(1)}, old ${e.meanFinalOld.toFixed(1)}, Δ ${sgn(e.diff)} (SD ${e.sdDiff.toFixed(0)}, SE ${e.seDiff.toFixed(1)}, 95 % [${sgn(e.ci95[0])}, ${sgn(e.ci95[1])}]); ` +
          `${e.differingRollouts}/${e.rollouts} rollouts differ; busts/game ${e.meanBustsNew.toFixed(2)} vs ${e.meanBustsOld.toFixed(2)}, no-bust ${(100 * e.noBustRateNew).toFixed(0)} % vs ${(100 * e.noBustRateOld).toFixed(0)} %.${e.exactFallbackNote ? ' ' + e.exactFallbackNote : ''}`,
      );
    if (c.ownObjectives?.length)
      L.push(`- Own-objective diagnostic (exact, each engine's endgame solver options): ${c.ownObjectives.map((o: any) => (o.complete ? `${o.reading} [new move ${o.valueNewMove.toFixed(1)}, old move ${o.valueOldMove.toFixed(1)}]` : `${o.engine}: solve unfinished`)).join('; ')}.`);
    L.push(`- **Verdict: ${c.verdict}.** ${c.note}`);
    L.push(`- Cost: ${(c.cost.cpuMs / 1000).toFixed(1)} s CPU, ${(c.cost.wallMs / 1000).toFixed(1)} s wall.`);
  }
  L.push('');
  L.push('## Run');
  L.push('```');
  L.push(JSON.stringify(meta, null, 1));
  L.push('```');
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------------------------

function casesFrom(a: Args): CaseInput[] {
  const out: CaseInput[] = [];
  const seen = new Set<string>();
  const add = (c: CaseInput) => {
    const k = `${c.deck}|${c.newE}|${c.oldE}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(c);
  };
  if (a.fromSummary) {
    const j = JSON.parse(readFileSync(a.fromSummary, 'utf8')) as { modes: { bust: { pairs: { new: string; old: string; largestLosses?: { deck: string; diff: number; new: number; old: number }[]; largestGains?: { deck: string; diff: number; new: number; old: number }[] }[] } } };
    for (const p of j.modes.bust.pairs) {
      const newE = engineName(p.new);
      const oldE = engineName(p.old);
      if (a.pairs && !a.pairs.some((q) => q.newE === newE && q.oldE === oldE)) continue;
      for (const [list, items] of [['largestLosses', p.largestLosses ?? []], ['largestGains', p.largestGains ?? []]] as const)
        for (const it of items) {
          if (a.decks && !a.decks.includes(it.deck)) continue;
          add({ deck: it.deck, newE, oldE, summary: { diff: it.diff, new: it.new, old: it.old, list } });
        }
    }
    if (a.pairs) for (const q of a.pairs) if (!j.modes.bust.pairs.some((p) => engineName(p.new) === q.newE && engineName(p.old) === q.oldE)) console.error(`!! pair ${q.newE}:${q.oldE} is not in the summary`);
  } else {
    if (!a.pairs || !a.decks) throw new Error('Give --from-summary, or both --pairs and --decks');
    for (const p of a.pairs) for (const d of a.decks) add({ deck: d, newE: p.newE, oldE: p.oldE });
  }
  return out;
}

function calibrate(a: Args): void {
  // time the continuation policy on positions of the first replay of the Latest engine at several depths
  const recs = loadReplays(a.replays, 'optimal');
  const rec = [...recs.values()][0]!;
  const choose = getPolicy(a);
  let warm = true;
  console.log(`policy ${policyName(a)} (first pass = untimed warm-up: JIT + the policy's ${a.policyEg}-card solver memo, as in a real run)`);
  for (const toCome of [25, 49, 37, 25, 13]) {
    const tr = newTrack();
    const j = 51 - toCome;
    for (let i = 0; i < j; i++) {
      deal(tr.s, rec.cards[i]!);
      step(tr, rec.cards[i]!, rec.moves[i]!);
    }
    const S = tr.s;
    deal(S, rec.cards[j]!);
    const m = rec.moves[j]!;
    const P = 12;
    const t0 = cpuMs();
    const w = createCompactState(NCOL);
    for (let i = 0; i < P; i++) {
      const order = sampleOrder(S, `calibrate|${j}|${i}`);
      copyCompact(S, w);
      compactApply(w, rec.cards[j]!, moveHold(m), moveTarget(m), CR);
      let over = STEP.gameOver;
      for (let k = 0; k < order.length && !over; k++) {
        const c = order[k]!;
        w.deck[c]!--;
        w.n--;
        const mv = choose(w, c);
        compactApply(w, c, moveHold(mv), moveTarget(mv), CR);
        over = STEP.gameOver;
      }
    }
    const per = (cpuMs() - t0) / P;
    if (warm) {
      warm = false;
      continue;
    }
    console.log(`  ${toCome} cards to come: ${per.toFixed(1)} ms CPU per playout → one case with N = ${a.rollouts}: ${((per * 2 * a.rollouts) / 1000).toFixed(1)} s CPU`);
  }
}

/**
 * SELF-TEST (no files written): for the selected cases (--max-cases bounds them), re-run each case with the OLD engine's replay
 * relabelled by the column permutation 1↔2, 3↔4 in every move – an equivalent game whose moves differ literally from card 1.
 * The tool must (a) list cosmetic divergences, (b) find the same substantive divergence card, (c) renumber the old move back
 * onto the new engine's board and (d) give an identical evaluation (also a determinism check: the second evaluation runs
 * with warm solver memos).
 */
/** An evaluation without its telemetry (states expanded, solve time) – what a re-run must reproduce exactly. */
function evalValues(e: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!e) return e;
  const { statesExpanded: _s, solveMs: _t, ...rest } = e;
  return rest;
}

function selfTest(a: Args): void {
  const inputs = casesFrom(a).slice(0, Number.isFinite(a.maxCases) ? a.maxCases : 2);
  const decks = loadDeckFile(a.set);
  const perm = [1, 0, 3, 2];
  let fail = 0;
  for (const c of inputs) {
    const base = runCase(a, c, decks) as Record<string, any>;
    const orig = loadReplays(a.replays, c.oldE).get(deckIndex(c.deck))!;
    const permuted: ReplayRec = {
      ...orig,
      moves: orig.moves.map((m) => encodeMove(moveHold(m) >= 0 ? perm[moveHold(m)]! : -1, perm[moveTarget(m)]!)),
    };
    const alt = runCase(a, c, decks, permuted) as Record<string, any>;
    const checks: [string, boolean][] = [
      ['integrity ok (both runs)', base.integrity.ok && alt.integrity.ok],
      ['same substantive divergence card', base.divergence?.cardNumber === alt.divergence?.cardNumber],
      ['permuted run: literal difference at card 1 or cosmetic list non-empty', alt.divergence?.literalFirstIndex === 0 || (alt.divergence?.cosmeticBefore?.length ?? 0) > 0],
      ['permuted run: boards are permutations (prefixIdentical false, prefixEquivalent true)', alt.divergence?.prefixIdentical === false && alt.divergence?.prefixEquivalent === true],
      ['old move renumbered back to the same move', base.moves?.old.code === alt.moves?.old.code],
      ['identical evaluation values (bitwise; solver telemetry such as states expanded / time excluded)', JSON.stringify(evalValues(base.evaluation)) === JSON.stringify(evalValues(alt.evaluation))],
    ];
    for (const [name, ok] of checks) {
      if (!ok) fail++;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${base.key}: ${name}`);
    }
    console.log(`     divergence card ${alt.divergence?.cardNumber}, cosmetic earlier ${JSON.stringify(alt.divergence?.cosmeticBefore)}, old recorded code ${alt.moves?.old.recordedCode} → ${alt.moves?.old.code}; Δ ${base.evaluation?.diff} vs ${alt.evaluation?.diff} (${(base.cost.cpuMs / 1000).toFixed(1)} + ${(alt.cost.cpuMs / 1000).toFixed(1)} s CPU)`);
  }
  console.log(fail === 0 ? 'SELF-TEST PASSED' : `SELF-TEST FAILED (${fail} check(s))`);
  if (fail) process.exitCode = 1;
}

function main(): void {
  const a = parseArgs(process.argv.slice(2));
  process.chdir(ROOT);
  if (a.calibrate) {
    calibrate(a);
    return;
  }
  if (a.selfTest) {
    selfTest(a);
    return;
  }
  const inputs = casesFrom(a);
  const decks = loadDeckFile(a.set);
  // resumable store: every case ever written to --out, keyed by deck|new|old; a case is recomputed only when it is
  // missing, was made with other settings, or --force is given
  const store = new Map<string, Record<string, any>>();
  if (existsSync(a.out)) {
    try {
      for (const c of (JSON.parse(readFileSync(a.out, 'utf8')) as { cases?: Record<string, any>[] }).cases ?? []) store.set(c.key as string, c);
    } catch {
      console.error(`!! could not read ${a.out}; starting a new store`);
    }
  }
  const key = (c: CaseInput) => `${c.deck}|${c.newE}|${c.oldE}`;
  const sk = settingsKey(a);
  let computed = 0;
  let reused = 0;
  let pending = 0;
  const t0 = cpuMs();
  for (const c of inputs) {
    const hit = store.get(key(c));
    if (hit && !a.force && hit.settings === sk) {
      reused++;
      continue;
    }
    if (computed >= a.maxCases) {
      pending++;
      continue;
    }
    computed++;
    const res = runCase(a, c, decks) as Record<string, any>;
    store.set(res.key as string, res);
    const integ = res.integrity as { ok: boolean; problems: string[] };
    if (!integ.ok) for (const p of integ.problems) console.error(`!! INTEGRITY ${res.key}: ${p}`);
    const e = res.evaluation;
    console.log(
      `${res.key}: ${res.divergence ? `card ${res.divergence.cardNumber} (${res.position.cardsLeftIncludingThis} left) ${res.classification.window}/${res.classification.holdKind}` : '-'} ` +
        `${e ? `${e.method} Δ ${sgn(e.diff)}${e.method === 'rollouts' ? ` [${sgn(e.ci95[0])}, ${sgn(e.ci95[1])}]` : ''}` : ''} → ${res.verdict} (${(res.cost?.cpuMs / 1000).toFixed(1)} s CPU)`,
    );
    writeStore(a, [...store.values()]); // after every case, so an interrupted run resumes
  }
  const all = [...store.values()];
  writeStore(a, all);
  mkdirSync(dirname(a.md), { recursive: true });
  writeFileSync(a.md, markdown(a, all, runMeta(a, all.length)));
  console.log(`${computed} case(s) computed (${((cpuMs() - t0) / 1000).toFixed(1)} s CPU), ${reused} reused, ${pending} pending (--max-cases). Store: ${all.length} case(s). Wrote ${a.out} and ${a.md}.`);
}

function runMeta(a: Args, n: number): Record<string, unknown> {
  return { set: a.set, cases: n, settings: settingsKey(a), fromSummary: a.fromSummary, pairs: a.pairs, decks: a.decks, replays: a.replays, node: process.version };
}

function writeStore(a: Args, cases: Record<string, any>[]): void {
  mkdirSync(dirname(a.out), { recursive: true });
  const out = {
    generatedBy: 'product-audit/regressions/investigate.ts',
    generatedAt: new Date().toISOString(),
    rules: 'GAME_RULES (Triumph 21, mode bust)',
    method: methodText(a),
    run: runMeta(a, cases.length),
    cases,
  };
  writeFileSync(a.out, JSON.stringify(out, null, 1) + '\n');
}

main();
