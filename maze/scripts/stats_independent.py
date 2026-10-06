"""Independent statistics from a re-simulated per-deck CSV (maze/scripts/verifyReplays.ts output).
Shares NO code with compare.ts: own percentile rule (nearest-rank and linear both shown), own bootstrap (Python
random.Random, its own seed), own deck-set hash check.
  python3 maze/scripts/stats_independent.py maze/results/final2/verify-resim.csv optimal optimal@m=maze-lin-v1c maze/decks/final2-5000.json
"""
import csv, hashlib, json, random, statistics as st, sys
path, a, b, deckfile = sys.argv[1:5]
rows = list(csv.DictReader(open(path)))
d = json.load(open(deckfile))
bad = [x['id'] for x in d['decks'] if hashlib.sha256(','.join(map(str, x['ranks'])).encode()).hexdigest() != x['sha256']]
seth = hashlib.sha256('\n'.join(x['sha256'] for x in d['decks']).encode()).hexdigest()
print(f"deck file: {len(d['decks'])} decks, per-deck hash mismatches {len(bad)}, set hash {'OK' if seth == d['setHash'] else 'MISMATCH'} {seth[:16]}…, duplicates {len(d['decks']) - len(set(x['sha256'] for x in d['decks']))}")
def col(e, k): return [int(r[f'{e}:{k}']) for r in rows]
def lin(xs, p):
    s = sorted(xs); i = (len(s) - 1) * p; lo = int(i); hi = min(lo + 1, len(s) - 1); return s[lo] + (s[hi] - s[lo]) * (i - lo)
n = len(rows)
for e in (a, b):
    sc = col(e, 'score')
    print(f"{e}: n {n} mean {sum(sc)/n:.2f} median {st.median(sc)} P10(linear) {lin(sc,.1):.0f} P10(nearest-rank) {sorted(sc)[int(0.1*n+0.999999)-1]} sd {st.stdev(sc):.1f} min {min(sc)} max {max(sc)} "
          f">=9000 {sum(x>=9000 for x in sc)/n*100:.2f}% <6000 {sum(x<6000 for x in sc)} ({sum(x<6000 for x in sc)/n*100:.2f}%) completed {sum(col(e,'completed'))/n*100:.2f}% perfect {sum(col(e,'perfect'))/n*100:.2f}% busts/game {sum(col(e,'busts'))/n:.3f} avoidable {sum(col(e,'avoidable'))} holds/game {sum(col(e,'holds'))/n:.3f}")
diff = [y - x for x, y in zip(col(a, 'score'), col(b, 'score'))]
m = sum(diff) / n
print(f"paired {b} − {a}: mean {m:.2f} median {st.median(diff)} sd {st.stdev(diff):.1f} se {st.stdev(diff)/n**.5:.2f} higher {sum(x>0 for x in diff)} tied {sum(x==0 for x in diff)} lower {sum(x<0 for x in diff)}")
rng = random.Random(20261006); B = 10000
bs = sorted(sum(diff[rng.randrange(n)] for _ in range(n)) / n for _ in range(B))
print(f"percentile bootstrap (B={B}, seed 20261006): 95% [{bs[int(.025*B)]:.1f}, {bs[int(.975*B)-1]:.1f}] · normal approx [{m-1.96*st.stdev(diff)/n**.5:.1f}, {m+1.96*st.stdev(diff)/n**.5:.1f}]")
