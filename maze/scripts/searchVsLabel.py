"""How often is the SEARCH's choice (deep-search label stored with each sample) significantly worse than the best move
by the sample's precise label (trunc-cv / rollout-cv / exact)? By stage. Uses the CRN paired SE of each comparison.
  python3 maze/scripts/searchVsLabel.py maze/data/gen-v4
"""
import gzip, json, math, os, sys
from collections import defaultdict
st = defaultdict(lambda: [0, 0, 0.0, 0])  # n, sig-wrong, regret sum, choice != label-best
for d in sys.argv[1:]:
    for f in sorted(os.listdir(d)):
        if not f.endswith('.jsonl.gz'): continue
        for line in gzip.open(os.path.join(d, f), 'rt'):
            s = json.loads(line)
            L = {l['kind']: l for l in s['labels']}
            srch = L.get('search')
            lab = L.get('exact') or L.get('trunc-cv') or L.get('rollout-cv')
            if not srch or not lab: continue
            n = s['state']['n']; stage = 'early' if n >= 36 else 'mid' if n >= 24 else 'late' if n >= 12 else 'end'
            if 'values' in lab and lab['kind'] == 'exact':
                q = lab['values']; se = lambda i, j: 0.0
            else:
                R = lab['returns']; K = len(R[0]); q = [sum(r) / K for r in R]
                def se(i, j, R=R, K=K):
                    dd = [a - b for a, b in zip(R[i], R[j])]; m = sum(dd) / K
                    return math.sqrt(sum((x - m) ** 2 for x in dd) / (K - 1) / K)
            sv = srch['values']; c = max(range(len(sv)), key=lambda i: sv[i]); b = max(range(len(q)), key=lambda i: q[i])
            x = st[stage]; x[0] += 1; x[3] += c != b; x[2] += q[b] - q[c]
            if c != b and q[b] - q[c] > 2 * max(se(b, c), 1e-9): x[1] += 1
tot = [0, 0, 0.0, 0]
for k in ('early', 'mid', 'late', 'end'):
    x = st[k]; tot = [a + b for a, b in zip(tot, x)]
    if x[0]: print(f"{k:6} n {x[0]:5d}  search ≠ label-best {x[3]/x[0]*100:5.1f} %  significantly worse (2 SE) {x[1]/x[0]*100:5.1f} %  mean label regret {x[2]/x[0]:5.1f} (incl. selection noise)")
print(f"all    n {tot[0]:5d}  search ≠ label-best {tot[3]/tot[0]*100:5.1f} %  significantly worse {tot[1]/tot[0]*100:5.1f} %  mean regret {tot[2]/tot[0]:5.1f}")
