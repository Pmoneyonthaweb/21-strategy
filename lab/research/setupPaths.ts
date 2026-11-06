/**
 * Column setup paths (research diagnostic, never used to score a game).
 *
 * Given one column state and the visible remaining counts, enumerate every
 * legal sequence of future placements (up to five cards) that clears the
 * column, stopping at the first clear or bust. A path carries its exact
 * without-replacement probability under the visible deck, its base points and
 * its clear type. The current card in hand is reported separately: it is
 * visible, so treating it as a random future draw would be wrong.
 *
 * Only the real transition table is used, so aces, duplicate ranks, ten-value
 * cards and immediate clears come from the same rules as the game.
 */
import {
  F_BUST,
  F_CLEARS,
  F_T21,
  F_T521,
  F_T777,
  NUM_RANKS,
} from '../../src/engine/columnTable';
import { getCompactRules } from '../../src/engine/compactGame';

export type ClearKind = 'TWENTY_ONE' | 'FIVE_CARD_21' | 'FIVE_CARD' | 'THREE_SEVENS';

export interface SetupPath {
  /** Rank indices in placement order (0 = Ace, 9 = ten-value). */
  readonly ranks: readonly number[];
  readonly kind: ClearKind;
  readonly points: number;
  /** P(this exact ordered rank sequence) with no replacement from the visible deck. */
  readonly probability: number;
  readonly length: number;
}

export interface Finisher {
  readonly rank: number;
  readonly copies: number;
  /** P(the first target clear ends on this rank) across all enumerated target paths. */
  readonly probability: number;
  readonly paths: number;
}

export interface SetupReport {
  readonly code: number;
  readonly cards: number;
  readonly total: number;
  readonly soft: boolean;
  readonly maxDepth: number;
  readonly nodes: number;
  readonly truncated: boolean;
  /** Every target path (regular 21 or five-card 21) found. */
  readonly targets: readonly SetupPath[];
  readonly immediate: readonly SetupPath[];
  readonly routes2: readonly SetupPath[];
  readonly routes3: readonly SetupPath[];
  readonly deeper: readonly SetupPath[];
  /** Ordinary five-card and 7-7-7 clears, kept distinct from the targets. */
  readonly fallbacks: readonly SetupPath[];
  readonly currentCard: SetupPath | null;
  /** Ranks that can finish the setup immediately (one future draw). */
  readonly immediateFinishers: readonly Finisher[];
  /** Ranks that can finish any enumerated target path (immediate or later). */
  readonly finishers: readonly Finisher[];
  readonly targetProbability: number;
  readonly immediateProbability: number;
  readonly fallbackProbability: number;
  readonly distinctFinishers: number;
  readonly distinctImmediateFinishers: number;
  /** Share of target probability supplied by the single most likely finishing rank. */
  readonly topFinisherShare: number;
  /** Share of immediate-target probability supplied by the most likely rank. */
  readonly topImmediateShare: number;
  /** Sum of points over target paths, weighted by their probability (base points, no streak). */
  readonly expectedTargetPoints: number;
  readonly bestTarget: SetupPath | null;
}

export interface SetupOptions {
  /** Maximum number of placements in a path (1..5). */
  readonly maxDepth?: number;
  /** Hard node cap; a capped report is labelled `truncated` and is not a full enumeration. */
  readonly maxNodes?: number;
  /** Current card rank, if it is visible in hand; reported separately, never added to the deck. */
  readonly inHand?: number;
}

const RANK_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const;
export function rankName(r: number): string {
  return RANK_NAMES[r] ?? '?';
}
export function pathText(p: SetupPath): string {
  return p.ranks.map(rankName).join('-');
}

function kindOf(flags: number): ClearKind {
  if (flags & F_T521) return 'FIVE_CARD_21';
  if (flags & F_T21) return 'TWENTY_ONE';
  if (flags & F_T777) return 'THREE_SEVENS';
  return 'FIVE_CARD';
}

function isTarget(kind: ClearKind): boolean {
  return kind === 'TWENTY_ONE' || kind === 'FIVE_CARD_21';
}

/** Enumerate legal clear paths for one column. */
export function enumerateSetups(code: number, deck: ArrayLike<number>, options: SetupOptions = {}): SetupReport {
  const maxDepth = Math.min(5, Math.max(1, options.maxDepth ?? 5));
  const maxNodes = options.maxNodes ?? 300_000;
  const { table } = getCompactRules();
  const counts = Array.from({ length: NUM_RANKS }, (_, r) => Math.max(0, Math.floor(deck[r] ?? 0)));
  let remaining = counts.reduce((a, b) => a + b, 0);
  const paths: SetupPath[] = [];
  const seq: number[] = [];
  let nodes = 0;
  let truncated = false;

  const visit = (from: number, probability: number, depth: number): void => {
    if (truncated) return;
    for (let r = 0; r < NUM_RANKS; r++) {
      const copies = counts[r]!;
      if (copies <= 0 || remaining <= 0) continue;
      nodes++;
      if (nodes > maxNodes) {
        truncated = true;
        return;
      }
      const index = from * NUM_RANKS + r;
      const flags = table.flags[index]!;
      const p = (probability * copies) / remaining;
      if (flags & F_BUST) continue;
      counts[r] = copies - 1;
      remaining--;
      seq.push(r);
      if (flags & F_CLEARS) {
        paths.push({
          ranks: [...seq],
          kind: kindOf(flags),
          points: table.points[index]!,
          probability: p,
          length: seq.length,
        });
      } else if (depth < maxDepth) {
        visit(table.next[index]!, p, depth + 1);
      }
      seq.pop();
      remaining++;
      counts[r] = copies;
      if (truncated) return;
    }
  };
  visit(code, 1, 1);

  const targets = paths.filter((p) => isTarget(p.kind));
  const fallbacks = paths.filter((p) => !isTarget(p.kind));
  const targetProbability = targets.reduce((a, p) => a + p.probability, 0);
  const fallbackProbability = fallbacks.reduce((a, p) => a + p.probability, 0);
  const aggregate = (list: readonly SetupPath[]): Finisher[] => {
    const byRank = new Map<number, { probability: number; paths: number; copies: number }>();
    for (const p of list) {
      const r = p.ranks[p.ranks.length - 1]!;
      const cur = byRank.get(r) ?? { probability: 0, paths: 0, copies: counts[r]! };
      cur.probability += p.probability;
      cur.paths++;
      byRank.set(r, cur);
    }
    return [...byRank.entries()]
      .map(([rank, v]) => ({ rank, copies: v.copies, probability: v.probability, paths: v.paths }))
      .sort((a, b) => b.probability - a.probability || a.rank - b.rank);
  };
  const finishers = aggregate(targets);
  const immediateFinishers = aggregate(targets.filter((p) => p.length === 1));
  const topFinisherShare = targetProbability > 0 ? (finishers[0]?.probability ?? 0) / targetProbability : 0;
  const immediateProbability = immediateFinishers.reduce((a, f) => a + f.probability, 0);
  const topImmediateShare = immediateProbability > 0 ? (immediateFinishers[0]?.probability ?? 0) / immediateProbability : 0;
  const currentCard =
    options.inHand === undefined
      ? null
      : (() => {
          const r = options.inHand!;
          const index = code * NUM_RANKS + r;
          const flags = table.flags[index]!;
          if (flags & F_BUST) return null;
          if (!(flags & F_CLEARS)) return null;
          return {
            ranks: [r],
            kind: kindOf(flags),
            points: table.points[index]!,
            probability: 1,
            length: 1,
          } as SetupPath;
        })();

  return {
    code,
    cards: table.count[code]!,
    total: table.total[code]!,
    soft: table.soft[code] === 1,
    maxDepth,
    nodes,
    truncated,
    targets,
    immediate: targets.filter((p) => p.length === 1),
    routes2: targets.filter((p) => p.length === 2),
    routes3: targets.filter((p) => p.length === 3),
    deeper: targets.filter((p) => p.length >= 4),
    fallbacks,
    currentCard,
    immediateFinishers,
    finishers,
    targetProbability,
    immediateProbability,
    fallbackProbability,
    distinctFinishers: finishers.length,
    distinctImmediateFinishers: immediateFinishers.length,
    topFinisherShare,
    topImmediateShare,
    expectedTargetPoints: targets.reduce((a, p) => a + p.probability * p.points, 0),
    bestTarget: targets.slice().sort((a, b) => b.probability - a.probability)[0] ?? null,
  };
}

export interface BoardSetup {
  readonly columns: readonly SetupReport[];
  readonly targetLanes: number;
  readonly five21Ready: number;
  readonly regular21Ready: number;
  readonly targetProbabilitySum: number;
  readonly maxTargetProbability: number;
  readonly flexibility: number;
  readonly deadLanes: number;
  readonly truncated: boolean;
  /** Exact P(at least one target clear on the next draw), plain placements only. */
  readonly targetNextDraw: number;
  /** Exact P(at least one target clear within the next two draws), plain placements only. */
  readonly targetWithinTwo: number;
}

/**
 * Cheap whole-board view. Probabilities are per lane and are NOT summed as if
 * they were disjoint: two lanes may need the same scarce rank. `flexibility`
 * is the number of distinct finishing ranks across lanes, not a joint chance.
 */
export function boardSetups(cols: ArrayLike<number>, deck: ArrayLike<number>, inHand?: number, maxDepth = 3): BoardSetup {
  const columns = Array.from({ length: cols.length }, (_, c) =>
    enumerateSetups(cols[c]!, deck, { maxDepth, maxNodes: 20_000, inHand }),
  );
  const target = columns.filter((c) => c.targets.length > 0);
  const five21Ready = columns.filter((c) => c.immediate.some((p) => p.kind === 'FIVE_CARD_21')).length;
  const regular21Ready = columns.filter((c) => c.immediate.some((p) => p.kind === 'TWENTY_ONE')).length;
  const seen = new Set<number>();
  for (const c of columns) for (const f of c.finishers) seen.add(f.rank);
  return {
    columns,
    targetLanes: target.length,
    five21Ready,
    regular21Ready,
    targetProbabilitySum: columns.reduce((a, c) => a + c.targetProbability, 0),
    maxTargetProbability: columns.reduce((a, c) => Math.max(a, c.targetProbability), 0),
    flexibility: seen.size,
    deadLanes: columns.filter((c) => c.cards >= 2 && c.total >= 20 && c.targets.length === 0).length,
    truncated: columns.some((c) => c.truncated),
    // The two-draw event is diagnostic only. The candidate's cheap maxDepth=2
    // board view does not pay for it and never reads these fields.
    targetNextDraw: maxDepth >= 3 ? targetWithinDraws(cols, deck, 1) : 0,
    targetWithinTwo: maxDepth >= 3 ? targetWithinDraws(cols, deck, 2) : 0,
  };
}

function isTargetFlags(flags: number): boolean {
  return (flags & F_T21) !== 0 || (flags & F_T521) !== 0;
}

/** Every distinct non-busting plain placement of `r`, deduplicated by resulting code. */
interface PlainOutcome {
  readonly source: number;
  readonly next: number;
  readonly target: boolean;
  readonly clears: boolean;
}

function plainOutcomes(codes: readonly number[], r: number): PlainOutcome[] {
  const { table } = getCompactRules();
  const out: PlainOutcome[] = [];
  for (let source = 0; source < codes.length; source++) {
    const code = codes[source]!;
    const index = code * NUM_RANKS + r;
    const flags = table.flags[index]!;
    if (flags & F_BUST) continue;
    out.push({
      source,
      next: table.next[index]!,
      target: isTargetFlags(flags),
      clears: (flags & F_CLEARS) !== 0,
    });
  }
  return out;
}

/** True when rank `r` can complete a target in at least one column with a plain placement. */
function targetAvailable(codes: readonly number[], r: number): boolean {
  return plainOutcomes(codes, r).some((o) => o.target);
}

/**
 * Exact P(at least one regular-21 or five-card-21 clear within the next `draws`
 * draws), choosing plain placements to maximise that event. Holds are excluded,
 * and the current card in hand is not included (it is visible and is reported
 * separately by `enumerateSetups`). A non-target clear is allowed and leaves an
 * empty column; a bust is never chosen. The one- and two-draw cases are small
 * enough to enumerate exactly, and no event is counted twice: each branch is a
 * distinct ordered rank sequence, weighted by its without-replacement chance.
 *
 * This is a diagnostic event probability, not a strategy value: it does not
 * value the points or the board left behind after a non-target placement.
 */
export function targetWithinDraws(cols: ArrayLike<number>, deck: ArrayLike<number>, draws: 1 | 2): number {
  const codes = Array.from(cols);
  const counts = Array.from({ length: NUM_RANKS }, (_, r) => Math.max(0, Math.floor(deck[r] ?? 0)));
  let remaining = counts.reduce((a, b) => a + b, 0);
  if (remaining <= 0) return 0;

  const secondDraw = (nextCodes: readonly number[]): number => {
    if (remaining <= 0) return 0;
    let p = 0;
    for (let r = 0; r < NUM_RANKS; r++) {
      const copies = counts[r]!;
      if (copies <= 0) continue;
      if (targetAvailable(nextCodes, r)) p += copies;
    }
    return p / remaining;
  };

  let result = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const copies = counts[r]!;
    if (copies <= 0) continue;
    const branch = copies / remaining;
    counts[r] = copies - 1;
    remaining--;
    let best = 0;
    for (const outcome of plainOutcomes(codes, r)) {
      let value: number;
      if (outcome.target) value = 1;
      else if (draws === 1) value = 0;
      else {
        const nextCodes = codes.slice();
        nextCodes[outcome.source] = outcome.clears ? 0 : outcome.next;
        value = secondDraw(nextCodes);
      }
      if (value > best) best = value;
    }
    counts[r] = copies;
    remaining++;
    result += branch * best;
  }
  return result;
}

/** Human-readable one-column block for the setup diagnostic. */
export function formatSetup(report: SetupReport): string[] {
  const lines: string[] = [];
  const pct = (x: number) => (x * 100).toFixed(2) + '%';
  lines.push(      `column code ${report.code}: ${report.cards} cards, total ${report.total}${report.soft ? ' soft' : ''}; ` +
      `target P=${pct(report.targetProbability)}, immediate P=${pct(report.immediateProbability)}, fallback P=${pct(report.fallbackProbability)}` +
      `${report.truncated ? ' (TRUNCATED)' : ''}`,
  );
  if (report.currentCard) lines.push(`  current card completes: ${report.currentCard.kind} for ${report.currentCard.points}`);
  if (report.immediate.length) {
    lines.push(
      `  immediate: ${report.immediate
        .map((p) => `${pathText(p)} (${p.kind}, ${p.points} pts, ${pct(p.probability)})`)
        .join('; ')}`,
    );
  }
  for (const [label, paths] of [
    ['2-card routes', report.routes2],
    ['3-card routes', report.routes3],
    ['4–5 card routes', report.deeper],
  ] as const) {
    if (paths.length) {
      const shown = paths.slice(0, 8).map((p) => `${pathText(p)}→${p.kind} ${pct(p.probability)}`);
      lines.push(`  ${label}: ${shown.join('; ')}${paths.length > shown.length ? ` … +${paths.length - shown.length}` : ''}`);
    }
  }
  if (report.fallbacks.length) {
    const shown = report.fallbacks.slice(0, 6).map((p) => `${pathText(p)}→${p.kind} ${p.points} pts`);
    lines.push(`  fallback clears: ${shown.join('; ')}${report.fallbacks.length > shown.length ? ` … +${report.fallbacks.length - shown.length}` : ''}`);
  }
  if (report.immediateFinishers.length) {
    lines.push(
      `  immediate finishers: ${report.immediateFinishers.map((f) => `${rankName(f.rank)}×${f.copies} ${pct(f.probability)}`).join(', ')}; ` +
        `distinct ${report.distinctImmediateFinishers}, top share ${pct(report.topImmediateShare)}`,
    );
  }
  if (report.finishers.length) {
    lines.push(
      `  setup finishers: ${report.finishers.map((f) => `${rankName(f.rank)}×${f.copies} ${pct(f.probability)}`).join(', ')}; ` +
        `distinct ${report.distinctFinishers}, top share ${pct(report.topFinisherShare)}`,
    );
  }
  return lines;
}
