/**
 * PHASE 15 RESEARCH – ROLLOUT TIE-BREAK AT THE ROOT (line 2 of sim-results/opponent/ACCEPTANCE-3.md). OPT-IN, NOT SHIPPED.
 *
 * WHAT IT DOES. Phase 14 found that the one instrument that exposes real errors of the value model in close mid-game
 * decisions is a PAIRED CAUSAL ROLLOUT (scripts/opponentRollout.ts): play both candidate positions to the end of the deck
 * under the same cheap policy on the same sampled orders of the unseen cards and compare the final scores. This module
 * puts that instrument INSIDE the engine's root choice: when the search's best non-busting root moves are within `gap`
 * points of each other (after the safety tie-break, ≥ 13 cards still to come), the near-tied moves are settled by
 * `rollouts` paired playouts under a cheap continuation policy, and the move with the higher mean final score is played
 * (an exact tie keeps the search's pick).
 *
 * WHAT IT IS WORTH – MEASURED AND PREDICTED, READ THIS BEFORE SCREENING IT.
 *  · Split-half test on 3,333 close decisions from production's own play (TRAIN 200,000+, 32 paired rollouts per
 *    candidate under optimal@nodes=2000+eg=8, i.e. 5× this module's default policy budget): choosing the move
 *    with the best 16-rollout mean and judging it on the OTHER 16 rollouts is WORSE than production's choice by
 *    16.0 ± 2.7 points per close decision. The naive "+66 ceiling" of the same data was selection noise.
 *  · Method of moments on the same data: per-rollout paired SD ≈ 1,115 points; the TRUE (alternative − production)
 *    differences have mean −68 and SD 115 overall and, by the search's own value gap, 0–25 → μ −7, τ 32; 25–50 → μ −18,
 *    τ 62; 50–100 → μ −52, τ 93; 100–200 → μ −147, τ 134 – the search's gaps are well calibrated. A normal model then
 *    predicts that a highest-mean vote LOSES below ≈ 64 rollouts (the vote's noise, 1,115/√N, swamps differences of a
 *    few dozen points that mostly favour the search) and approaches +18–20 points per overturnable alternative only at
 *    ≥ 1,000 rollouts. The rule here ignores that prior; an overturn margin derived from it (overturn only when the
 *    rollout mean beats the pick by ≈ −μ·SD²/(N·τ²), e.g. ≈ 45 points at N = 128 in the 25–50 band) is the obvious
 *    variant and is NOT implemented.
 *  · A direct test of the prediction (512 paired rollouts on 320 of the positions, sim-results/opponent/p15-extend-*)
 *    was running when this was written. Screen N = 128–256 with gap 25–50 only if it is positive; never screen 16–32.
 *  · Cost (sim-results/opponent/p15-rolltie-cost-A.json, 30 TRAIN decks, one thread): production 6.3 s/game;
 *    16:40:400 37 s, 16:100:400 47 s, 32:40:400 48 s, 32:100:400 71 s per game (means 8,337 → 8,383 / 8,402 / 8,692 /
 *    8,537 on 30 decks: noise, not evidence). Per tie-break decision (scripts/p15RolltieTiming.ts,
 *    sim-results/opponent/p15-rolltie-timing.json; gap 40, 400-node policy, 5 firing positions of production's own play
 *    spread over TRAIN 300,000–300,004 from 49 to 13 cards to come; one thread while every core ran other jobs, so upper
 *    bounds): N = 16 → 6.3 s (38 playouts, 163 ms each); N = 128 → 37.9 s (307 playouts, 123 ms each); an earlier run
 *    under a lighter load gave 3.97 s and 26.1 s with the same results bit for bit (the spread is the machine, not the
 *    code; the per-decision memo clear costs nothing measurable: 8.0 vs 8.2 s in an interleaved A/B). A decision at 49
 *    cards to come costs ≈ 6–7× one at 13. At gap 40 the tie-break runs ≈ 8 times per game (cost-A), so N = 128 adds
 *    ≈ 3.5–5 CPU-minutes per game: a 400-deck screen ≈ 1–1.5 days of CPU, ≈ 2–3 h on 12 threads; N = 256 twice that.
 *  · THE LIVE INPUT PATH: recommendMoveV2 calls pickBest synchronously, so with the knob on a live configuration the
 *    playouts would run ON THE INPUT PATH – seconds per decision against the 49 ms ceiling (2–3 orders of magnitude).
 *    No shipped configuration carries the knob (tested); a live version would have to run in the worker, per rank.
 *
 * DETERMINISM. The sampled orders come from `createRng` (the benchmark decks' generator) seeded with `rolloutSeed`, a
 * pure function of the compact position (every field) and the card; the continuation policy is a separate SearchV2 whose
 * transposition table is cleared at every search and whose exact solver is PRIVATE (see SearchV2's constructor) and
 * CLEARED before every tie-break decision (an in-window solve that stops at its 40,000-state budget – 4 of 2,042 in the
 * tests – would otherwise depend on what the memo kept from earlier decisions). A decision's playouts are therefore a
 * function of the position alone: the same continuations, means and choice in any order, thread or process (tested:
 * fresh searchers, reversed order, a separate process – src/tests/rolloutTieBreak.test.ts,
 * scripts/p15RolltieTiming.ts --order reverse).
 *
 * ISOLATION. The private solver keeps the playouts out of the process-wide memo the main search's 12-card solves are
 * budgeted against (sharing it would change production's decisions inside the window); the policy's depth-0 fallbacks
 * are booked to ROLLOUT_TIE_COUNTERS.policyFallbacks, not to the main engine's SEARCH_COUNTERS (SearchV2.pickBest).
 * With the knob absent SearchV2.pickBest never reaches this module – production, bit for bit.
 *
 * THE GATE. Only with ≥ ROLLOUT_TIE_MIN_CARDS_TO_COME cards still to come after the current card – never inside the
 * host's exact window nor at its edge: 13 for production's 12-card window, endgame.maxCards + 1 when wider – only when
 * the search's pick does not bust, only among non-busting root moves, only when at least two candidates are within
 * `gap` of the best non-busting value; at most ROLLOUT_TIE_MAX_CANDIDATES (the best by search value; the search's pick
 * is always one of them).
 *
 * EFFICIENCY. Every buffer (candidate positions, the playout state, the card pool, the per-candidate sums) is allocated
 * once per searcher; the rollout loop allocates nothing (the continuation policy's own search is production code and
 * allocates what it always does). The cost is the policy: ≈ (cards to come − 8) searches of `nodes` nodes per playout.
 */
import { createRng } from './cards';
import { F_BUST, RANK_STRIDE } from './columnTable';
import { compactApply, copyCompact, createCompactState, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';

/** Cards that must still be to come AFTER the current card for the tie-break to run (the exact window ends at 12). */
export const ROLLOUT_TIE_MIN_CARDS_TO_COME = 13;
/** Exact-endgame window of the continuation policy (the phase-13 labeller's `optimal@nodes=2000+eg=8`). */
export const ROLLOUT_TIE_ENDGAME_CARDS = 8;
/** Upper bound on the near-tied moves that are rolled out (the best by search value, the search's pick included). */
export const ROLLOUT_TIE_MAX_CANDIDATES = 4;
/** Default node budget of the continuation policy when `@rolltie=<N>:<gap>` gives none. */
export const ROLLOUT_TIE_DEFAULT_NODES = 400;

export interface RolloutTieBreakConfig {
  /** Paired playouts per decision (the same sampled continuations for every candidate). */
  readonly rollouts: number;
  /** Two root moves are near-tied when their search values are within this many points. */
  readonly gap: number;
  /** Node budget of the cheap continuation policy (a SearchV2 with endgame {maxCards 8}). */
  readonly nodes: number;
}

/** Parses "<N>:<gap>[:<nodes>]" (the `@rolltie=` knob); throws on anything it does not understand. */
export function parseRolloutTieBreak(spec: string | undefined): RolloutTieBreakConfig | null {
  if (spec === undefined || spec === '') return null;
  const parts = spec.split(':');
  if (parts.length < 2 || parts.length > 3) throw new Error(`Bad rollout tie-break "${spec}" (want <rollouts>:<gap>[:<nodes>], e.g. 16:40 or 32:100:2000)`);
  const [n, g, k] = parts;
  if (!/^\d+$/.test(n!) || Number(n) < 1) throw new Error(`Bad rollout count "${n}" in "${spec}" (want an integer ≥ 1)`);
  if (!/^\d+(\.\d+)?$/.test(g!)) throw new Error(`Bad gap "${g}" in "${spec}" (want a number of points ≥ 0)`);
  let nodes = ROLLOUT_TIE_DEFAULT_NODES;
  if (k !== undefined) {
    if (!/^\d+$/.test(k) || Number(k) < 1) throw new Error(`Bad node budget "${k}" in "${spec}" (want an integer ≥ 1)`);
    nodes = Number(k);
  }
  return { rollouts: Number(n), gap: Number(g), nodes };
}

/** Throws unless `cfg` is a usable configuration (a hand-built SearchConfig is checked like a parsed knob). */
export function validateRolloutTieBreak(cfg: RolloutTieBreakConfig): void {
  const ok = Number.isInteger(cfg.rollouts) && cfg.rollouts >= 1 && typeof cfg.gap === 'number' && cfg.gap >= 0 && Number.isFinite(cfg.gap) && Number.isInteger(cfg.nodes) && cfg.nodes >= 1;
  if (!ok) throw new Error(`rolloutTieBreak needs rollouts ≥ 1 (integer), 0 ≤ gap < ∞, nodes ≥ 1 (integer); got ${JSON.stringify(cfg)}`);
}

/**
 * Per-thread telemetry (like LANE_RULE_COUNTERS), touched only by a RolloutTieBreaker, i.e. only by a searcher with the
 * knob configured. `pastGate` = root decisions with > 1 move and ≥ 13 cards to come; `tried` = decisions where the
 * playouts ran (≥ 2 near-tied non-busting candidates); `changed` = decisions where the rollouts overturned the search's
 * pick; `playouts` = games played to the end (candidates × rollouts, summed); `playoutCards` = cards decided inside them;
 * `policyFallbacks` = depth-0 fallbacks of the continuation policy's searches (kept out of SEARCH_COUNTERS, whose
 * per-game difference the simulator reports as the MAIN engine's fallbacks).
 * Consumers report DIFFERENCES of snapshots (simulator, opponentMatch), so several engines in one process do not mix.
 */
export const ROLLOUT_TIE_COUNTERS = { pastGate: 0, tried: 0, changed: 0, playouts: 0, playoutCards: 0, policyFallbacks: 0 };

export function rolloutTieCounterSnapshot(): Record<string, number> {
  const c = ROLLOUT_TIE_COUNTERS;
  return { rollPastGate: c.pastGate, rollTried: c.tried, rollChanged: c.changed, rollPlayouts: c.playouts, rollPlayoutCards: c.playoutCards, rollPolicyFallbacks: c.policyFallbacks };
}

/** What the last tie-break of a searcher did (tests, analysis); null when the last root decision did not run playouts. */
export interface RolloutTieBreakResult {
  /** Indices (into the root move list) of the candidates that were rolled out, best search value first. */
  readonly candidates: number[];
  /** Mean final score per candidate over the paired playouts (same order as `candidates`). */
  readonly means: number[];
  /** Wins of each candidate against the search's pick over the paired playouts (the pick's own entry is 0). */
  readonly winsVsPick: number[];
  /** The search's pick (index into the root move list) and the move played after the tie-break. */
  readonly pick: number;
  readonly chosen: number;
  /** The seed the continuations were drawn from (a function of the position and the card only). */
  readonly seed: number;
}

/** A continuation policy: a deterministic best move for a compact position and card (SearchV2.chooseForSimulation). */
export type ContinuationPolicy = (s: CompactState, r: number) => number;

/**
 * 32-bit hash of the compact position (card already removed; every field) and the card – the seed of its continuations.
 * `nr` = the rules' rank count (CompactRules.nr): only those deck entries are mixed in, never the padding of the stride.
 */
export function rolloutSeed(s: CompactState, r: number, nr: number): number {
  let h = (0x9e3779b9 ^ r) >>> 0;
  const mix = (x: number) => {
    h = Math.imul(h ^ x, 0x01000193) >>> 0;
    h ^= h >>> 13;
  };
  for (let c = 0; c < s.cols.length; c++) mix(s.cols[c]! + 1);
  for (let i = 0; i < nr; i++) mix(s.deck[i]! + 17 * (i + 1));
  mix(s.n);
  mix(s.holds * 4 + s.busts); // holds ≤ 3 and busts < 4 under every supported rule set (maxLives ≤ 4): injective
  mix(s.holdsUsed);
  mix(s.streak);
  mix(s.score);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Does move `m` of card `r` bust on board `s`? */
function moveBusts(cr: CompactRules, s: CompactState, r: number, m: number): boolean {
  const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
  return (cr.table.flags[code * RANK_STRIDE + r]! & F_BUST) !== 0;
}

/**
 * THE GATE, pure: writes the near-tied candidates (indices into `moves`) to `out`, best search value first (equal values:
 * lower index first), and returns how many – 0 or 1 means "no tie-break". Closed when there are < 2 root moves, fewer
 * than `minToCome` cards to come (default ROLLOUT_TIE_MIN_CARDS_TO_COME), the search's pick busts (under the safety rule every move then
 * busts; under an open configuration it is a deliberate bust, which the tie-break leaves alone), or fewer than two
 * non-busting moves lie within `gap` of the best non-busting value. At most ROLLOUT_TIE_MAX_CANDIDATES are kept, and the
 * pick is always one of them (it replaces the last kept one when it ranks lower).
 */
export function rolloutTieCandidates(
  cr: CompactRules,
  s: CompactState,
  r: number,
  moves: ArrayLike<number>,
  values: ArrayLike<number>,
  pick: number,
  gap: number,
  out: Int32Array,
  minToCome: number = ROLLOUT_TIE_MIN_CARDS_TO_COME,
): number {
  const k = moves.length;
  if (k <= 1 || s.n < minToCome || moveBusts(cr, s, r, moves[pick]!)) return 0;
  let top = -Infinity;
  for (let i = 0; i < k; i++) if (values[i]! > top && !moveBusts(cr, s, r, moves[i]!)) top = values[i]!;
  let c = 0;
  let hasPick = false;
  for (let i = 0; i < k; i++) {
    if (top - values[i]! <= gap && !moveBusts(cr, s, r, moves[i]!)) {
      out[c++] = i;
      if (i === pick) hasPick = true;
    }
  }
  if (!hasPick) out[c++] = pick;
  if (c < 2) return c;
  // insertion sort: value descending, then index ascending (a strict total order – the order Array.prototype.sort gives)
  for (let a = 1; a < c; a++) {
    const x = out[a]!;
    let b = a - 1;
    while (b >= 0 && (values[out[b]!]! < values[x]! || (values[out[b]!]! === values[x]! && out[b]! > x))) {
      out[b + 1] = out[b]!;
      b--;
    }
    out[b + 1] = x;
  }
  if (c > ROLLOUT_TIE_MAX_CANDIDATES) {
    let kept = false;
    for (let j = 0; j < ROLLOUT_TIE_MAX_CANDIDATES; j++) if (out[j] === pick) kept = true;
    if (!kept) out[ROLLOUT_TIE_MAX_CANDIDATES - 1] = pick;
    c = ROLLOUT_TIE_MAX_CANDIDATES;
  }
  return c;
}

/**
 * One searcher's tie-break: the configuration, the continuation policy and every buffer the playouts need, allocated
 * once (SearchV2 builds one when the knob is on). `decide` is the single entry point.
 */
export class RolloutTieBreaker {
  /** What the last `decide` did (null when it ran no playouts). */
  last: RolloutTieBreakResult | null = null;
  private readonly cand = new Int32Array(64);
  private readonly after: CompactState[];
  private readonly play: CompactState;
  private readonly pool: Int32Array;
  private readonly sums = new Float64Array(ROLLOUT_TIE_MAX_CANDIDATES);
  private readonly wins = new Int32Array(ROLLOUT_TIE_MAX_CANDIDATES);
  private readonly finals = new Float64Array(ROLLOUT_TIE_MAX_CANDIDATES);
  private readonly finalNow = new Float64Array(ROLLOUT_TIE_MAX_CANDIDATES);
  private readonly terminal = new Uint8Array(ROLLOUT_TIE_MAX_CANDIDATES);

  /**
   * `minToCome`: cards that must still be to come after the current one – ROLLOUT_TIE_MIN_CARDS_TO_COME, or one more than
   * the host's exact window when that is wider (SearchV2 passes max(13, endgame.maxCards + 1)), so exact values and the
   * decision at the window's edge are never re-decided by playouts (production's 12-card window: 13, unchanged).
   * `resetPolicy`: called before the playouts of every tie-break decision; SearchV2 clears the continuation policy's
   * PRIVATE solver memo there, so a decision's playouts never see what earlier decisions left in it (an in-window solve
   * that stops at its 40,000-state budget – a few per thousand – would otherwise depend on the process's history).
   */
  constructor(
    readonly cfg: RolloutTieBreakConfig,
    private readonly cr: CompactRules,
    private readonly policy: ContinuationPolicy,
    readonly minToCome: number = ROLLOUT_TIE_MIN_CARDS_TO_COME,
    private readonly resetPolicy: () => void = () => {},
  ) {
    validateRolloutTieBreak(cfg);
    if (!(Number.isInteger(minToCome) && minToCome >= ROLLOUT_TIE_MIN_CARDS_TO_COME)) throw new Error(`rollout tie-break: minToCome ${minToCome} < ${ROLLOUT_TIE_MIN_CARDS_TO_COME}`);
    const nc = cr.rules.columnCount;
    this.after = Array.from({ length: ROLLOUT_TIE_MAX_CANDIDATES }, () => createCompactState(nc));
    this.play = createCompactState(nc);
    this.pool = new Int32Array(Math.max(64, cr.deckSize));
  }

  /**
   * Given the root state (card already removed, so `s.n` = cards still to come; never modified), the card, the enumerated
   * root moves, their values and the index the search would play (`pick`, after the safety tie-break), returns the index
   * to play instead – or `pick` unchanged. `last` receives what happened.
   */
  decide(s: CompactState, r: number, moves: ArrayLike<number>, values: ArrayLike<number>, pick: number): number {
    this.last = null;
    if (moves.length <= 1 || s.n < this.minToCome) return pick;
    ROLLOUT_TIE_COUNTERS.pastGate++;
    const cand = this.cand;
    const c = rolloutTieCandidates(this.cr, s, r, moves, values, pick, this.cfg.gap, cand, this.minToCome);
    if (c < 2) return pick;
    ROLLOUT_TIE_COUNTERS.tried++;
    if (s.n > this.pool.length) throw new Error(`rollout tie-break: ${s.n} cards to come exceed the deck size ${this.pool.length}`);
    this.resetPolicy(); // the decision is a function of the position alone, whatever the process did before
    const { after, finalNow, terminal, sums, wins, finals } = this;
    // the position after each candidate move (a candidate that ends the game keeps its final score – cannot happen for a
    // non-busting move with cards to come, but the accounting stays correct)
    let pickJ = -1;
    for (let j = 0; j < c; j++) {
      const w = after[j]!;
      const m = moves[cand[j]!]!;
      copyCompact(s, w);
      compactApply(w, r, moveHold(m), moveTarget(m), this.cr);
      terminal[j] = STEP.gameOver ? 1 : 0;
      finalNow[j] = w.score;
      sums[j] = 0;
      wins[j] = 0;
      if (cand[j] === pick) pickJ = j;
    }
    const seed = rolloutSeed(s, r, this.cr.nr);
    const rng = createRng(seed); // the generator that shuffles the benchmark decks, seeded per position and card
    const N = this.cfg.rollouts;
    for (let t = 0; t < N; t++) {
      const n = this.sampleOrder(s, rng); // one continuation, shared by every candidate (paired)
      for (let j = 0; j < c; j++) {
        const f = terminal[j] ? finalNow[j]! : this.playOut(after[j]!, n);
        finals[j] = f;
        sums[j] += f;
      }
      ROLLOUT_TIE_COUNTERS.playouts += c;
      const fp = finals[pickJ]!;
      for (let j = 0; j < c; j++) if (j !== pickJ && finals[j]! > fp) wins[j]++;
    }
    // the higher mean wins; an exact tie keeps the search's pick, and among other exact ties the better search value
    let best = pickJ;
    for (let j = 0; j < c; j++) if (j !== pickJ && sums[j]! > sums[best]!) best = j;
    const chosen = cand[best]!;
    if (chosen !== pick) ROLLOUT_TIE_COUNTERS.changed++;
    this.last = {
      candidates: Array.from(cand.subarray(0, c)),
      means: Array.from(sums.subarray(0, c), (x) => x / N),
      winsVsPick: Array.from(wins.subarray(0, c)),
      pick,
      chosen,
      seed,
    };
    return chosen;
  }

  /** Fills `pool[0..n)` with the remaining cards of `s` in a uniformly random order (Fisher–Yates under `rng`). */
  private sampleOrder(s: CompactState, rng: () => number): number {
    const pool = this.pool;
    let n = 0;
    for (let r = 0; r < this.cr.nr; r++) for (let k = s.deck[r]!; k > 0; k--) pool[n++] = r;
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = t;
    }
    return n;
  }

  /**
   * Plays the first `n` cards of the pool out from `from` under the policy (exactly scripts/opponentRollout.ts's playOut:
   * the compact simulator, the perfect bonus included by compactApply) and returns the final score.
   */
  private playOut(from: CompactState, n: number): number {
    const w = this.play;
    const pool = this.pool;
    const cr = this.cr;
    copyCompact(from, w);
    let i = 0;
    while (i < n) {
      const r = pool[i++]!;
      w.deck[r]!--;
      w.n--;
      const m = this.policy(w, r);
      compactApply(w, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    ROLLOUT_TIE_COUNTERS.playoutCards += i;
    return w.score;
  }
}
