"""Summarize paired horizon probe; full K-future rollout is a noisy reference."""
import argparse
import json
from pathlib import Path

import numpy as np

p = argparse.ArgumentParser()
p.add_argument('probe', type=Path)
args = p.parse_args()
rows = [json.loads(line) for line in args.probe.read_text().splitlines() if line]
rng = np.random.default_rng(4901)

def result(h):
    regret, mismatch, err, seconds = [], [], [], []
    for x in rows:
        f = np.asarray(x['full']['means'])
        v = np.asarray(x[h]['means'])
        best = int(np.argmax(v))
        regret.append(float(np.max(f) - f[best]))
        mismatch.append(best != int(np.argmax(f)))
        # Center on action 0 to remove arbitrary per-position baseline.
        err.append(float(np.mean(np.abs((v-v[0])-(f-f[0])))))
        seconds.append(x[h]['ms']/1000)
    return np.asarray(regret), np.asarray(mismatch), np.asarray(err), np.asarray(seconds)

out = {'n': len(rows), 'K': rows[0]['K'] if rows else 0, 'note': 'Full rollout at K=16 is a noisy reference, not ground truth.'}
for h in ('h6', 'h12'):
    regret, mismatch, err, seconds = result(h)
    out[h] = {'move_mismatches': int(mismatch.sum()), 'reference_regret_mean': float(regret.mean()),
              'reference_regret_positive': [float(x) for x in regret if x > 0],
              'advantage_MAE': float(err.mean()), 'compute_seconds_sum': float(seconds.sum())}
full = np.asarray([x['full']['ms']/1000 for x in rows])
out['full_compute_seconds_sum'] = float(full.sum())
if rows:
    d = result('h6')[0]-result('h12')[0]
    boot = np.asarray([d[rng.integers(0,len(rows),len(rows))].mean() for _ in range(10000)])
    out['h12_regret_reduction_vs_h6'] = {'mean':float(d.mean()), 'bootstrap_95':np.quantile(boot,[.025,.975]).tolist()}
print(json.dumps(out,indent=2))
