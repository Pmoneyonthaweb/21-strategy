"""Independent statistics for frozen-C experiments. Usage: analyze.py RESULTS_DIR.

Reads every game, including failures, and pairs by set seed and absolute game index.
Requires NumPy only; no game-engine or simulator statistics are imported.
"""
import glob
import json
import math
import pathlib
import sys

import numpy as np

ROOT = pathlib.Path(sys.argv[1])


def read(paths, seed, count):
    records = {}
    for path in sorted(paths):
        data = json.loads(pathlib.Path(path).read_text())
        if 'recordFields' in data:
            data['records'] = [dict(zip(data['recordFields'], row, strict=True)) for row in data['records']]
        assert data['seed'] == seed, (path, 'wrong set seed')
        assert len(data['records']) == data['stats']['games']
        for i, record in enumerate(data['records'], data['first']):
            assert i not in records, (path, 'duplicate index', i)
            assert math.isfinite(record['score']) and record['score'] >= 0
            assert record['cards'] <= 52
            if not record['failed']:
                awarded = (400 * record['n21'] + 600 * record['n777']
                           + 800 * record['n5'] + 1000 * record['n521']
                           + record['ptsStreak'] + 1000 * record['perfect'])
                assert awarded == record['score'], (path, i, 'score accounting', awarded)
                assert sum(record[k] for k in ['cardsScored', 'cardsStranded', 'cardsHeld', 'cardsBusted']) == record['cards'], (path, i, 'card accounting')
            records[i] = record
    assert sorted(records) == list(range(count)), ('missing games', len(records), count)
    return [records[i] for i in range(count)]


def summary(records):
    score = np.array([r['score'] for r in records], dtype=float)
    def average(key):
        return float(np.mean([r[key] for r in records]))
    return {
        'games': len(records), 'mean': float(score.mean()),
        'mean_ci95_normal': (score.mean() + np.array([-1, 1]) * 1.96 * score.std(ddof=1) / math.sqrt(len(score))).tolist(),
        'median': float(np.median(score)), 'p10_linear': float(np.quantile(score, .10)),
        'minimum': float(score.min()), 'maximum': float(score.max()),
        'sd_sample': float(score.std(ddof=1)),
        'at_least_9000': float(np.mean(score >= 9000)),
        'at_least_9500': float(np.mean(score >= 9500)),
        'at_least_10000': float(np.mean(score >= 10000)),
        'below_6000': int(np.sum(score < 6000)),
        'perfect': average('perfect'), 'completed': average('completed'),
        'holds': average('holds'), 'busts': average('busts'),
        'avoidable_busts_total': int(sum(r['avoidableBusts'] for r in records)),
        'failed_games': int(sum(r['failed'] for r in records)),
        'fallbacks_total': int(sum(r['fallbacks'] for r in records)),
        'streak_points': average('ptsStreak'),
        'cards_scored': average('cardsScored'),
        'cards_stranded': average('cardsStranded'),
        'decision_ms_per_game_shared_cpu': average('decisionUs') / 1000,
    }


def compare(base, candidate):
    difference = np.array([c['score'] - b['score'] for b, c in zip(base, candidate)], dtype=float)
    rng = np.random.default_rng(950017)
    # Fixed 10,000 paired bootstrap replicates, processed in batches.
    bootstrap = np.concatenate([
        difference[rng.integers(len(difference), size=(1000, len(difference)))].mean(axis=1)
        for _ in range(10)
    ])
    return {
        'mean_gain': float(difference.mean()),
        'paired_bootstrap_ci95': np.quantile(bootstrap, [.025, .975]).tolist(),
        'higher': int(np.sum(difference > 0)), 'tied': int(np.sum(difference == 0)),
        'lower': int(np.sum(difference < 0)),
    }


base = read([ROOT / 'screen' / 'base.json'], 19100001, 80)
screen = {}
for path in sorted((ROOT / 'screen').glob('*.json')):
    records = read([path], 19100001, 80)
    screen[path.stem] = {'summary': summary(records), 'comparison': compare(base, records)}

confirmation = {}
for name in ['base', 'holdsPrecise']:
    confirmation[name] = read((ROOT / 'confirm').glob(name + '-*.json'), 19200001, 400)
output = {
    'screen_exploratory': screen,
    'confirmation': {name: summary(records) for name, records in confirmation.items()},
    'paired_confirmation': compare(confirmation['base'], confirmation['holdsPrecise']),
}
print(json.dumps(output, indent=2))
