"""Worker-1 fixed paired screen: immutable, resumable, validation-index decks; no confirmation decks."""
import csv
import hashlib
import json
import os
from pathlib import Path
import subprocess
from datetime import datetime, timezone

BASE = 'optimal@m=maze-lin-v1c'
CAND = 'optimal@m=maze-worker1-k64'
ROOT = Path('maze/results/worker1/screen')
START, GAMES, SHARD, THREADS, SEED = 8630001, 32, 8, 4, 2000001
MODEL = Path('maze/artifacts/models/maze-worker1-k64/model.json')
GENERATED = Path('src/strategies/generated/maze-worker1-k64.ts')

def sha(path):
    # Git text checkout may use CRLF; manifests bind the canonical LF bytes.
    data = path.read_bytes()
    if path.suffix in ('.json', '.ts', '.csv'):
        data = data.replace(b'\r\n', b'\n')
    return hashlib.sha256(data).hexdigest()

def run(*args):
    subprocess.run(list(args), check=True)

def atomic(path, value):
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(value, indent=2) + '\n')
    os.replace(tmp, path)

ROOT.mkdir(parents=True, exist_ok=True)
manifest = dict(baseline=BASE, candidate=CAND, seed=SEED, start=START, games=GAMES, shard=SHARD, threads=THREADS,
                modelSha256=sha(MODEL), generatedSha256=sha(GENERATED))
manifest_path = ROOT / 'manifest.json'
if manifest_path.exists():
    if json.loads(manifest_path.read_text()) != manifest:
        raise SystemExit('Frozen experiment or model changed; refusing to resume')
else:
    atomic(manifest_path, manifest)

def note(message):
    with (ROOT / 'progress.txt').open('a', encoding='utf-8') as f:
        f.write(f'{datetime.now(timezone.utc).isoformat()} {message}\n')
    print(message, flush=True)

decks = ROOT / 'decks.json'
if not decks.exists():
    tmp = ROOT / 'decks.json.tmp'
    run('node', '--import', 'tsx', 'maze/scripts/generateRange.ts', str(SEED), str(START), str(GAMES), str(tmp))
    os.replace(tmp, decks)
d = json.loads(decks.read_text())
if (d['seed'], d['startIndex'], d['count']) != (SEED, START, GAMES):
    raise SystemExit('Deck identity mismatch')
sethash = hashlib.sha256(json.dumps(d['decks'], separators=(',', ':')).encode()).hexdigest()
if d['setHash'] != sethash:
    raise SystemExit('Deck set hash mismatch')

# Use the explicit deck file and zero-based local indices, matching verifyReplays' index convention.
for offset in range(0, GAMES, SHARD):
    f = ROOT / f'shard-{offset:06d}.json'
    replay = ROOT / f'replays-{offset:06d}'
    if not f.exists():
        note(f'shard {offset} START')
        tmp = ROOT / f'shard-{offset:06d}.json.tmp'
        run('node', '--import', 'tsx', 'scripts/pairedBenchmark.ts', '--engines', f'{BASE},{CAND}', '--decks', str(decks),
            '--start', str(offset), '--games', str(SHARD), '--threads', str(THREADS), '--out', str(tmp), '--replays', str(replay))
        os.replace(tmp, f)
        note(f'shard {offset} END')
    x = json.loads(f.read_text())
    if (x['startIndex'], x['games'], x['threads'], x['rulesVersion'], x['deckFile']['setHash']) != (offset, SHARD, THREADS, 'r130489e2', sethash):
        raise SystemExit(f'Shard mismatch {f}')
    if [e['name'] for e in x['engines']] != [BASE, CAND] or not all(e['search']['nodeBudget'] == 8000 and e['search']['endgame']['maxCards'] == 12 for e in x['engines']):
        raise SystemExit(f'Engine settings mismatch {f}')
    if not all(len(e['scores']) == SHARD and len(e['records']) == SHARD * len(x['recordFields']) and sum(e['records'][e_index] for e_index in range(x['recordFields'].index('failed'), len(e['records']), len(x['recordFields']))) == 0 for e in x['engines']):
        raise SystemExit(f'Incomplete scores, records, or failed games {f}')

verified = ROOT / 'verified.csv'
run('node', '--import', 'tsx', 'maze/scripts/verifyReplays.ts', '--decks', str(decks), '--replays', str(ROOT), '--engines', f'{BASE},{CAND}', '--out', str(verified))
with verified.open(newline='') as f:
    rows = list(csv.DictReader(f))
if len(rows) != GAMES:
    raise SystemExit('Wrong independent replay count')
for offset in range(0, GAMES, SHARD):
    x = json.loads((ROOT / f'shard-{offset:06d}.json').read_text())
    for e in x['engines']:
        if e['scores'] != [int(row[f"{e['name']}:score"]) for row in rows[offset:offset+SHARD]]:
            raise SystemExit('Simulator scores disagree with independent replay')

# Import only for aggregation. Same bootstrap and screening rule as researchLoop.py.
import numpy as np
b = np.array([int(r[f'{BASE}:score']) for r in rows])
c = np.array([int(r[f'{CAND}:score']) for r in rows])
pb = np.array([int(r[f'{BASE}:perfect']) for r in rows])
pc = np.array([int(r[f'{CAND}:perfect']) for r in rows])
avoid_b = sum(int(r[f'{BASE}:avoidable']) for r in rows)
avoid_c = sum(int(r[f'{CAND}:avoidable']) for r in rows)
diff = c-b
rng = np.random.default_rng(START)
low = (c < 6000).astype(int) - (b < 6000).astype(int)
perfect = pc-pb
boot = [[], [], []]
for _ in range(20):
    indices = rng.integers(0, GAMES, size=(500, GAMES))
    for samples, values in zip(boot, (diff, low, perfect)):
        samples.extend(values[indices].mean(axis=1))
ci = lambda v: list(map(float, np.quantile(v, [.025, .975])))
r = dict(**manifest, setHash=sethash, deckFileSha256=sha(decks), verifiedSha256=sha(verified),
         baselineMean=float(b.mean()), candidateMean=float(c.mean()), pairedGain=float(diff.mean()), ci95=ci(boot[0]),
         wins=int((diff>0).sum()), ties=int((diff==0).sum()), losses=int((diff<0).sum()),
         baselineP10=float(np.percentile(b, 10)), candidateP10=float(np.percentile(c, 10)),
         baselineBelow6000=int((b<6000).sum()), candidateBelow6000=int((c<6000).sum()),
         lowRateDifference=float(low.mean()), lowRateCi95=ci(boot[1]), baselinePerfect=float(pb.mean()), candidatePerfect=float(pc.mean()),
         perfectDifference=float(perfect.mean()), perfectCi95=ci(boot[2]), baselineAvoidableBusts=avoid_b, candidateAvoidableBusts=avoid_c,
         bootstrap='10000 paired percentile resamples; numpy default_rng seed 8630001', status='development only; not promotion evidence')
r['screenPass'] = r['ci95'][0] > 0 and avoid_c == 0 and r['candidateP10'] >= r['baselineP10']-100 and r['lowRateCi95'][1] <= .005 and r['perfectCi95'][0] >= -.01
atomic(ROOT / 'summary.json', r)
note('independent replay and screen complete')
print(json.dumps(r, indent=2))
