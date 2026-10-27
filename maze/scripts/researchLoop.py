"""Resumable paired development experiments. Never promotes a live model.

Example (from repo root):
  python maze/scripts/researchLoop.py --candidate 'optimal@m=maze-lin-v2a' \
    --start 8620001 --games 100 --out ../maze-loop
Repeat the exact command after interruption; completed shards are reused.
"""
import argparse
import csv
import json
import os
from pathlib import Path
import subprocess

import numpy as np

p = argparse.ArgumentParser()
p.add_argument('--baseline', default='optimal@m=maze-lin-v1c')
p.add_argument('--candidate', required=True)
p.add_argument('--seed', type=int, default=2_000_001)
p.add_argument('--start', type=int, required=True)
p.add_argument('--games', type=int, required=True)
p.add_argument('--shard', type=int, default=50)
p.add_argument('--threads', type=int, default=4)
p.add_argument('--out', type=Path, required=True)
a = p.parse_args()
assert a.baseline != a.candidate and a.games > 0 and a.shard > 0 and a.threads > 0
if a.seed != 2_000_001 or a.start < 8_620_001:
    p.error('Use the development seed and new indices >= 8,620,001; reserved final decks stay untouched')
root = a.out.resolve()
root.mkdir(parents=True, exist_ok=True)
manifest = dict(baseline=a.baseline, candidate=a.candidate, seed=a.seed, start=a.start,
                games=a.games, shard=a.shard, threads=a.threads)
mf = root / 'manifest.json'
if mf.exists():
    if json.loads(mf.read_text()) != manifest: p.error('Output has a different frozen experiment')
else:
    # One reservation ledger per parent. A new experiment cannot accidentally reuse a prior range.
    ledger = root.parent / 'maze-development-ranges.json'
    old = json.loads(ledger.read_text()) if ledger.exists() else []
    end = a.start + a.games
    for entry in old:
        if a.start < entry['end'] and entry['start'] < end:
            p.error(f'Deck range overlaps {entry}')
    old.append(dict(start=a.start, end=end, output=str(root), seed=a.seed))
    tmp = ledger.with_suffix('.tmp')
    tmp.write_text(json.dumps(old, indent=2) + '\n'); os.replace(tmp, ledger)
    mf.write_text(json.dumps(manifest, indent=2) + '\n')

decks = root / 'decks.json'
if not decks.exists():
    subprocess.run(['node', '--import', 'tsx', 'maze/scripts/generateRange.ts',
                    str(a.seed), str(a.start), str(a.games), str(decks)], check=True)
baseline, candidate = [], []
for offset in range(0, a.games, a.shard):
    n = min(a.shard, a.games - offset)
    shard = root / f'shard-{offset:06d}.json'
    replay = root / f'replays-{offset:06d}'
    if not shard.exists():
        # A killed shard may leave a partial replay; the benchmark rewrites it on completion.
        subprocess.run(['node', '--import', 'tsx', 'scripts/pairedBenchmark.ts',
            '--engines', f'{a.baseline},{a.candidate}', '--set', 'validation',
            '--start', str(a.start+offset), '--games', str(n), '--threads', str(a.threads),
            '--out', str(shard), '--replays', str(replay)], check=True)
    x = json.loads(shard.read_text())
    assert x['seed'] == a.seed and x['startIndex'] == a.start+offset and x['games'] == n
    assert x['rulesVersion'] == 'r130489e2' and x['threads'] == a.threads
    assert [e['name'] for e in x['engines']] == [a.baseline, a.candidate]
    assert all(e['search']['nodeBudget'] == 8000 and e['search']['endgame']['maxCards'] == 12 for e in x['engines'])
    assert len(x['engines'][0]['scores']) == len(x['engines'][1]['scores']) == n
    baseline.extend(x['engines'][0]['scores']); candidate.extend(x['engines'][1]['scores'])

subprocess.run(['node', '--import', 'tsx', 'maze/scripts/verifyReplays.ts',
    '--decks', str(decks), '--start', str(a.start), '--replays', str(root),
    '--engines', f'{a.baseline},{a.candidate}', '--out', str(root/'verified.csv')], check=True)
b = np.array(baseline); c = np.array(candidate); d = c-b
with (root/'verified.csv').open() as f:
    rows = list(csv.DictReader(f))
assert len(rows) == a.games
for key, scores in ((a.baseline,b),(a.candidate,c)):
    assert all(int(row[f'{key}:score']) == int(score) for row,score in zip(rows,scores))
perfect_b = np.array([int(row[f'{a.baseline}:perfect']) for row in rows])
perfect_c = np.array([int(row[f'{a.candidate}:perfect']) for row in rows])
avoidable = sum(int(row[f'{a.candidate}:avoidable']) for row in rows)
rng = np.random.default_rng(a.start)
low_delta = (c<6000).astype(int)-(b<6000).astype(int)
perfect_delta = perfect_c-perfect_b
boot = [[],[],[]]
for _ in range(20):
    indices = rng.integers(0, a.games, size=(500,a.games))
    for samples, values in zip(boot,(d,low_delta,perfect_delta)):
        samples.extend(values[indices].mean(axis=1))
ci = lambda samples: list(map(float,np.quantile(samples,[.025,.975])))
result = dict(**manifest, baselineMean=float(b.mean()), candidateMean=float(c.mean()),
              pairedGain=float(d.mean()), ci95=ci(boot[0]),
              wins=int((d>0).sum()), ties=int((d==0).sum()), losses=int((d<0).sum()),
              baselineP10=float(np.percentile(b,10)), candidateP10=float(np.percentile(c,10)),
              baselineBelow6000=int((b<6000).sum()), candidateBelow6000=int((c<6000).sum()),
              lowRateDifference=float(low_delta.mean()), lowRateCi95=ci(boot[1]),
              baselinePerfect=float(perfect_b.mean()), candidatePerfect=float(perfect_c.mean()),
              perfectDifference=float(perfect_delta.mean()), perfectCi95=ci(boot[2]),
              candidateAvoidableBusts=avoidable,
              status='development only; full independent confirmation and live latency still required')
result['screenPass'] = (result['ci95'][0] > 0 and avoidable == 0
    and result['candidateP10'] >= result['baselineP10']-100
    and result['lowRateCi95'][1] <= .005
    and result['perfectCi95'][0] >= -.01)
(root/'summary.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result,indent=2))
