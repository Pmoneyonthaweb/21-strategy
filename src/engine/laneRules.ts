/**
 * PHASE 14 RESEARCH – DETERMINISTIC ROOT RULES ("lane rules") from the opponent study's decision catalogue.
 *
 * The recorded opponent beats production on identical decks; the paired causal rollouts (sim-results/opponent/rollout-v*.json)
 * say where: he treats a LOW FOUR-CARD LANE as an asset (class A), TAKES an offered score at streak 0 when the alternative
 * build is dead or redundant (class B), parks a non-scoring ten on an empty lane / a low total rather than making a 15–17
 * (class C), and never covers a lone Ace (class D). Each class is written here as a deterministic RE-RANKING of the root
 * moves the search already enumerated and valued: a rule may only move the decision to another enumerated, NON-BUSTING
 * move, only with ≥ 13 cards still to come after the current card (never inside the 12-card exact-endgame window – the
 * exact solver's objective is untouched), and optionally only when the rule's move is within `margin` points of the
 * search's best value. Off (`laneRules` undefined / empty) the decision is bit-identical to production.
 *
 * Applied in ONE place – SearchV2.pickBest – which every root decision that completed at least depth 1 goes through:
 * the simulation (chooseForSimulation), the background pre-search consumer and the live input path (recommendMoveV2,
 * with or without a pre-search). The only root choice made elsewhere is chooseBySearch's depth-0 fallback (a one-ply
 * greedy for a node budget too small for depth 1 – never reached with the production budgets), which skips
 * production's own safety tie-break as well. The values the rules re-rank are whatever that path produced (search or
 * one-ply); the exact solver's values never reach them, because its window (≤ 12 cards) lies below the gate.
 *
 * MEASURED OUTCOME (phase 14 – sim-results/opponent/p14-rules-match-*.json, p14-rules-screen-200.json against
 * base-screen-200.json, p14-rules-tune-100.json): on HIS five decks `rules=abcd` reproduces 10 of his 11 clearly-better
 * decisions and 235 of his 260 moves (production: 0 and 221) and keeps production's move at the five positions where
 * production is clearly better – but every threshold below was set on those same five games, so that is in-sample.
 * On 200 FRESH paired decks (VALIDATION 490,000–490,199) every variant scores at or below production: rules=abcd
 * −104.5 ± 67 points/game, rules=a −65 ± 47, rules=ab:300 −5 ± 41 (the 100-deck tuning run on 495,000–495,099:
 * ab −2 ± 56, abcd −38 ± 110). The rules therefore stay an OPT-IN RESEARCH TOOL – the "play like the opponent"
 * engine, reproducible with `optimal@rules=…` – and no production configuration sets them.
 *
 * Grammar of the spec string ("abcd", "ab", "a13b:300", …): letters enable classes –
 *   a  = A1 (build the four-card lane) + A2 (keep the lone four-card lane at streak 0) + A3 (keep two-card seeds low);
 *        digits right after the letter select sub-rules ("a1", "a23");
 *   b  = B  (cash-first at streak 0 when the alternative build is dead or redundant);
 *   c  = C  (home of a non-scoring ten: empty lane > total ≤ 14 > two-card 15–17);
 *   d  = D1 (never cover a lone Ace while another lane takes the card safely) + D2 (do not cash A+T at streak 0 while
 *        tens are dense and the ten has a safe non-scoring home); "d1" / "d2" select one;
 *   ":<Z>" = override only when the rule's move is within Z points of the best root value (default: unlimited).
 */
import { F_BUST, F_CLEARS, F_T5, F_T521, RANK_STRIDE } from './columnTable';
import { TEN } from './cards';
import { compactApply, copyCompact, createCompactState, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';

/** Cards that must still be to come AFTER the current card for any rule to apply (the exact window ends at 12). */
export const LANE_RULES_MIN_CARDS_TO_COME = 13;

export type LaneRuleId = 'a1' | 'a2' | 'a3' | 'b' | 'c' | 'd1' | 'd2';
export const LANE_RULE_IDS: readonly LaneRuleId[] = ['a1', 'a2', 'a3', 'b', 'c', 'd1', 'd2'];

export interface LaneRuleSet {
  readonly enabled: Readonly<Record<LaneRuleId, boolean>>;
  /** Override only when the rule's move is within this many points of the best root value. */
  readonly margin: number;
}

/**
 * Per-thread telemetry (like SEARCH_COUNTERS), touched only by `applyLaneRules`, i.e. only by a searcher with rules
 * configured: how often each rule changed a decision, how often a rule's move was rejected by the margin, how many
 * root decisions passed the gate (`pastGate`: > 1 move and ≥ 13 cards to come), and the rule that fired at the last
 * decision the rules looked at (`lastFired`, cleared at the start of every call – a caller that skips pickBest, e.g.
 * a single-move root, must clear it itself before reading it). Consumers report DIFFERENCES of snapshots (simulator,
 * opponentMatch), so several engines in one process cannot pollute each other's numbers.
 */
export const LANE_RULE_COUNTERS = { a1: 0, a2: 0, a3: 0, b: 0, c: 0, d1: 0, d2: 0, blockedByMargin: 0, pastGate: 0, lastFired: '' as '' | LaneRuleId };

export function laneRuleCounterSnapshot(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of LANE_RULE_IDS) out[id] = LANE_RULE_COUNTERS[id];
  out.blockedByMargin = LANE_RULE_COUNTERS.blockedByMargin;
  out.pastGate = LANE_RULE_COUNTERS.pastGate;
  return out;
}

/** Parses a spec string; '' / undefined = no rules (null). Throws on anything it does not understand. */
export function parseLaneRules(spec: string | undefined): LaneRuleSet | null {
  if (spec === undefined || spec === '') return null;
  const colon = spec.indexOf(':');
  const letters = colon >= 0 ? spec.slice(0, colon) : spec;
  const z = colon >= 0 ? spec.slice(colon + 1) : undefined;
  let margin = Infinity;
  if (z !== undefined) {
    if (z !== 'inf') {
      if (!/^\d+(\.\d+)?$/.test(z) || !(Number(z) > 0)) throw new Error(`Bad lane-rule margin "${z}" in "${spec}" (want a number > 0 or "inf")`);
      margin = Number(z);
    }
  }
  const enabled: Record<LaneRuleId, boolean> = { a1: false, a2: false, a3: false, b: false, c: false, d1: false, d2: false };
  let any = false;
  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i]!;
    let digits = '';
    while (i + 1 < letters.length && letters[i + 1]! >= '0' && letters[i + 1]! <= '9') digits += letters[++i];
    const pick = (ids: LaneRuleId[]) => {
      const chosen = digits === '' ? ids : digits.split('').map((d) => `${ch}${d}` as LaneRuleId);
      for (const id of chosen) {
        if (!ids.includes(id)) throw new Error(`Unknown lane rule "${id}" in "${spec}" (${ids.join(', ')})`);
        enabled[id] = true;
        any = true;
      }
    };
    if (ch === 'a') pick(['a1', 'a2', 'a3']);
    else if (ch === 'b') pick(['b']);
    else if (ch === 'c') pick(['c']);
    else if (ch === 'd') pick(['d1', 'd2']);
    else throw new Error(`Unknown lane-rule class "${ch}" in "${spec}" (a, b, c, d; optional ":<margin>")`);
  }
  if (!any) return null;
  return { enabled, margin };
}

/** What one root move does, as the rules see it. */
interface MoveInfo {
  hold: number;
  target: number;
  /** Code of the target lane before the card (0 = empty, also for "STAY h → play h"). */
  before: number;
  /** Code of the target lane after the card (0 when it cleared / scored). */
  after: number;
  bust: boolean;
  scored: boolean;
  points: number;
  flags: number;
  /** Share of the remaining deck that busts / scores the target lane next card (0 when the lane is empty after the move). */
  b: number;
  pScore: number;
}

/** Module-level scratch (64 = the root move buffer's capacity); a worker thread loads its own copy of the module. */
const INFO: MoveInfo[] = Array.from({ length: 64 }, () => ({ hold: -1, target: 0, before: 0, after: 0, bust: false, scored: false, points: 0, flags: 0, b: 0, pScore: 0 }));
let scratch: CompactState | null = null;

/**
 * The single entry point: given the root state (card already removed from the deck, so `s.n` = cards still to come),
 * the card, the enumerated root moves, their values and the index the search would play, returns the index to play
 * instead (or `best` unchanged). Reads only the root state, the column table and the remaining-deck counts.
 */
export function applyLaneRules(rs: LaneRuleSet, cr: CompactRules, s: CompactState, r: number, moves: ArrayLike<number>, values: ArrayLike<number>, best: number): number {
  LANE_RULE_COUNTERS.lastFired = '';
  const k = moves.length;
  if (k <= 1 || s.n < LANE_RULES_MIN_CARDS_TO_COME) return best;
  LANE_RULE_COUNTERS.pastGate++;
  const T = cr.table;
  const n = s.n;
  const deck = s.deck;
  if (!scratch || scratch.cols.length !== s.cols.length) scratch = createCompactState(s.cols.length);
  const w = scratch;

  const laneB = (code: number): number => {
    if (code === 0) return 0;
    let bust = 0;
    for (let r2 = 0; r2 < cr.nr; r2++) if (T.flags[code * RANK_STRIDE + r2]! & F_BUST) bust += deck[r2]!;
    return bust / n;
  };
  const laneP = (code: number): number => {
    if (code === 0) return 0;
    let score = 0;
    for (let r2 = 0; r2 < cr.nr; r2++) {
      const f = T.flags[code * RANK_STRIDE + r2]!;
      if (!(f & F_BUST) && f & F_CLEARS) score += deck[r2]!;
    }
    return score / n;
  };
  /** A lane that scores on a ten: a hard 11 (no Ace counted as 11) or a lone Ace. */
  const isTenCatcher = (code: number): boolean => code !== 0 && ((T.hard[code] === 11 && T.soft[code] === 0) || (T.count[code] === 1 && T.soft[code] === 1));

  // 1. what every move does
  let anyScoring = false;
  let emptyMove = -1;
  for (let i = 0; i < k; i++) {
    const m = moves[i]!;
    const info = INFO[i]!;
    info.hold = moveHold(m);
    info.target = moveTarget(m);
    info.before = info.hold === info.target ? 0 : s.cols[info.target]!;
    copyCompact(s, w);
    compactApply(w, r, info.hold, info.target, cr);
    info.after = w.cols[info.target]!;
    info.bust = STEP.bust;
    info.scored = STEP.scored;
    info.points = STEP.points;
    info.flags = STEP.flags;
    info.b = info.bust ? 1 : laneB(info.after);
    info.pScore = info.bust ? 0 : laneP(info.after);
    if (info.scored && !info.bust) anyScoring = true;
    if (info.hold < 0 && info.before === 0 && !info.bust && emptyMove < 0) emptyMove = i;
  }
  const bi = INFO[best]!;
  const plainOnto = (i: number) => INFO[i]!.hold < 0 && !INFO[i]!.bust;
  const argmaxValue = (pred: (i: number) => boolean): number => {
    let pick = -1;
    for (let i = 0; i < k; i++) if (pred(i) && (pick < 0 || values[i]! > values[pick]!)) pick = i;
    return pick;
  };

  let fired: LaneRuleId | '' = '';
  let choice = -1;
  const e = rs.enabled;

  // A1 – build the four-card lane. No score offered; a placement makes a 4-card lane with pScore ≥ 0.60 → play it unless
  // the search's placement is an empty lane (left to search); else pScore ≥ 0.25 and the search's placement makes a lane
  // that busts on ≥ 85 % of the deck → play the four-card build. Only a plain placement onto a non-empty lane is overridden.
  if (e.a1 && !anyScoring && bi.hold < 0 && bi.before !== 0) {
    let b4 = -1;
    for (let i = 0; i < k; i++) {
      const info = INFO[i]!;
      if (!plainOnto(i) || info.before === 0 || T.count[info.before] !== 3 || T.count[info.after] !== 4) continue;
      if (b4 < 0 || info.pScore > INFO[b4]!.pScore || (info.pScore === INFO[b4]!.pScore && values[i]! > values[b4]!)) b4 = i;
    }
    if (b4 >= 0 && b4 !== best) {
      const p4 = INFO[b4]!.pScore;
      if (p4 >= 0.6 || (p4 >= 0.25 && bi.b >= 0.85)) {
        fired = 'a1';
        choice = b4;
      }
    }
  }

  // A2 – keep the lone four-card lane at streak 0: the search cashes the only 4-card lane for a plain five-card hand
  // (800, not a five-card 21), the lane scores on ≥ 55 % of the deck and the card has a home that cannot bust next
  // card → keep the lane; the home that creates a scoring out (most outs first), else the lowest resulting hard total.
  if (!fired && e.a2 && s.streak === 0 && bi.hold < 0 && bi.scored && !bi.bust && T.count[bi.before] === 4 && bi.flags & F_T5 && !(bi.flags & F_T521)) {
    let fourLanes = 0;
    for (let c = 0; c < s.cols.length; c++) if (T.count[s.cols[c]!] === 4) fourLanes++;
    if (fourLanes === 1 && laneP(bi.before) >= 0.55) {
      let home = -1;
      for (let i = 0; i < k; i++) {
        const info = INFO[i]!;
        if (i === best || !plainOnto(i) || info.target === bi.target || info.b !== 0) continue;
        if (home < 0) {
          home = i;
          continue;
        }
        const h = INFO[home]!;
        const better =
          info.pScore > 0 !== h.pScore > 0
            ? info.pScore > 0
            : info.pScore > 0
              ? info.pScore > h.pScore || (info.pScore === h.pScore && (T.hard[info.after]! < T.hard[h.after]! || (T.hard[info.after] === T.hard[h.after] && values[i]! > values[home]!)))
              : T.hard[info.after]! < T.hard[h.after]! || (T.hard[info.after] === T.hard[h.after] && values[i]! > values[home]!);
        if (better) home = i;
      }
      if (home >= 0) {
        fired = 'a2';
        choice = home;
      }
    }
  }

  // A3 – keep two-card seeds low: no score offered, a 5–9 arrives, the search puts it on a two-card seed (no Ace, hard
  // ≤ 8) making a 3-card total ≥ 13, and another lane takes it busting on ≤ 50 % of the deck → the best such lane.
  if (!fired && e.a3 && !anyScoring && r >= 4 && r <= 8 && bi.hold < 0 && bi.before !== 0 && T.count[bi.before] === 2 && T.soft[bi.before] === 0 && T.hard[bi.before]! <= 8 && T.hard[bi.before]! + r + 1 >= 13) {
    const alt = argmaxValue((i) => i !== best && plainOnto(i) && INFO[i]!.target !== bi.target && INFO[i]!.b <= 0.5);
    if (alt >= 0) {
      fired = 'a3';
      choice = alt;
    }
  }

  // B – cash-first at streak 0 when the alternative build is dead or redundant: a score is offered (not the cash of a
  // 4-card lane – rule A2's domain – and not A+T on a lone Ace – rule D's), the search's move does not score and builds
  // (a) a lane that busts on ≥ 45 % of the deck or a 4-card lane of hard total ≥ 17, or (b) a ten-catcher while another
  // ten-catcher already stands (and tens are left) → the highest-scoring placement.
  if (!fired && e.b && s.streak === 0 && !bi.scored) {
    const offered = (i: number) => plainOnto(i) && INFO[i]!.scored && T.count[INFO[i]!.before] !== 4 && !(T.count[INFO[i]!.before] === 1 && T.soft[INFO[i]!.before] === 1);
    let cash = -1;
    for (let i = 0; i < k; i++) if (offered(i) && (cash < 0 || INFO[i]!.points > INFO[cash]!.points || (INFO[i]!.points === INFO[cash]!.points && values[i]! > values[cash]!))) cash = i;
    if (cash >= 0) {
      const dead = bi.b >= 0.45 || (T.count[bi.after] === 4 && T.hard[bi.after]! >= 17);
      let redundant = false;
      if (!dead && deck[TEN]! > 0 && isTenCatcher(bi.after)) {
        copyCompact(s, w);
        compactApply(w, r, bi.hold, bi.target, cr);
        for (let c = 0; c < w.cols.length; c++) if (c !== bi.target && isTenCatcher(w.cols[c]!)) redundant = true;
      }
      if (dead || redundant) {
        fired = 'b';
        choice = cash;
      }
    }
  }

  // C – home of a non-scoring ten: no score offered, the search makes a two-card 15–17 → the empty lane if one exists,
  // else the best non-empty home with a resulting hard total ≤ 14. (Nothing is said about T-T = 20 or a STAY.)
  if (!fired && e.c && r === TEN && !anyScoring && bi.hold < 0 && bi.before !== 0 && T.count[bi.after] === 2 && T.hard[bi.after]! >= 15 && T.hard[bi.after]! <= 17) {
    if (emptyMove >= 0) {
      fired = 'c';
      choice = emptyMove;
    } else {
      const low = argmaxValue((i) => i !== best && plainOnto(i) && INFO[i]!.before !== 0 && T.hard[INFO[i]!.after]! <= 14);
      if (low >= 0) {
        fired = 'c';
        choice = low;
      }
    }
  }

  // D1 – never cover a lone Ace with a non-ten while another lane takes the card without any bust risk next card.
  if (!fired && e.d1 && r !== TEN && bi.hold < 0 && T.count[bi.before] === 1 && T.soft[bi.before] === 1 && !bi.scored) {
    const alt = argmaxValue((i) => i !== best && plainOnto(i) && INFO[i]!.target !== bi.target && INFO[i]!.b === 0);
    if (alt >= 0) {
      fired = 'd1';
      choice = alt;
    }
  }

  // D2 – the lone Ace at streak 0 with ≥ 16 cards to come and tens ≥ 30 % of the deck: do not cash A+T when the ten
  // has a non-scoring home that busts on ≤ 65 % of the deck; when another lane also scores the ten, the search decides.
  if (!fired && e.d2 && r === TEN && s.streak === 0 && n >= 16 && deck[TEN]! / n >= 0.3 && bi.hold < 0 && bi.scored && T.count[bi.before] === 1 && T.soft[bi.before] === 1) {
    let otherScore = false;
    for (let i = 0; i < k; i++) if (i !== best && INFO[i]!.scored && !INFO[i]!.bust) otherScore = true;
    if (!otherScore) {
      const home = argmaxValue((i) => i !== best && plainOnto(i) && !INFO[i]!.scored && INFO[i]!.target !== bi.target && INFO[i]!.b <= 0.65);
      if (home >= 0) {
        fired = 'd2';
        choice = home;
      }
    }
  }

  if (!fired || choice < 0 || choice === best || INFO[choice]!.bust) return best;
  let top = values[0]!;
  for (let i = 1; i < k; i++) if (values[i]! > top) top = values[i]!;
  if (top - values[choice]! > rs.margin) {
    LANE_RULE_COUNTERS.blockedByMargin++;
    return best;
  }
  LANE_RULE_COUNTERS[fired]++;
  LANE_RULE_COUNTERS.lastFired = fired;
  return choice;
}
