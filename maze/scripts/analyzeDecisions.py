"""Analyse a decision study (maze/scripts/decisionStudy.ts): per stratum, the expected value of the NEW engine's move
minus the OLD engine's at the first divergence (CRN, luck-corrected rollouts or exact), weighted back to the population
of first divergences; implied per-game first-step contribution; the rank of each engine's move among all permitted
actions; positions where either engine's move is significantly (2 SE) worse.
  python3 maze/scripts/analyzeDecisions.py maze/data/decisions-v1 [games_in_sets]
"""
import glob, json, math, sys
d = sys.argv[1]; games = int(sys.argv[2]) if len(sys.argv) > 2 else 6000
sel = json.load(open(f'{d}/selection.json'))
P = [json.loads(l) for f in sorted(glob.glob(f'{d}/positions-*.jsonl')) for l in open(f) if l.strip()]
pop = sel['byStratum']; N = sum(pop.values())
print(f"{len(P)} positions studied of {N} first divergences in {games} games ({sel['old']} → {sel['new']})")
tot_mean = 0; tot_var = 0
for s in ('early', 'mid', 'late', 'end'):
    Q = [p for p in P if p['stratum'] == s]
    if not Q: continue
    diffs = [p['label']['diff'] for p in Q]
    m = sum(diffs) / len(Q)
    # SE of a stratum mean: between-position spread (includes each position's own sampling noise)
    se = math.sqrt(sum((x - m) ** 2 for x in diffs) / max(1, len(Q) - 1) / len(Q))
    sigNew = sum(1 for p in Q if p['label']['diff'] < -2 * p['label']['se'] and p['label']['se'] > 0 or (p['label']['se'] == 0 and p['label']['diff'] < 0))
    sigOld = sum(1 for p in Q if p['label']['diff'] > 2 * p['label']['se'] and p['label']['se'] > 0 or (p['label']['se'] == 0 and p['label']['diff'] > 0))
    w = pop[s] / N; tot_mean += w * m; tot_var += (w * se) ** 2
    kinds = {}
    for p in Q: kinds[p['label']['kind']] = kinds.get(p['label']['kind'], 0) + 1
    meanK = sum(p['label'].get('K', 0) for p in Q) / len(Q)
    print(f"{s:6} share {w*100:5.1f} %  n {len(Q):3d}  E[new − old] {m:+6.1f} ± {1.96*se:5.1f}  new sig. worse {sigNew:2d} · old sig. worse {sigOld:2d}  labels {kinds} mean K {meanK:.0f}")
print(f"population-weighted E[new − old] per first divergence {tot_mean:+.1f} ± {1.96*math.sqrt(tot_var):.1f} (95 %)")
print(f"× {N}/{games} divergences per game = first-divergence contribution {tot_mean*N/games:+.1f} ± {1.96*math.sqrt(tot_var)*N/games:.1f} points per game (later disagreements not included)")
# ranks among all permitted actions (batch-1 values only: every action on the same K0 futures)
rk = {'old': [], 'new': []}
for p in P:
    v = p['label']['values']
    order = sorted(range(len(v)), key=lambda i: -v[i])
    for who, mv in (('old', p['oldMove']), ('new', p['newMove'])):
        rk[who].append(order.index(p['moves'].index(mv)) + 1)
for who in ('old', 'new'):
    r = rk[who]; print(f"{who}: rank of its move among permitted actions – mean {sum(r)/len(r):.2f}, best in {sum(1 for x in r if x == 1)}/{len(r)} (actions per position mean {sum(len(p['moves']) for p in P)/len(P):.1f})")
