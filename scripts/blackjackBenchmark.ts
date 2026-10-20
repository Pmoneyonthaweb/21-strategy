/**
 * BLACKJACK ARENA – paired benchmark on seeded shoes.
 *
 *   npx tsx scripts/blackjackBenchmark.ts --games 100 --start 700000 --out sim-results/blackjack/smoke-100.json
 *   npx tsx scripts/blackjackBenchmark.ts --games 1000 --start 710000 --shards 8 --out sim-results/blackjack/final-1000.json
 *   npx tsx scripts/blackjackBenchmark.ts --games 1000 --start 710000 --shards 8 --duration 300 --out sim-results/blackjack/final-1000-clock300.json
 *
 * Three policies play the SAME shoes (paired seeds); every match is driven through the app's own reducer
 * (src/blackjack/match.ts), so a policy only ever sees the public MatchState – the shoe order is read in exactly one
 * place (the dealer loop in playMatch) and never handed to a policy.
 *
 *   basic    – rule-correct single-deck basic strategy (total-dependent for 3+ cards; two-card hands and pairs with the
 *              player's own cards removed), derived once from the fresh-deck composition by the engine itself; fixed
 *              minimum stake.
 *   counter  – the documented ace/ten-counter baseline: plays basic strategy; bets by a tier score from the game's
 *              visible counters and the two visible first cards (see counterBet).
 *   engine   – the full rank-aware engine: bet by expected chips over the unknown second card, play by exact
 *              enumeration on the remaining pool (interactive budgets, same code path as the app).
 *
 * Match ending (ASSUMED, the cut rule is unconfirmed): after a settled hand with ≤ cut undealt cards the match ends;
 * also when the bankroll drops under the minimum stake, or when the shoe has fewer than four cards. Time model
 * (ASSUMED): secondsPerCard per card entered + secondsPerDecision per bet/action; with --duration the match ends
 * after the hand during which the clock ran out. End penalty from the rules.
 *
 * Output: mean / median / p10 / p90 final score (bankroll − penalty), bankruptcy rate, penalty, hands, engine latency,
 * and paired differences vs the other policies with 95 % intervals (normal approximation on paired differences).
 * --shards N runs N child processes over disjoint seed ranges and merges them (records stay seed-ordered, so the
 * pairing is unchanged).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createRng, deriveSeed } from '../src/engine/cards';
import { ARENA_RULES, normaliseRules, type BlackjackRules } from '../src/blackjack/rules';
import { BJ_RANK_COUNT, GROUP_VALUE, groupCounts, groupOf, isTenValueIndex, fullShoe, type BjRankIndex } from '../src/blackjack/cards';
import { handTotal, isPair } from '../src/blackjack/hand';
import { applyEvent, cannotContinue, dealerNaturalAllowed, initialMatch, legalActions, type BjEvent, type BjEventInput, type MatchState } from '../src/blackjack/match';

import { evaluateBet, evaluateDecision, type Action, type BetResult } from '../src/blackjack/engine';
import { BET_BUDGET, DECISION_BUDGET, requestFor } from '../src/blackjack/recommend';
import { unseenAces, unseenTens, poolSize } from '../src/blackjack/count';

// -- args ---------------------------------------------------------------------------------------------------------
const arg = (name: string, dflt: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
};
const GAMES = Number(arg('games', '100'));
const START = Number(arg('start', '700000'));
const OUT = arg('out', '');
const DURATION = Number(arg('duration', '0')); // seconds; 0 = no clock
const SEC_CARD = Number(arg('secondsPerCard', '2.0'));
const SEC_DECISION = Number(arg('secondsPerDecision', '1.5'));
const CUT = Number(arg('cut', String(ARENA_RULES.lastHandWarningCards)));
const POLICIES = arg('policies', 'basic,counter,engine').split(',');
const SHARDS = Number(arg('shards', '1'));
const QUIET = process.argv.includes('--quiet');
const SEED_BASE = 2_000_003; // its own stream: never used by the four-column project

/** --rules key=value,key=value overrides of the ARENA profile (numbers, booleans and the enum strings), e.g. --rules naturalPayout=1,dealerPeek=none */
const RULES_ARG = arg('rules', '');
function parseRules(spec: string): BlackjackRules {
  const patch: Record<string, unknown> = {};
  for (const kv of spec.split(',').filter(Boolean)) {
    const [k, v] = kv.split('=') as [string, string];
    patch[k] = v === 'true' ? true : v === 'false' ? false : Number.isFinite(Number(v)) && v !== '' ? Number(v) : v;
  }
  return normaliseRules({ ...ARENA_RULES, ...patch });
}
const rules: BlackjackRules = parseRules(RULES_ARG);
const MIN_BET = Math.min(...rules.betOptions);
/** Score to beat for the "P(score > target)" column (the recorded opponent scored 5,100). */
const TARGET = Number(arg('target', '5100'));

// -- shoe -----------------------------------------------------------------------------------------------------------
function shoe(seed: number): BjRankIndex[] {
  const counts = fullShoe(rules.decks);
  const deck: BjRankIndex[] = [];
  for (let r = 0; r < BJ_RANK_COUNT; r++) for (let k = 0; k < counts[r]!; k++) deck.push(r);
  const rng = createRng(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = deck[i]!;
    deck[i] = deck[j]!;
    deck[j] = t;
  }
  return deck;
}

// -- policies ------------------------------------------------------------------------------------------------------
interface Policy {
  readonly name: string;
  bet(s: MatchState): number;
  act(s: MatchState): Action;
}

/** Single-deck basic strategy, derived by the engine from the fresh composition. Cached per (hand class, upcard). */
function buildBasicStrategy(): (s: MatchState) => Action {
  const cache = new Map<string, Action>();
  return (s) => {
    const r = s.round!;
    const h = r.hands[r.active]!;
    const t = handTotal(h.cards);
    const up = groupOf(r.up!);
    const legal = legalActions(s);
    const pair = h.cards.length === 2 && isPair(h.cards, false) && legal.includes('SPLIT');
    const two = h.cards.length === 2;
    const key = `${up}|${t.hard}|${h.cards.includes(0)}|${two ? h.cards.map(groupOf).sort().join('+') : '3+'}|${pair}|${h.split}|${legal.join(',')}`;
    let a = cache.get(key);
    if (a === undefined) {
      // the dealer's upcard and (two-card hands) the player's own cards removed from a fresh deck; 3+ card hands
      // are total-dependent (upcard removed only)
      const unseen = fullShoe(rules.decks);
      unseen[r.up!]!--;
      if (two) for (const c of h.cards) unseen[c]!--;
      const res = evaluateDecision({
        rules,
        groups: groupCounts(unseen),
        reserved: 1,
        dealerUp: up,
        peekApplied: rules.dealerPeek === 'peek',
        nodeBudget: 3_000_000,
        hand: { hard: t.hard, hasAce: h.cards.includes(0), ncards: h.cards.length, split: h.split },
        pairGroup: pair ? groupOf(h.cards[0]!) : null,
        queue: [],
        finished: [],
        extraUnits: 3,
      });
      const ordered = [...res.actions].filter((x) => legal.includes(x.action)).sort((x, y) => y.ev - x.ev);
      a = ordered[0]?.action ?? 'STAND';
      cache.set(key, a);
    }
    return legal.includes(a) ? a : legal.includes('HIT') && a !== 'STAND' ? 'HIT' : 'STAND';
  };
}

/**
 * The counter baseline's bet: a tier from the visible ace/ten density and the two visible first cards.
 *   density d = (unseen aces + unseen tens) / unseen pool   (fresh deck 20/52 = 0.385)
 *   tier = 0; d ≥ 0.43 → +1; d ≤ 0.34 → −1; your first card A or ten → +1; dealer A or ten → −1; dealer 4–6 → +1
 *   tier ≥ 2 → 500, tier = 1 → 350, else 200 (capped by the bankroll).
 */
function counterBet(s: MatchState): number {
  const r = s.round!;
  const d = (unseenAces(s.count) + unseenTens(s.count)) / poolSize(s.count);
  let tier = 0;
  if (d >= 0.43) tier++;
  if (d <= 0.34) tier--;
  const first = r.hands[0]!.cards[0]!;
  if (first === 0 || isTenValueIndex(first)) tier++;
  const up = r.up!;
  if (up === 0 || isTenValueIndex(up)) tier--;
  if (GROUP_VALUE[groupOf(up)]! >= 4 && GROUP_VALUE[groupOf(up)]! <= 6) tier++;
  const want = tier >= 2 ? 500 : tier === 1 ? 350 : 200;
  const legal = rules.betOptions.filter((b) => b <= s.bankroll);
  return legal.filter((b) => b <= want).pop() ?? legal[0] ?? MIN_BET;
}

const basicAct = buildBasicStrategy();
const latencies: Record<string, number[]> = {};
function timed<T>(bucket: string, f: () => T): T {
  const t0 = performance.now();
  const v = f();
  (latencies[bucket] ??= []).push(performance.now() - t0);
  return v;
}

/**
 * Engine evaluations are cached per shoe across the engine-based policies (same cards → same position; only the
 * bankroll differs, and it only matters through the affordable extra units, which are part of the key).
 */
const betCache = new Map<string, BetResult>();
const decisionCache = new Map<string, Action>();
function clearCaches(): void {
  betCache.clear();
  decisionCache.clear();
}

function engineBet(s: MatchState): BetResult {
  const req = requestFor(s, { decision: DECISION_BUDGET, bet: BET_BUDGET });
  if (req?.kind !== 'bet') throw new Error('bet request expected');
  const { bankroll: _b, ...rest } = req.input;
  void _b;
  const key = JSON.stringify(rest) + '|' + rules.betOptions.map((st) => (st <= s.bankroll ? Math.min(Math.floor((s.bankroll - st) / st), 3) : -1)).join(',');
  let res = betCache.get(key);
  if (!res) {
    res = timed('bet', () => evaluateBet(req.input));
    betCache.set(key, res);
  }
  return res;
}

function engineAct(s: MatchState): Action {
  const req = requestFor(s, { decision: DECISION_BUDGET, bet: BET_BUDGET });
  if (req?.kind !== 'decision') throw new Error('decision request expected');
  let a = decisionCache.get(req.signature);
  if (a === undefined) {
    a = timed('decision', () => evaluateDecision(req.input)).best;
    decisionCache.set(req.signature, a);
  }
  return a;
}

/** Hands the cut rule still allows after this one (≈ 6.5 cards per hand), at least 1. */
function handsLeft(s: MatchState): number {
  return Math.max(1, Math.round((s.count.undealt - CUT) / 6.5) + 1);
}

const POLICY: Record<string, Policy> = {
  basic: { name: 'basic', bet: (s) => rules.betOptions.filter((b) => b <= s.bankroll)[0] ?? MIN_BET, act: basicAct },
  counter: { name: 'counter', bet: counterBet, act: basicAct },
  /** Expected chips of this hand (the app's default). */
  engine: { name: 'engine', bet: (s) => engineBet(s).best ?? MIN_BET, act: engineAct },
  /** Same, but never a stake whose doubled loss would leave less than the minimum bet (keeps every future hand playable). */
  floor: {
    name: 'floor',
    bet: (s) => {
      const res = engineBet(s);
      const ok = res.stakes.filter((x) => x.legal && s.bankroll - 2 * x.stake >= MIN_BET);
      if (ok.length === 0) return res.stakes.find((x) => x.legal)?.stake ?? MIN_BET;
      return ok.reduce((b, x) => (x.ev > b.ev + 1e-9 ? x : b), ok[0]!).stake;
    },
    act: engineAct,
  },
  /** Stake scaled to the edge: unit EV < 0 → 200, < 0.10 → 350, else 500. */
  prop: {
    name: 'prop',
    bet: (s) => {
      const u = engineBet(s).unitEv;
      const want = u < 0 ? 200 : u < 0.1 ? 350 : 500;
      return rules.betOptions.filter((b) => b <= s.bankroll && b <= want).pop() ?? rules.betOptions.filter((b) => b <= s.bankroll)[0] ?? MIN_BET;
    },
    act: engineAct,
  },
  /**
   * HEURISTIC target chaser (beat TARGET, not maximise chips): ahead of the target → minimum stake unless the hand is
   * strongly positive; behind → the smallest stake whose win closes the gap over the hands left, capped by the bankroll.
   */
  target: {
    name: 'target',
    bet: (s) => {
      const res = engineBet(s);
      const legal = rules.betOptions.filter((b) => b <= s.bankroll);
      if (legal.length === 0) return MIN_BET;
      const gap = TARGET - s.bankroll;
      if (gap <= 0) return res.unitEv > 0.25 ? (legal.find((b) => b >= 350) ?? legal[legal.length - 1]!) : legal[0]!;
      const need = gap / handsLeft(s);
      if (res.unitEv < -0.1) return legal[0]!;
      return legal.find((b) => b >= need) ?? legal[legal.length - 1]!;
    },
    act: engineAct,
  },
};

// -- one match ------------------------------------------------------------------------------------------------------
interface GameRecord {
  readonly seed: number;
  readonly policy: string;
  readonly hands: number;
  readonly bankroll: number;
  readonly penalty: number;
  readonly score: number;
  readonly undealt: number;
  readonly bankrupt: boolean;
  readonly timeUp: boolean;
  readonly seconds: number;
  readonly incompleteRefund: number;
  /** Final score above TARGET. */
  readonly beat: boolean;
}

function playMatch(seed: number, policy: Policy): GameRecord {
  const deck = shoe(seed);
  let pos = 0;
  const draw = (): BjRankIndex => {
    if (pos >= deck.length) throw new Error('shoe overrun');
    return deck[pos++]!;
  };
  let s = initialMatch(rules, 0);
  const E = (e: BjEventInput): BjEvent => ({ ...e, at: null }) as BjEvent;
  let seconds = 0;
  let timeUp = false;
  const apply = (e: BjEvent) => {
    s = applyEvent(s, e);
  };
  for (;;) {
    if (cannotContinue(s) !== null && s.history.length > 0) break;
    if (s.count.undealt < 4) break;
    // initial deal: player 1, dealer up, player 2 (face down), hole (face down)
    const p1 = draw();
    const up = draw();
    const p2 = draw();
    const hole = draw();
    apply(E({ type: 'UPCARD', rank: up }));
    apply(E({ type: 'FIRST_CARD', rank: p1 }));
    seconds += 2 * SEC_CARD;
    apply(E({ type: 'BET', stake: policy.bet(s) }));
    seconds += SEC_DECISION;
    apply(E({ type: 'SECOND_CARD', rank: p2 }));
    seconds += SEC_CARD;
    // the dealer's check (peek rule, dealer shows A / ten): a natural is declared, "no natural" is implicit
    if (dealerNaturalAllowed(s) && handTotal([up, hole]).total === 21) {
      apply(E({ type: 'PEEK', natural: true }));
      apply(E({ type: 'HOLE_CARD', rank: hole }));
      seconds += SEC_CARD;
    }
    while (s.phase === 'action' || s.phase === 'card') {
      if (s.phase === 'action') {
        apply(E({ type: 'ACTION', action: policy.act(s) }));
        seconds += SEC_DECISION;
      } else {
        apply(E({ type: 'CARD', rank: draw() }));
        seconds += SEC_CARD;
      }
    }
    if (s.phase === 'hole') {
      apply(E({ type: 'HOLE_CARD', rank: hole }));
      seconds += SEC_CARD;
    }
    while (s.phase === 'dealer') {
      apply(E({ type: 'DEALER_CARD', rank: draw() }));
      seconds += SEC_CARD;
    }
    if (s.phase !== 'settled') throw new Error(`unexpected phase ${s.phase}`);
    if (DURATION > 0 && seconds >= DURATION) {
      timeUp = true;
      break;
    }
    if (s.count.undealt <= CUT) break; // the game's last-hand indicator (assumed cut rule)
    if (cannotContinue(s) !== null) break;
    apply(E({ type: 'NEXT_HAND' }));
  }
  apply(E({ type: 'FINISH' }));
  const end = s.end!;
  return { seed, policy: policy.name, hands: s.history.length, bankroll: end.bankroll, penalty: end.penalty, score: end.score, undealt: end.undealt, bankrupt: end.bankroll < MIN_BET, timeUp, seconds, incompleteRefund: end.incompleteHandRefund, beat: end.score > TARGET };
}

// -- statistics -----------------------------------------------------------------------------------------------------
function stats(xs: number[]) {
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(n - 1, 1));
  const sorted = [...xs].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(n - 1, Math.floor(p * n))]!;
  return { n, mean, sd, se: sd / Math.sqrt(n), median: q(0.5), p10: q(0.1), p90: q(0.9), min: sorted[0]!, max: sorted[n - 1]! };
}

function report(records: GameRecord[], wall: number, lat: Record<string, number[]>): { lines: string[]; summary: Record<string, unknown>; paired: Record<string, unknown>; latency: Record<string, unknown> } {
  const summary: Record<string, unknown> = {};
  const lines: string[] = [];
  lines.push(`Blackjack Arena benchmark · ${GAMES} shoes (seeds ${START}…${START + GAMES - 1}, base ${SEED_BASE}) · cut ${CUT} · time model ${SEC_CARD}s/card + ${SEC_DECISION}s/decision${DURATION > 0 ? ` · clock ${DURATION}s` : ' · no clock'}${RULES_ARG ? ` · rules ${RULES_ARG}` : ''} · target ${TARGET} · ${wall.toFixed(0)} s wall${SHARDS > 1 ? ` (${SHARDS} processes)` : ''}`);
  lines.push('');
  lines.push(`| policy | mean score ± 95% | median | p10 | p90 | bankrupt | P(score > ${TARGET}) | mean penalty | hands/match | mean seconds | time-up |`);
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  const byPolicy: Record<string, GameRecord[]> = {};
  for (const r of records) (byPolicy[r.policy] ??= []).push(r);
  for (const p of POLICIES) {
    const rs = byPolicy[p]!;
    const sc = stats(rs.map((r) => r.score));
    const pen = stats(rs.map((r) => r.penalty));
    const hands = stats(rs.map((r) => r.hands));
    const secs = stats(rs.map((r) => r.seconds));
    const bankrupt = rs.filter((r) => r.bankrupt).length / rs.length;
    const timeUp = rs.filter((r) => r.timeUp).length / rs.length;
    const beat = rs.filter((r) => r.beat).length / rs.length;
    const beatSe = Math.sqrt((beat * (1 - beat)) / rs.length);
    summary[p] = { score: sc, penalty: pen, hands, seconds: secs, bankrupt, timeUp, beat, beatSe };
    lines.push(`| ${p} | ${sc.mean.toFixed(0)} ± ${(1.96 * sc.se).toFixed(0)} | ${sc.median} | ${sc.p10} | ${sc.p90} | ${(bankrupt * 100).toFixed(1)}% | ${(beat * 100).toFixed(1)}% ± ${(196 * beatSe).toFixed(1)} | ${pen.mean.toFixed(0)} | ${hands.mean.toFixed(1)} | ${secs.mean.toFixed(0)} | ${(timeUp * 100).toFixed(1)}% |`);
  }
  lines.push('');
  lines.push('Paired differences (same shoes):');
  const paired: Record<string, unknown> = {};
  for (const a of POLICIES) {
    for (const b of POLICIES) {
      if (POLICIES.indexOf(a) <= POLICIES.indexOf(b)) continue;
      const d = byPolicy[a]!.map((r, i) => r.score - byPolicy[b]![i]!.score);
      const st = stats(d);
      const wins = d.filter((x) => x > 0).length;
      const losses = d.filter((x) => x < 0).length;
      paired[`${a}-${b}`] = { ...st, wins, losses, ties: d.length - wins - losses };
      lines.push(`  ${a} − ${b}: ${st.mean >= 0 ? '+' : ''}${st.mean.toFixed(1)} (95 % ${(st.mean - 1.96 * st.se).toFixed(1)} … ${(st.mean + 1.96 * st.se).toFixed(1)}) · wins ${wins} / losses ${losses} / ties ${d.length - wins - losses}`);
    }
  }
  lines.push('');
  const latency: Record<string, unknown> = {};
  for (const [k, xs] of Object.entries(lat)) {
    if (xs.length === 0) continue;
    const st = stats(xs);
    latency[k] = st;
    lines.push(`Engine latency ${k}: n=${st.n} mean ${st.mean.toFixed(1)} ms · p50 ${st.median.toFixed(1)} · p90 ${st.p90.toFixed(1)} · max ${st.max.toFixed(0)} ms`);
  }
  lines.push('');
  lines.push('Caveats: single-hand expected-chips objective; cut rule, clock, penalty and incomplete-hand settlement are assumptions; no opponent model – a score is not a win probability and says nothing about cash results.');
  return { lines, summary, paired, latency };
}

// -- run ------------------------------------------------------------------------------------------------------------
/**
 * Child processes over chunks of CHUNK games, SHARDS at a time. A chunk whose output file already exists and parses
 * is reused (a crashed or interrupted run resumes where it was); a chunk whose child fails is retried twice.
 */
const CHUNK = Number(arg('chunk', '25'));
type ShardDoc = { records: GameRecord[]; latenciesRaw: Record<string, number[]> };

function readShard(path: string, games: number): ShardDoc | null {
  try {
    const doc = JSON.parse(readFileSync(path, 'utf8')) as ShardDoc;
    return Array.isArray(doc.records) && doc.records.length === games * POLICIES.length ? doc : null;
  } catch {
    return null;
  }
}

async function runShards(): Promise<{ records: GameRecord[]; latencies: Record<string, number[]> }> {
  const require = createRequire(import.meta.url);
  const tsxCli = require.resolve('tsx/cli');
  const script = fileURLToPath(import.meta.url);
  const chunks: { k: number; start: number; games: number; out: string }[] = [];
  for (let k = 0, start = START; start < START + GAMES; k++, start += CHUNK) {
    chunks.push({ k, start, games: Math.min(CHUNK, START + GAMES - start), out: `${OUT || 'sim-results/blackjack/tmp'}.shard${k}.json` });
  }
  const results: (ShardDoc | null)[] = chunks.map((c) => readShard(c.out, c.games));
  const pending = chunks.filter((c) => results[c.k] === null);
  const t0 = performance.now();
  let done = chunks.length - pending.length;
  const runOne = (c: (typeof chunks)[number]): Promise<void> =>
    new Promise((resolve) => {
      const args = [tsxCli, script, '--games', String(c.games), '--start', String(c.start), '--out', c.out, '--shards', '1', '--quiet', '--duration', String(DURATION), '--secondsPerCard', String(SEC_CARD), '--secondsPerDecision', String(SEC_DECISION), '--cut', String(CUT), '--policies', POLICIES.join(','), '--target', String(TARGET), ...(RULES_ARG ? ['--rules', RULES_ARG] : [])];
      const child = spawn(process.execPath, ['--max-old-space-size=3072', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
      child.on('exit', (code) => {
        results[c.k] = code === 0 ? readShard(c.out, c.games) : null;
        if (results[c.k] === null) process.stderr.write(`  chunk ${c.k} (${c.start}+${c.games}) failed with ${code}\n`);
        else process.stderr.write(`  chunk ${c.k} done · ${++done}/${chunks.length} · ${((performance.now() - t0) / 1000).toFixed(0)} s\n`);
        resolve();
      });
    });
  for (let attempt = 0; attempt < 3; attempt++) {
    const todo = chunks.filter((c) => results[c.k] === null);
    if (todo.length === 0) break;
    if (attempt > 0) process.stderr.write(`  retry ${attempt}: ${todo.length} chunk(s)\n`);
    let next = 0;
    const workers = Array.from({ length: Math.min(SHARDS, todo.length) }, async () => {
      while (next < todo.length) await runOne(todo[next++]!);
    });
    await Promise.all(workers);
  }
  const missing = chunks.filter((c) => results[c.k] === null);
  if (missing.length > 0) throw new Error(`chunks still missing after retries: ${missing.map((c) => c.k).join(', ')}`);
  const records = results.flatMap((p) => p!.records);
  const merged: Record<string, number[]> = {};
  for (const p of results) for (const [k, xs] of Object.entries(p!.latenciesRaw)) (merged[k] ??= []).push(...xs);
  return { records, latencies: merged };
}

async function main(): Promise<void> {
  const t0 = performance.now();
  let records: GameRecord[];
  let lat: Record<string, number[]>;
  if (SHARDS > 1) {
    ({ records, latencies: lat } = await runShards());
  } else {
    records = [];
    for (let i = 0; i < GAMES; i++) {
      const seed = deriveSeed(SEED_BASE, START + i);
      clearCaches();
      for (const p of POLICIES) records.push(playMatch(seed, POLICY[p]!));
      if (!QUIET && (i + 1) % 25 === 0) process.stderr.write(`  ${i + 1}/${GAMES} games · ${((performance.now() - t0) / 1000).toFixed(0)} s\n`);
    }
    lat = latencies;
  }
  const wall = (performance.now() - t0) / 1000;
  const rep = report(records, wall, lat);
  if (!QUIET) console.log(rep.lines.join('\n'));
  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    const doc = { games: GAMES, start: START, seedBase: SEED_BASE, cut: CUT, timeModel: { secondsPerCard: SEC_CARD, secondsPerDecision: SEC_DECISION, duration: DURATION }, rules, wallSeconds: wall, summary: rep.summary, paired: rep.paired, latency: rep.latency, report: rep.lines.join('\n'), records, latenciesRaw: QUIET ? lat : undefined };
    writeFileSync(OUT, JSON.stringify(doc, null, QUIET ? 0 : 1));
    if (!QUIET) console.log(`\nwritten ${OUT}`);
  }
}

void main();
