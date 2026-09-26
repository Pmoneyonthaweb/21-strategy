#!/usr/bin/env python3
"""
THE DREAM GAME – exact integer programme (scipy.optimize.milp = HiGHS).

Question: if you could choose the ORDER of all 52 cards AND every placement, what is the highest score the rules allow?

Model (every real game maps to a feasible point of value ≥ its score, so the optimum is an UPPER BOUND; the witness
built by `npx tsx scripts/dreamDeck.ts witness` replays through both engines to prove it is attained):

  x_g  ∈ Z≥0   how many times clear group g is used (a clear group = the multiset a lane holds when it clears;
               enumerated from the column table by scripts/dreamDeck.ts `groups`)
  d_h  ∈ Z≥0   how many "dump" lanes hold non-clearing content h (cards stranded at the end of the game or thrown away
               by a STAY – nothing else can hold an unscored card in a bust-free game)
  b_k  ∈ Z≥0   deliberate busts of bust group k (variant d only: a non-clearing content plus the card that busts it)
  S    ∈ {0..2} STAYs used;  Σ_h d_h ≤ 4 + S  (≤ 4 lanes at the end, each STAY empties one more lane)
  per rank r:  Σ_g n_{g,r} x_g + Σ_h n_{h,r} d_h + Σ_k n_{k,r} b_k = deck_r      (every card is scored, dumped or busted)
  clears c = Σ_g x_g = 4·k4 + 3·r3 + 2·r2 + r1,  r1 + r2 + r3 ≤ 1 (binary)
               (a streak can never exceed 4: every clear empties a lane and one card never clears an empty lane; the
               chain bonus 0/250/750/1750 is superadditive, so c clears earn at most 1750·⌊c/4⌋ + bonus(c mod 4))
  objective    Σ_g base_g x_g + 1750·k4 + 750·r3 + 250·r2 + 1000·p        (p = 1 iff no bust: the Perfect bonus)

Variants: (a) the real game (≤ 2 STAYs), (b) no STAY, (c) every card must score (check: 15,400), (d) deliberate busts
allowed (≤ 2, Perfect forfeited), (d*) relaxation: ANY cards may vanish for free and no Perfect – an upper bound for
every game with at least one bust, including a 3rd bust that ends the game, (e) no five-card hands at all, (f) the best
game with the maximum number of five-card 21s, plus a sweep over every forced number of five-card 21s and the 2nd/3rd
best distinct STRUCTURES (multiset of group kinds) for (a).

  python3 scripts/dreamDeck.py [--groups FILE] [--out sim-results/dream/dream-deck.json] [--ranks 3] [--no-write]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import time
from typing import Any

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS = ['BJ', '21x3', '21x4', '777', '5', '521']
RANK_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T']


def load_groups(path: str | None) -> dict[str, Any]:
    if path:
        with open(path, encoding='utf8') as f:
            return json.load(f)
    cmd = ['npx', 'tsx', 'scripts/dreamDeck.ts', 'groups']
    out = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=True, shell=(os.name == 'nt'))
    return json.loads(out.stdout)


class Model:
    """A tiny MILP builder on top of scipy.optimize.milp (maximisation)."""

    def __init__(self) -> None:
        self.names: list[str] = []
        self.lb: list[float] = []
        self.ub: list[float] = []
        self.integer: list[bool] = []
        self.obj: list[float] = []
        self.rows: list[tuple[dict[int, float], float, float]] = []

    def var(self, name: str, lb: float = 0, ub: float = np.inf, obj: float = 0.0, integer: bool = True) -> int:
        self.names.append(name)
        self.lb.append(lb)
        self.ub.append(ub)
        self.integer.append(integer)
        self.obj.append(obj)
        return len(self.names) - 1

    def row(self, coefs: dict[int, float], lo: float, hi: float) -> None:
        self.rows.append((coefs, lo, hi))

    def eq(self, coefs: dict[int, float], value: float) -> None:
        self.row(coefs, value, value)

    def le(self, coefs: dict[int, float], value: float) -> None:
        self.row(coefs, -np.inf, value)

    def fix(self, i: int, value: float) -> None:
        self.lb[i] = value
        self.ub[i] = value

    def solve(self, time_limit: float = 600.0) -> tuple[Any, np.ndarray | None, float]:
        n = len(self.names)
        A = np.zeros((len(self.rows), n))
        lo = np.zeros(len(self.rows))
        hi = np.zeros(len(self.rows))
        for i, (coefs, l, h) in enumerate(self.rows):
            for j, v in coefs.items():
                A[i, j] += v
            lo[i] = l
            hi[i] = h
        c = -np.array(self.obj, dtype=float)  # milp minimises
        t0 = time.perf_counter()
        res = milp(
            c,
            constraints=LinearConstraint(A, lo, hi),
            integrality=np.array(self.integer, dtype=int),
            bounds=Bounds(np.array(self.lb, dtype=float), np.array(self.ub, dtype=float)),
            options={'disp': False, 'time_limit': time_limit, 'mip_rel_gap': 0.0},
        )
        ms = (time.perf_counter() - t0) * 1000
        x = None if res.x is None else np.round(res.x).astype(int)
        return res, x, ms


def chain_bonus(length: int, table: list[int]) -> int:
    return sum(table[min(i, len(table)) - 1] for i in range(2, length + 1))


class Dream:
    def __init__(self, e: dict[str, Any]) -> None:
        self.e = e
        self.deck: list[int] = e['deck']
        self.rules = e['rules']
        self.groups = e['groups']
        self.lanes = e['laneContents']
        self.busts = e['bustGroups']
        self.lanes_max = self.rules['columnCount']
        self.max_stays = self.rules['maxHolds']
        self.max_busts = self.rules['maxLives'] - 1  # the 3rd bust ends the game
        self.table = self.rules['streakBonusTable']
        self.bonus = {L: chain_bonus(L, self.table) for L in range(1, self.lanes_max + 1)}

    # ---- model -------------------------------------------------------------------------------------------------
    def build(self, *, stays: int | None = None, all_score: bool = False, busts: bool = False, free_dumps: bool = False,
              perfect: bool | None = None, forbid_kinds: tuple[str, ...] = (), force_kind_count: dict[str, int] | None = None,
              force_kind_sum: tuple[tuple[str, ...], int] | None = None, force_clears: int | None = None,
              structure_cuts: list[dict[str, int]] | None = None) -> tuple[Model, dict[str, Any]]:
        m = Model()
        deck = self.deck
        R = len(deck)
        ub_of = lambda counts: min(deck[r] // counts[r] for r in range(R) if counts[r] > 0)
        X = [m.var(f'x[{g["label"]}]', 0, ub_of(g['counts']), g['base']) for g in self.groups]
        D = [m.var(f'd[{h["label"]}]', 0, 0 if all_score else ub_of(h['counts'])) for h in self.lanes]
        B = [m.var(f'b[{k["label"]}]', 0, ub_of(k['counts']) if busts else 0) for k in self.busts]
        U = [m.var(f'u[{RANK_NAMES[r]}]', 0, deck[r] if free_dumps else 0) for r in range(R)]  # relaxation only
        S = m.var('S', 0, 0 if all_score else (self.max_stays if stays is None else stays))
        K4 = m.var('k4', 0, 18 // 4, self.bonus[4])
        R3 = m.var('r3', 0, 1, self.bonus[3])
        R2 = m.var('r2', 0, 1, self.bonus[2])
        R1 = m.var('r1', 0, 1, self.bonus[1])
        P = m.var('p', 0, 1, self.rules['perfectDeckBonus'])
        if perfect is None:
            perfect = not (busts or free_dumps)
        if perfect:
            m.fix(P, 1)
        if free_dumps:
            m.fix(P, 0)
        # every card is scored, dumped or busted
        for r in range(R):
            coefs: dict[int, float] = {}
            for i, g in enumerate(self.groups):
                if g['counts'][r]:
                    coefs[X[i]] = g['counts'][r]
            for i, h in enumerate(self.lanes):
                if h['counts'][r]:
                    coefs[D[i]] = h['counts'][r]
            for i, k in enumerate(self.busts):
                if k['counts'][r]:
                    coefs[B[i]] = k['counts'][r]
            coefs[U[r]] = 1
            m.eq(coefs, deck[r])
        # dump lanes ≤ 4 + STAYs
        m.le({**{d: 1 for d in D}, S: -1}, self.lanes_max)
        # clears = 4 k4 + 3 r3 + 2 r2 + r1, one remainder at most
        m.eq({**{x: 1 for x in X}, K4: -4, R3: -3, R2: -2, R1: -1}, 0)
        m.le({R1: 1, R2: 1, R3: 1}, 1)
        # busts: at most 2, and the Perfect bonus only without a bust (B + 2p ≤ 2)
        if busts:
            m.le({**{b: 1 for b in B}, P: self.max_busts}, self.max_busts)
        # kind counts (for forbidding / forcing / structure cuts)
        kind_sum = {k: {X[i]: 1 for i, g in enumerate(self.groups) if g['kind'] == k} for k in KINDS}
        for k in forbid_kinds:
            for v in kind_sum[k]:
                m.fix(v, 0)
        if force_kind_count:
            for k, n in force_kind_count.items():
                m.eq(dict(kind_sum[k]), n)
        if force_kind_sum:
            kinds, n = force_kind_sum
            m.eq({x: 1 for k in kinds for x in kind_sum[k]}, n)
        if force_clears is not None:
            m.eq({x: 1 for x in X}, force_clears)
        Y: dict[str, list[int]] = {}
        if structure_cuts:
            for k in KINDS:
                size = min(g['size'] for g in self.groups if g['kind'] == k)
                top = min(18, 52 // size)
                Y[k] = [m.var(f'y[{k}={n}]', 0, 1) for n in range(top + 1)]
                m.eq({y: 1 for y in Y[k]}, 1)
                m.eq({**{y: n for n, y in enumerate(Y[k])}, **{v: -1 for v in kind_sum[k]}}, 0)
            for cut in structure_cuts:
                m.le({Y[k][cut[k]]: 1 for k in KINDS if cut[k] < len(Y[k])}, len(KINDS) - 1)
        return m, {'X': X, 'D': D, 'B': B, 'U': U, 'S': S, 'K4': K4, 'R3': R3, 'R2': R2, 'R1': R1, 'P': P}

    def decode(self, m: Model, v: dict[str, Any], res: Any, x: np.ndarray | None, ms: float, objective: str = 'score') -> dict[str, Any]:
        if x is None or res.status != 0:
            return {'status': res.message, 'solveTimeMs': round(ms, 1), 'score': None}
        groups = [{'key': g['key'], 'label': g['label'], 'kind': g['kind'], 'base': g['base'], 'hard': g['hard'], 'soft': g['soft'], 'count': int(x[v['X'][i]])}
                  for i, g in enumerate(self.groups) if x[v['X'][i]] > 0]
        dumps = [{'key': h['key'], 'label': h['label'], 'size': h['size'], 'hard': h['hard'], 'count': int(x[v['D'][i]])}
                 for i, h in enumerate(self.lanes) if x[v['D'][i]] > 0]
        busts = [{'key': k['key'], 'label': k['label'], 'size': k['size'], 'hard': k['hard'], 'count': int(x[v['B'][i]])}
                 for i, k in enumerate(self.busts) if x[v['B'][i]] > 0]
        free = {RANK_NAMES[r]: int(x[v['U'][r]]) for r in range(len(self.deck)) if x[v['U'][r]] > 0}
        clears = sum(g['count'] for g in groups)
        k4, r3, r2, r1 = (int(x[v[k]]) for k in ('K4', 'R3', 'R2', 'R1'))
        streak = self.bonus[4] * k4 + self.bonus[3] * r3 + self.bonus[2] * r2 + self.bonus[1] * r1
        base = sum(g['base'] * g['count'] for g in groups)
        perfect = self.rules['perfectDeckBonus'] * int(x[v['P']])
        structure = {k: sum(g['count'] for g in groups if g['kind'] == k) for k in KINDS}
        per_rank = [0] * len(self.deck)
        for it, src in ((groups, self.groups), (dumps, self.lanes), (busts, self.busts)):
            by = {s['key']: s for s in src}
            for e in it:
                for r, c in enumerate(by[e['key']]['counts']):
                    per_rank[r] += c * e['count']
        for r in range(len(self.deck)):
            per_rank[r] += int(x[v['U'][r]])
        score = base + streak + perfect
        if objective == 'score':
            assert score == int(round(-res.fun)), (score, -res.fun)
        stays_needed = max(0, sum(d['count'] for d in dumps) - self.lanes_max)
        return {
            'status': 'optimal',
            'objective': objective,
            'objectiveValue': int(round(-res.fun)),
            'score': score,
            'basePoints': base,
            'streakBonus': streak,
            'perfectBonus': perfect,
            'clears': clears,
            'chains': {'fours': k4, 'remainder': 3 * r3 + 2 * r2 + r1},
            'stays': stays_needed,
            'staysAllowed': int(m.ub[v['S']]),
            'dumpLanes': sum(d['count'] for d in dumps),
            'dumpedCards': sum(d['count'] * d['size'] for d in dumps),
            'dumpedPips': sum(d['count'] * d['hard'] for d in dumps),
            'bustCount': sum(b['count'] for b in busts),
            'bustedCards': sum(b['count'] * b['size'] for b in busts),
            'freeDumps': free,
            'structure': structure,
            'groups': groups,
            'dumps': dumps,
            'busts': busts,
            'perRank': per_rank,
            'solveTimeMs': round(ms, 1),
            'mipGap': float(getattr(res, 'mip_gap', 0.0) or 0.0),
            'mipNodes': int(getattr(res, 'mip_node_count', 0) or 0),
            'dualBound': -float(getattr(res, 'mip_dual_bound', res.fun) if getattr(res, 'mip_dual_bound', None) is not None else res.fun),
            'variables': len(m.names),
            'constraints': len(m.rows),
        }

    def run(self, objective: str = 'score', **kw: Any) -> dict[str, Any]:
        m, v = self.build(**kw)
        if objective != 'score':
            kinds = ('5', '521') if objective == 'fives' else tuple(KINDS)
            for i in range(len(m.obj)):
                m.obj[i] = 0
            for i, g in enumerate(self.groups):
                if g['kind'] in kinds:
                    m.obj[v['X'][i]] = 1
        res, x, ms = m.solve()
        sol = self.decode(m, v, res, x, ms, objective)
        return sol


def describe(sol: dict[str, Any]) -> str:
    if sol.get('score') is None:
        return f"  no solution: {sol.get('status')}"
    s = sol['structure']
    parts = [f"{n}× {k}" for k, n in s.items() if n]
    dumps = ', '.join(f"{d['count']}× [{d['label']}]" for d in sol['dumps']) or '—'
    busts = ', '.join(f"{b['count']}× [{b['label']}]" for b in sol['busts']) or '—'
    free = ', '.join(f"{n}× {r}" for r, n in sol['freeDumps'].items()) or '—'
    return (f"  score {sol['score']:,} = base {sol['basePoints']:,} + streak {sol['streakBonus']:,} + perfect {sol['perfectBonus']:,}"
            f" · {sol['clears']} clears ({sol['chains']['fours']} chains of 4 + remainder {sol['chains']['remainder']})"
            f" · structure {', '.join(parts)}\n  dump lanes {sol['dumpLanes']} ({sol['dumpedCards']} cards, {sol['dumpedPips']} pips): {dumps}"
            f" · STAYs needed {sol['stays']} (allowed {sol['staysAllowed']}) · busts {busts} · vanished {free}\n  solve {sol['solveTimeMs']} ms, {sol['variables']} vars, {sol['constraints']} rows, gap {sol['mipGap']}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--groups', help='JSON written by `npx tsx scripts/dreamDeck.ts groups --out FILE` (default: run it)')
    ap.add_argument('--out', default=os.path.join('sim-results', 'dream', 'dream-deck.json'))
    ap.add_argument('--ranks', type=int, default=3, help='how many distinct best structures to list for variant (a)')
    ap.add_argument('--no-write', action='store_true')
    ap.add_argument('--quick', action='store_true', help='variants a–f and the sweep only (no structure ranks, no extra facts) – used by the test')
    args = ap.parse_args()

    t_all = time.perf_counter()
    e = load_groups(args.groups)
    dream = Dream(e)
    print(f"clear groups {len(dream.groups)}, non-clearing lane contents {len(dream.lanes)}, bust groups {len(dream.busts)}; "
          f"deck {dream.deck} ({sum(dream.deck)} cards, {sum(c * (r + 1) for r, c in enumerate(dream.deck))} hard pips)")

    variants: dict[str, dict[str, Any]] = {}

    def record(vid: str, name: str, desc: str, sol: dict[str, Any], real_game: bool = True) -> None:
        variants[vid] = {'name': name, 'description': desc, 'realGame': real_game, 'solution': sol}
        print(f"\n[{vid}] {name}\n{describe(sol)}")

    record('a', 'the real game (≤ 2 STAYs, no bust)', 'Any 52-card order, any placements, the real rules.', dream.run())
    record('b', 'no STAY', 'As (a) but the two STAYs may not be used.', dream.run(stays=0))
    record('c', 'every card must score', 'No card may be stranded, thrown away or busted (the phase-11 full clearance; must give 15,400).', dream.run(all_score=True))
    record('d', 'deliberate busts allowed (≤ 2)', 'A bust throws away a non-clearing lane content plus the busting card and forfeits the 1,000 Perfect bonus.', dream.run(busts=True))
    record('d*', 'relaxation: any cards vanish for free, no Perfect', 'Upper bound for EVERY game with at least one bust (including a 3rd bust that ends the game and discards the rest of the deck).', dream.run(free_dumps=True, busts=True, stays=None), real_game=False)
    record('e', 'no five-card hands', 'Only 21s (2, 3 or 4 cards) and 7-7-7.', dream.run(forbid_kinds=('5', '521')))

    # (f) the maximum number of five-card 21s, then the best score with it; plus the sweep
    sweep: list[dict[str, Any]] = []
    best_f = None
    for f in range(0, 6):
        sol = dream.run(force_kind_count={'521': f})
        if sol.get('score') is None:
            break
        sweep.append({'fiveCard21s': f, 'score': sol['score'], 'clears': sol['clears'], 'basePoints': sol['basePoints'], 'streakBonus': sol['streakBonus'],
                      'structure': sol['structure'], 'dumpedCards': sol['dumpedCards'], 'solveTimeMs': sol['solveTimeMs']})
        best_f = sol
    record('f', f"maximum number of five-card 21s ({sweep[-1]['fiveCard21s']})", 'The best game that contains as many five-card 21s as the deck allows.', best_f)  # type: ignore[arg-type]
    print('\nfive-card-21 sweep (best score for each forced number of five-card 21s):')
    for row in sweep:
        print(f"  {row['fiveCard21s']} five-card 21s → {row['score']:,} ({row['clears']} clears, base {row['basePoints']:,}, streak {row['streakBonus']:,}, {row['dumpedCards']} dumped) [{row['solveTimeMs']} ms]")

    # 2nd / 3rd best distinct structures for (a)
    ranks: list[dict[str, Any]] = []
    cuts: list[dict[str, int]] = []
    for i in range(0 if args.quick else args.ranks):
        sol = dream.run(structure_cuts=cuts)
        if sol.get('score') is None:
            break
        ranks.append({'rank': i + 1, **sol})
        cuts.append(sol['structure'])
    print('\nbest distinct structures (variant a):')
    for r in ranks:
        s = ', '.join(f"{n}× {k}" for k, n in r['structure'].items() if n)
        print(f"  #{r['rank']}: {r['score']:,} · {r['clears']} clears · {s} · dumped {r['dumpedCards']} cards in {r['dumpLanes']} lanes · STAYs needed {r['stays']} [{r['solveTimeMs']} ms]")

    # extra exact facts for the report (each one is its own ILP)
    extras: dict[str, dict[str, Any]] = {}

    def extra(key: str, name: str, sol: dict[str, Any]) -> None:
        extras[key] = {'name': name, **sol}
        if sol.get('score') is None:
            print(f"  {name}: {sol.get('status')} [{sol['solveTimeMs']} ms]")
        else:
            st = ', '.join(f"{n}× {k}" for k, n in sol['structure'].items() if n)
            print(f"  {name}: {sol['score']:,} · {sol['clears']} clears · {st} · dumped {sol['dumpedCards']} · objective value {sol['objectiveValue']} [{sol['solveTimeMs']} ms]")

    print('\nextra facts:' if not args.quick else '\n(--quick: extra facts skipped)')
    if not args.quick:
      extra('clears19', '19 clears in the real game (expected infeasible)', dream.run(force_clears=19))
      extra('maxClearsFreeDumps', 'maximum clears when any card may vanish (objective = clears)', dream.run(objective='clears', free_dumps=True, busts=True))
      extra('no777', 'best game without 7-7-7', dream.run(forbid_kinds=('777',)))
      extra('noBJ', 'best game without the 2-card A+T', dream.run(forbid_kinds=('BJ',)))
      extra('no21x4', 'best game without a 4-card 21', dream.run(forbid_kinds=('21x4',)))
      extra('only3card21s', 'best game with only 3-card hands (3-card 21s and 7-7-7)', dream.run(forbid_kinds=('BJ', '21x4', '5', '521')))
      flat = Dream(e)
      flat.bonus = {L: 0 for L in flat.bonus}
      extra('noStreakRule', 'best game if the streak paid nothing (rule variant)', flat.run())
      extra('fiveCard21x5FreeDumps', '5 five-card 21s when any card may vanish (feasibility of the hands alone)', dream.run(force_kind_count={'521': 5}, free_dumps=True, busts=True))
      extra('fiveCard21x5', '5 five-card 21s in the real game', dream.run(force_kind_count={'521': 5}))
      mx = dream.run(objective='fives')
      extra('maxFiveCardHands', 'maximum five-card hands of any kind in the real game (objective = five-card hands)', mx)
      if mx.get('score') is not None:
          extra('bestWithMaxFiveCardHands', f"best game with {mx['objectiveValue']} five-card hands of any kind", dream.run(force_kind_sum=(('5', '521'), mx['objectiveValue'])))
      extra('fiveHandsAnyKindX5', '5 five-card hands of any kind in the real game', dream.run(force_kind_sum=(('5', '521'), 5)))
      extra('fiveHandsAnyKindX5Busts2', '5 five-card hands of any kind with up to 2 deliberate busts', dream.run(force_kind_sum=(('5', '521'), 5), busts=True))
      extra('fiveHandsAnyKindX5FreeDumps', '5 five-card hands of any kind when any card may vanish (only a game ended by a 3rd bust can do that)', dream.run(force_kind_sum=(('5', '521'), 5), free_dumps=True, busts=True))

    total_ms = (time.perf_counter() - t_all) * 1000
    out = {
        'generated': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
        'question': 'Highest score when the 52-card order and every placement are chosen freely (exact ILP + replayed witness).',
        'method': 'scipy.optimize.milp (HiGHS) over clear groups / non-clearing lane contents / bust groups enumerated from the column table by scripts/dreamDeck.ts groups',
        'deck': dream.deck,
        'rules': dream.rules,
        'chainBonus': {str(L): b for L, b in dream.bonus.items()},
        'counts': {'clearGroups': len(dream.groups), 'laneContents': len(dream.lanes), 'bustGroups': len(dream.busts)},
        'optimum': variants['a']['solution']['score'],
        'variants': variants,
        'fiveCard21Sweep': sweep,
        'structureRanks': ranks,
        'extras': extras,
        'totalSolveTimeMs': round(total_ms, 1),
        'python': sys.version.split()[0],
        'scipy': __import__('scipy').__version__,
    }
    print(f"\nall ILPs solved in {total_ms:.0f} ms total")
    if not args.no_write:
        path = os.path.join(ROOT, args.out) if not os.path.isabs(args.out) else args.out
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w', encoding='utf8') as f:
            json.dump(out, f, indent=1)
        print(f"written {path}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
