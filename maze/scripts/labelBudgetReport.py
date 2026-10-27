"""Estimate adaptive rollout budget from already-generated maze labels.

The full-K label is a noisy reference, NOT ground truth. This report only decides
whether a proposed early-stop rule deserves a new independent training run.
"""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path

import numpy as np

p = argparse.ArgumentParser()
p.add_argument('--data', type=Path, required=True, help='Directory of unit-*.jsonl.gz and .done.json')
p.add_argument('--pilot', type=int, nargs='+', default=[8,16])
p.add_argument('--threshold', type=float, nargs='+', default=[1,1.5,2,2.5,3])
p.add_argument('--out', type=Path, required=True)
a = p.parse_args()
files = sorted(a.data.glob('unit-*.jsonl.gz'))
if not files: p.error('No completed units')
totals = Counter()
rows = []
for f in files:
    done = f.with_name(f.name.replace('.jsonl.gz','.done.json'))
    if not done.is_file(): p.error(f'Incomplete unit: {f}')
    d = json.loads(done.read_text())
    totals['unitSeconds'] += d['seconds']
    totals['labelSeconds'] += d['msByLabel'].get('trunc-cv',0)/1000 + d['msByLabel'].get('rollout-cv',0)/1000
    with gzip.open(f,'rt') as h:
        for line in h:
            sample = json.loads(line)
            labels = [l for l in sample['labels'] if l['kind'] in ('trunc-cv','rollout-cv')]
            if not labels: continue
            z = np.asarray(labels[0]['returns'], dtype=float)
            if z.ndim != 2 or z.shape[0] < 2: continue
            full = int(np.argmax(z.mean(axis=1)))
            for n in a.pilot:
                if n >= z.shape[1] or n < 2: continue
                v = z[:,:n]
                mean = v.mean(axis=1)
                best, second = np.argsort(-mean)[:2]
                diff = v[best]-v[second]
                se = float(diff.std(ddof=1)/np.sqrt(n))
                rows.append((n,z.shape[1],int(best)==full,float(mean[best]-mean[second]),se))

result = {'units':len(files), 'labelSeconds':totals['labelSeconds'], 'unitSeconds':totals['unitSeconds'],
          'fullKIsNoisyReference':True,'pilots':[]}
for n in a.pilot:
    group = [r for r in rows if r[0]==n]
    if not group: continue
    entry = {'pilotK':n, 'decisions':len(group), 'pilotAgreementWithFullK':sum(r[2] for r in group)/len(group), 'thresholds':[]}
    for z in a.threshold:
        resolved = [r for r in group if r[3]>z*r[4]]
        saved = sum((r[1]-n) for r in resolved)
        total = sum(r[1] for r in group)
        entry['thresholds'].append({'z':z, 'resolved':len(resolved),
            'disagreedWithFullK':sum(not r[2] for r in resolved),
            'rolloutWorkSavedFraction':saved/total,
            'estimatedTotalTimeSavedFraction':saved/total*totals['labelSeconds']/totals['unitSeconds']})
    result['pilots'].append(entry)
a.out.parent.mkdir(parents=True,exist_ok=True)
a.out.write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result,indent=2))
