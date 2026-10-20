#!/usr/bin/env python3
"""
BENCHMARK ANALYSIS (BENCHMARK_METHOD.md §4, §5, §8, §9) - standard library only.

Reads the raw run outputs of one deck set and writes:
  <out>/BENCHMARK_RESULTS.csv    one row per game (every engine, every deck, failures included)
  <out>/BENCHMARK_SUMMARY.json   per-mode statistics, paired comparisons, parity check, timer sensitivity,
                                 regression lists, failures

  python3 product-audit/scripts/analyze.py --set final --out product-audit
  python3 product-audit/scripts/analyze.py --set smoke --out product-audit/results/smoke

Inputs (product-audit/):
  results/<set>/bust-lastgen-6c036de.json  Last Gen, run at revision 6c036de (engine name there: 'optimal')
  results/<set>/bust-head.json             Latest 'optimal', Experimental 'optimal@m=maze-lin-v1c', and HEAD's frozen
                                           copy of Last Gen 'optimal6' (parity check only)
  results/<set>/undo.json                  Undo mode, arms 'none' (shipping) and 'base' (supplementary)
  decks/<mode>-<set>-<n>.json              deck ids and hashes
  reference/verify-<set>.csv               independent reference scorer verdicts (optional; if present, a game the
                                           reference marks illegal/inconsistent is an invalid-action failure)

Failure rules (fixed in advance): an engine exception = failed game, score 0 in the headline; any single decision over
10,000 ms = timeout failure, score 0 in the headline; a reference 'invalid' verdict = invalid-action failure, score 0.
Completed-only statistics (games without any failure) are reported separately.
"""
import argparse
import csv
import json
import math
import os
import random
import statistics
import sys

P = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ap = argparse.ArgumentParser()
ap.add_argument('--set', required=True)
ap.add_argument('--out', required=True)
args = ap.parse_args()
S = args.set
OUT = args.out
os.makedirs(OUT, exist_ok=True)

TIMEOUT_US = 10_000_000
BOOT_N = 10_000
BOOT_SEED = 20_261_007
WORSE = [1000, 500]

def load(rel):
    p = os.path.join(P, rel)
    return json.load(open(p)) if os.path.exists(p) else None

def deckfile(mode):
    for f in sorted(os.listdir(os.path.join(P, 'decks'))):
        if f.startswith(f'{mode}-{S}-') and f.endswith('.json'):
            return load(os.path.join('decks', f))
    raise SystemExit(f'no deck file for {mode}/{S}')

# ---------- reference verdicts ----------
BREAKDOWN_ONLY = {'ptsHands', 'clears', 'ptsStreak', 'longestStreak', 'wildClears'}
verdict = {}  # (engineKey, deckId) -> (status, detail)
vpath = os.path.join(P, 'reference', f'verify-{S}.csv')
if os.path.exists(vpath):
    with open(vpath) as fh:
        for row in csv.DictReader(fh):
            eng = row.get('engine') or row.get('arm') or ''
            deck = row.get('deck') or row.get('deck_id') or ''
            st = row.get('status', '')
            fields = set((row.get('mismatched_fields') or '').split())
            # a mismatch confined to the simulator's breakdown counters (score, legality, busts, terminal awards all
            # agree) is a telemetry error of the recording, not an invalid action (FIXES.md F5)
            if st == 'MISMATCH' and fields and fields <= BREAKDOWN_ONLY:
                st = 'OK_SCORE_BREAKDOWN_MISRECORDED'
            verdict[(eng, deck)] = (st, (row.get('mismatched_fields') or '') + ('; ' + row['detail'] if row.get('detail') else ''))

def ref_status(keys, deck_id):
    for k in keys:
        if (k, deck_id) in verdict:
            return verdict[(k, deck_id)]
    return ('not-verified', '')

def is_invalid(status):
    s = status.lower()
    return s not in ('ok', 'ok_reconstructed', 'ok_score_breakdown_misrecorded', 'not-verified')

# ---------- statistics helpers ----------
def pct(xs, q):
    """Percentile with linear interpolation between order statistics (same as numpy 'linear')."""
    ys = sorted(xs)
    if not ys:
        return None
    h = (len(ys) - 1) * q
    lo = math.floor(h)
    hi = math.ceil(h)
    return ys[lo] + (ys[hi] - ys[lo]) * (h - lo)

def describe(xs):
    if not xs:
        return {'n': 0}
    return {
        'n': len(xs),
        'mean': round(statistics.fmean(xs), 2),
        'median': pct(xs, 0.5),
        'sd': round(statistics.stdev(xs), 2) if len(xs) > 1 else 0.0,
        'min': min(xs),
        'p10': pct(xs, 0.10),
        'p25': pct(xs, 0.25),
        'p75': pct(xs, 0.75),
        'p90': pct(xs, 0.90),
        'max': max(xs),
    }

def mean(xs):
    return round(statistics.fmean(xs), 4) if xs else None

def bootstrap_ci(diffs, seed):
    rng = random.Random(seed)
    n = len(diffs)
    means = []
    for _ in range(BOOT_N):
        s = 0
        for _ in range(n):
            s += diffs[rng.randrange(n)]
        means.append(s / n)
    means.sort()
    return [round(means[int(0.025 * BOOT_N)], 2), round(means[int(0.975 * BOOT_N) - 1], 2)]

def paired(a_rows, b_rows, label_new, label_old):
    """new - old on identical decks (headline scores: failures count 0)."""
    by = {r['deck_id']: r for r in b_rows}
    diffs = []
    pairs = []
    for r in a_rows:
        o = by[r['deck_id']]
        d = r['headline_score'] - o['headline_score']
        diffs.append(d)
        pairs.append((d, r['deck_id'], r['headline_score'], o['headline_score']))
    n = len(diffs)
    w = sum(d > 0 for d in diffs)
    t = sum(d == 0 for d in diffs)
    l = sum(d < 0 for d in diffs)
    out = {
        'new': label_new,
        'old': label_old,
        'decks': n,
        'meanPairedDiff': round(statistics.fmean(diffs), 2),
        'medianPairedDiff': pct(diffs, 0.5),
        'sdPairedDiff': round(statistics.stdev(diffs), 2) if n > 1 else 0.0,
        'wins': w,
        'ties': t,
        'losses': l,
        'bootstrap95': bootstrap_ci(diffs, BOOT_SEED),
        'bootstrap': f'{BOOT_N} paired resamples of whole decks, seed {BOOT_SEED}, percentile interval',
        'substantiallyWorse': {f'>={x}': {'count': sum(d <= -x for d in diffs), 'share': round(sum(d <= -x for d in diffs) / n, 4)} for x in WORSE},
        'substantiallyBetter': {f'>={x}': {'count': sum(d >= x for d in diffs), 'share': round(sum(d >= x for d in diffs) / n, 4)} for x in WORSE},
    }
    # paired binary outcomes (same decks): share new - share old, discordant counts (McNemar), exact two-sided p
    def binary(name, fn):
        bn = sum(1 for r in a_rows if fn(r) and not fn(by[r['deck_id']]))
        bo = sum(1 for r in a_rows if fn(by[r['deck_id']]) and not fn(r))
        k, nd = min(bn, bo), bn + bo
        p_two = min(1.0, 2 * sum(math.comb(nd, i) for i in range(k + 1)) / 2 ** nd) if nd else 1.0
        return {'newShare': round(sum(1 for r in a_rows if fn(r)) / n, 4), 'oldShare': round(sum(1 for r in b_rows if fn(r)) / n, 4),
                'onlyNew': bn, 'onlyOld': bo, 'mcnemarExactP': float('%.3g' % p_two)}
    out['binaryOutcomes'] = {
        'perfect': binary('perfect', lambda r: bool(r['perfect'])),
        'score>=9000': binary('9000', lambda r: r['headline_score'] >= 9000),
        'score>=10000': binary('10000', lambda r: r['headline_score'] >= 10000),
        'deckNotCompleted(3 busts)': binary('bustout', lambda r: not r['deck_completed']),
        'anyBust': binary('anybust', lambda r: r['busts'] > 0),
    }
    pairs.sort(key=lambda p: (p[0], p[1]))
    out['largestLosses'] = [{'deck': p[1], 'diff': p[0], 'new': p[2], 'old': p[3]} for p in pairs[:10] if p[0] < 0]
    out['largestGains'] = [{'deck': p[1], 'diff': p[0], 'new': p[2], 'old': p[3]} for p in sorted(pairs, key=lambda p: (-p[0], p[1]))[:10] if p[0] > 0]
    return out

# ---------- bust mode ----------
rows = []
BENCHMARK_REVISION = 2  # FIXES.md header / BENCHMARK_REPORT.md §5.2: F5 and F6 changed headline scores of 50 games
summary = {'set': S, 'benchmarkRevision': BENCHMARK_REVISION, 'generatedBy': 'product-audit/scripts/analyze.py', 'failureRules': {
    'exception': 'failed, headline score 0', 'timeoutMs': TIMEOUT_US / 1000, 'timeout': 'any single decision > 10,000 ms: failed, headline score 0',
    'invalid': 'reference scorer verdict other than ok/verified: invalid-action failure, headline score 0'}, 'modes': {}}

bust_decks = deckfile('bust')
bust_hash = {d['id']: d['sha256'] for d in bust_decks['decks']}
bust_ids = [d['id'] for d in bust_decks['decks']]
lastgen = load(f'results/{S}/bust-lastgen-6c036de.json')
head = load(f'results/{S}/bust-head.json')

BUST_ENGINES = []  # (key, tier, engineId, revision, role, source json, engine name in json, verifier keys)
if lastgen:
    BUST_ENGINES.append(('lastgen', 'Last Gen', 'optimal-6@6c036de', '6c036de', 'evaluation', lastgen, 'optimal', ['optimal6', 'optimal6@6c036de']))
if head:
    BUST_ENGINES.append(('latest', 'Latest', 'optimal-8@a15df05', head.get('commit', ''), 'evaluation', head, 'optimal', ['optimal']))
    BUST_ENGINES.append(('experimental', 'Experimental', 'optimal-8-maze-v1c@a15df05', head.get('commit', ''), 'evaluation', head, 'optimal@m=maze-lin-v1c', ['optimal@m=maze-lin-v1c', 'optimal_m=maze-lin-v1c']))
    BUST_ENGINES.append(('lastgen-headcopy', 'Last Gen (HEAD copy, parity check)', 'optimal6@HEAD', head.get('commit', ''), 'parity-check', head, 'optimal6', ['optimal6']))

# Latest's original timing is invalid (the laptop slept mid-run, FIXES.md F6): if a re-timed run of the same engine on
# the same decks exists AND is decision-identical (every replay move and every non-timing record field), its timings are
# used for the timeout rule and the timing statistics; the original timings stay in the CSV as original_max_decision_ms.
retime = load(f'results/{S}-retime/bust-latest-retime.json')
retime_info = None
if retime and head:
    f0, f1 = head['recordFields'], retime['recordFields']
    a = next(x for x in head['engines'] if x['name'] == 'optimal')['records']
    b = retime['engines'][0]['records']
    k0, k1 = len(f0), len(f1)
    cmpf = [f for f in f0 if f in f1 and f not in ('decisionUs', 'maxDecisionUs')]
    rec_diff = [bust_ids[i] for i in range(len(a) // k0) if [a[i * k0 + f0.index(f)] for f in cmpf] != [b[i * k1 + f1.index(f)] for f in cmpf]]
    def moves_of(path):
        return {json.loads(l)['index']: json.loads(l)['moves'] for l in open(os.path.join(P, path)) if l.strip()}
    try:
        m0, m1 = moves_of(f'replays/{S}/bust/optimal.jsonl'), moves_of(f'replays/{S}-retime/bust/optimal.jsonl')
        move_diff = [bust_ids[i] for i in m0 if m0[i] != m1.get(i)]
    except FileNotFoundError:
        move_diff = ['replays missing']
    identical = not rec_diff and not move_diff
    retime_info = {'file': f'results/{S}-retime/bust-latest-retime.json', 'commit': retime.get('commit'), 'generatedAt': retime.get('generatedAt'),
                   'decksWithRecordDifferences': rec_diff, 'decksWithMoveDifferences': move_diff, 'decisionIdentical': identical,
                   'used': 'timings of the re-timed run replace the original (invalid) timings' if identical else 'NOT used: the re-run is not decision-identical'}
    retime_rec = {bust_ids[i]: dict(zip(f1, b[i * k1:(i + 1) * k1])) for i in range(len(b) // k1)} if identical else None
else:
    retime_rec = None

# Last Gen decks where HEAD's parity copy plays differently (FIXES.md F7): their historical moves were re-played by
# scripts/blockMoves.ts in the 6c036de worktree and verified independently (reference/verify_parity153.py and the app's
# rules engine, reference/appReplay-parity153.json); only those verdicts apply to these decks.
PARITY_DIFF_DECKS = {}
_plog = os.path.join(P, 'reference', 'verify-parity153.log')
if os.path.exists(_plog) and 'mismatches none' in open(_plog).read():
    PARITY_DIFF_DECKS['bust-final-0153'] = ('OK (historical moves re-played independently)', 'reference/verify-parity153.log; reference/appReplay-parity153.json')
elif S == 'final':
    PARITY_DIFF_DECKS['bust-final-0153'] = ('not-verified', 'parity copy differs on this deck; historical moves not verified')

bust_rows = {}
for key, tier, eid, rev, role, src, name, vkeys in BUST_ENGINES:
    fields = src['recordFields']
    k = len(fields)
    e = next(x for x in src['engines'] if x['name'] == name)
    recs = e['records']
    n = len(recs) // k
    if n != len(bust_ids):
        print(f'WARNING bust {key}: {n} records for {len(bust_ids)} decks', file=sys.stderr)
    out = []
    for i in range(n):
        r = dict(zip(fields, recs[i * k:(i + 1) * k]))
        deck = bust_ids[i]
        status, detail = ref_status(vkeys, deck)
        if key == 'lastgen' and deck in PARITY_DIFF_DECKS:
            status, detail = PARITY_DIFF_DECKS[deck]
            invalid = is_invalid(status.split(' ')[0])
        elif key == 'lastgen' and status != 'not-verified':
            status = status + ' (replay of parity copy optimal6@HEAD)'
            invalid = is_invalid(status.split(' ')[0])
        else:
            invalid = is_invalid(status)
        failed = bool(r['failed'])
        orig_max = r['maxDecisionUs']
        if key == 'latest' and retime_rec is not None:
            r = {**r, 'decisionUs': retime_rec[deck]['decisionUs'], 'maxDecisionUs': retime_rec[deck]['maxDecisionUs']}
        timeout = r['maxDecisionUs'] > TIMEOUT_US
        kind = 'exception' if failed else 'timeout' if timeout else 'invalid-action' if invalid else ''
        row = {
            'mode': 'bust', 'tier': tier, 'engine_id': eid, 'revision': rev, 'role': role, 'engine_key': key,
            'deck_id': deck, 'deck_sha256': bust_hash[deck], 'score': r['score'],
            'headline_score': 0 if kind else r['score'], 'failure': kind, 'reference_check': status, 'reference_detail': detail,
            'busts': r['busts'], 'holds_used': r['holds'], 'undos': '', 'recoveries': '', 'cards_played': r['cards'],
            'deck_completed': r['completed'], 'perfect': r['perfect'], 'no_bust_award': '', 'n21': r['n21'], 'n777': r['n777'],
            'n_five': r['n5'], 'n_five21': r['n521'], 'wild_clears': '', 'longest_streak': r['longestStreak'], 'streak_points': r['ptsStreak'],
            'avoidable_busts': r['avoidableBusts'], 'decision_ms_total': round(r['decisionUs'] / 1000, 1),
            'max_decision_ms': round(r['maxDecisionUs'] / 1000, 1), 'fallbacks': r['fallbacks'],
            'displayed_score_timed': '', 'time_award': '', 'time_sec': '',
            'original_max_decision_ms': round(orig_max / 1000, 1) if orig_max != r['maxDecisionUs'] else '',
        }
        out.append(row)
    bust_rows[key] = out
    rows.extend(out)

def engine_stats(rs, mode):
    head_scores = [r['headline_score'] for r in rs]
    ok = [r for r in rs if not r['failure']]
    st = {
        'tier': rs[0]['tier'], 'engineId': rs[0]['engine_id'], 'revision': rs[0]['revision'], 'role': rs[0]['role'],
        'gamesAttempted': len(rs), 'gamesFinishedWithoutFailure': len(ok),
        'failures': {k: sum(r['failure'] == k for r in rs) for k in ('exception', 'timeout', 'invalid-action')},
        'referenceChecked': sum(r['reference_check'] not in ('not-verified',) for r in rs),
        'headlineScore': describe(head_scores),
        'completedOnlyScore': describe([r['score'] for r in ok]),
        'deckCompletionRate': mean([1 if r['deck_completed'] else 0 for r in rs]),
        'bustOutRate (3 busts)': mean([0 if r['deck_completed'] or r['failure'] else 1 for r in rs]),
        'bustsPerGame': mean([r['busts'] for r in rs]),
        'gamesWithAnyBust': mean([1 if r['busts'] > 0 else 0 for r in rs]),
        'avoidableBustsPerGame': mean([r['avoidable_busts'] for r in rs]),
        'perfectRate': mean([1 if r['perfect'] else 0 for r in rs]),
        'longestStreakMean': mean([r['longest_streak'] for r in rs]),
        'streakPointsMean': mean([r['streak_points'] for r in rs]),
        'decisionMsPerGame (wall, under benchmark load)': describe([r['decision_ms_total'] for r in rs]),
        'maxSingleDecisionMs': max(r['max_decision_ms'] for r in rs),
        'searchFallbacksTotal': sum(r['fallbacks'] for r in rs) if mode == 'bust' else None,
    }
    if mode == 'bust':
        st.update({
            'holdsUsedPerGame': mean([r['holds_used'] for r in rs]),
            'handsPerGame': {'21': mean([r['n21'] for r in rs]), '7-7-7': mean([r['n777'] for r in rs]),
                             'fiveCard': mean([r['n_five'] for r in rs]), 'fiveCard21': mean([r['n_five21'] for r in rs])},
        })
    else:
        st.update({
            'undosPerGame': mean([r['undos'] for r in rs]), 'recoveriesPerGame': mean([r['recoveries'] for r in rs]),
            'noBustAwardRate': mean([1 if r['no_bust_award'] else 0 for r in rs]),
            'wildClearsPerGame': mean([r['wild_clears'] for r in rs]),
            'displayedScoreTimed (CONDITIONAL on the assumed time model)': describe([0 if r['failure'] else r['displayed_score_timed'] for r in rs]),
            'timeAwardMean (assumed time model)': mean([r['time_award'] for r in rs if not r['failure']]),
        })
    return st

if bust_rows:
    m = {'productName': '52 Card Bust', 'repoMode': 'Triumph 21', 'rulesVersion': 'r130489e2',
         'deckSet': bust_decks['name'], 'deckSetHash': bust_decks['setHash'], 'engines': {}, 'pairs': [], 'unsupported': []}
    for key, rs in bust_rows.items():
        m['engines'][key] = engine_stats(rs, 'bust')
    if 'lastgen' in bust_rows and 'latest' in bust_rows:
        m['pairs'].append(paired(bust_rows['latest'], bust_rows['lastgen'], 'Latest', 'Last Gen'))
    if 'experimental' in bust_rows and 'latest' in bust_rows:
        m['pairs'].append(paired(bust_rows['experimental'], bust_rows['latest'], 'Experimental', 'Latest'))
    if 'experimental' in bust_rows and 'lastgen' in bust_rows:
        m['pairs'].append(paired(bust_rows['experimental'], bust_rows['lastgen'], 'Experimental', 'Last Gen'))
    # parity: historical Last Gen vs HEAD's frozen copy, every non-timing field
    if lastgen and head:
        fields = lastgen['recordFields']
        hf = head['recordFields']
        a = next(x for x in lastgen['engines'] if x['name'] == 'optimal')['records']
        b = next(x for x in head['engines'] if x['name'] == 'optimal6')['records']
        k, kh = len(fields), len(hf)
        cmp_fields = [f for f in fields if f in hf and f not in ('decisionUs', 'maxDecisionUs')]
        diff_decks = []
        for i in range(len(a) // k):
            ra = dict(zip(fields, a[i * k:(i + 1) * k]))
            rb = dict(zip(hf, b[i * kh:(i + 1) * kh]))
            bad = [f for f in cmp_fields if ra[f] != rb[f]]
            if bad:
                diff_decks.append({'deck': bust_ids[i], 'fields': bad, 'lastgen': {f: ra[f] for f in bad}, 'headcopy': {f: rb[f] for f in bad}})
        m['parityLastGenHistoricalVsHeadCopy'] = {
            'decks': len(a) // k, 'fieldsCompared': cmp_fields, 'decksWithAnyDifference': len(diff_decks), 'differences': diff_decks[:50],
            'verdict': 'identical' if not diff_decks else 'DIFFERENT - the historical run is the reported Last Gen result',
        }
    if retime_info:
        m['latestRetime'] = retime_info
        # what the predeclared timeout rule gives on the ORIGINAL (sleep-corrupted) timings, for disclosure
        a = next(x for x in head['engines'] if x['name'] == 'optimal')
        f0 = head['recordFields']; k0 = len(f0)
        m['latestRetime']['originalTimingTimeouts'] = sum(a['records'][i * k0 + f0.index('maxDecisionUs')] > TIMEOUT_US for i in range(len(a['records']) // k0))
    summary['modes']['bust'] = m

# ---------- undo mode ----------
undo = load(f'results/{S}/undo.json')
if undo:
    undo_decks = deckfile('undo')
    uhash = {d['id']: d['sha256'] for d in undo_decks['decks']}
    fields = undo['recordFields']
    tm = undo.get('timeModel', {})
    m = {'productName': '52 Card Undo', 'repoMode': '21 Blitz', 'rulesVersion': undo.get('rulesVersion'),
         'deckSet': undo_decks['name'], 'deckSetHash': undo_decks['setHash'], 'timeModel (ASSUMED)': tm, 'engines': {}, 'pairs': [],
         'unsupported': [
             {'tier': 'Last Gen', 'reason': 'optimal-6@6c036de has no 21 Blitz rules, no wild rank and no undo planning (ENGINE_MANIFEST.json)'},
             {'tier': 'Experimental', 'reason': 'no experimental 21 Blitz engine exists in the repository (ENGINE_MANIFEST.json)'}]}
    undo_rows = {}
    for arm in undo['arms']:
        name = arm['arm']
        role = 'evaluation' if name == 'none' else 'supplementary'
        key = 'latest' if name == 'none' else f'latest-arm-{name}'
        tier = 'Latest' if name == 'none' else f'Latest (arm {name}, supplementary)'
        out = []
        for deck, rec, cpu in zip(arm['decks'], arm['records'], arm['cpuUs']):
            r = dict(zip(fields, rec))
            status, detail = ref_status([f'blitz-optimal-8-v1__{name}', name], deck)
            failed = bool(r['failed'])
            timeout = r['maxDecisionUs'] > TIMEOUT_US
            invalid = is_invalid(status)
            kind = 'exception' if failed else 'timeout' if timeout else 'invalid-action' if invalid else ''
            out.append({
                'mode': 'undo', 'tier': tier, 'engine_id': f'blitz-optimal-8-v1@a15df05 (arm {name})', 'revision': undo.get('commit', ''),
                'role': role, 'engine_key': key, 'deck_id': deck, 'deck_sha256': uhash[deck], 'score': r['score'],
                'headline_score': 0 if kind else r['score'], 'failure': kind, 'reference_check': status, 'reference_detail': detail,
                'busts': r['busts'], 'holds_used': '', 'undos': r['undos'], 'recoveries': r['recoveries'], 'cards_played': r['cardsPlayed'],
                'deck_completed': r['completed'], 'perfect': r['perfect'], 'no_bust_award': r['noBust'], 'n21': '', 'n777': '', 'n_five': '',
                'n_five21': '', 'wild_clears': r['wildClears'], 'longest_streak': r['longestStreak'], 'streak_points': r['ptsStreak'],
                'avoidable_busts': r['avoidableBusts'], 'decision_ms_total': round(r['decisionUs'] / 1000, 1),
                'max_decision_ms': round(r['maxDecisionUs'] / 1000, 1), 'fallbacks': '',
                'displayed_score_timed': r['displayed'], 'time_award': r['timeAward'], 'time_sec': r['timeSec'],
                'cpu_ms_game': round(cpu / 1000, 1), '_rec': r,
            })
        undo_rows[key] = out
        st = engine_stats(out, 'undo')
        # blitzRun.ts's per-game cpuUs is process.cpuUsage() inside a worker thread, i.e. the CPU of the WHOLE process
        # (all worker threads) - not a per-game figure; it is not reported (FIXES.md F2). Server CPU: SERVER_PROFILE.
        st['forcedBustsPerGame'] = mean([x['_rec']['forcedBusts'] for x in out])
        st['recoveriesConsideredPerGame'] = mean([x['_rec']['recoveriesConsidered'] for x in out])
        st['clearsPerGame'] = mean([x['_rec']['clears'] for x in out])
        st['timeUpGames'] = sum(x['_rec']['timeUp'] for x in out)
        m['engines'][key] = st
        rows.extend(out)
    # supplementary: shipping (recovery) vs no-recovery reference on the same decks
    if 'latest' in undo_rows and 'latest-arm-base' in undo_rows:
        p = paired(undo_rows['latest'], undo_rows['latest-arm-base'], 'Latest (shipping, recovery on)', 'Latest arm base (recovery off, supplementary)')
        p['note'] = 'Supplementary: the same engine with and without the forced-bust Undo recovery; not a tier comparison.'
        m['pairs'].append(p)
    # timer sensitivity (board score unaffected while the clock does not expire; see BENCHMARK_METHOD.md §8)
    if 'latest' in undo_rows:
        sens = []
        base_spc = tm.get('secondsPerCard', 2.0)
        for spc in (1.0, 1.5, 2.0, 2.5, 3.0, 3.4):
            awards = []
            expired = 0
            for x in undo_rows['latest']:
                r = x['_rec']
                if x['failure']:
                    continue
                t = r['timeSec'] - base_spc * r['cardsPlayed'] + spc * r['cardsPlayed']
                if t > 180:
                    expired += 1
                # blitzRules.ts blitzTimeAward: floor(10 * left) on a completed deck, scaled by cards played / 52 when
                # the game ends early (earlyEndScaling 'deck-progress', PROVISIONAL in the repo)
                base = 10 * max(0.0, 180 - t)
                awards.append(math.floor(base) if r['completed'] else math.floor(base * min(r['cardsPlayed'], 52) / 52))
            sens.append({'secondsPerCard': spc, 'meanTimeAward': mean(awards), 'gamesWhereClockWouldExpire': expired,
                         'meanDisplayed': round(statistics.fmean([x['_rec']['score'] for x in undo_rows['latest'] if not x['failure']]) + statistics.fmean(awards), 1) if awards else None})
        rec_mean = mean([x['_rec']['timeAward'] for x in undo_rows['latest'] if not x['failure']])
        m['timerSensitivity'] = {
            'note': ('Time award recomputed from each game\'s recorded cards, undos and re-places with a different assumed seconds per card '
                     '(0.5 s per undo and 0.8 s per re-place kept). Valid only while the clock does not expire: at about 3.46 s per card '
                     'a 52-card game exceeds 180 s, the game would be cut short and the board score would change too (needs a re-simulation, '
                     'not done). The recorded run used the repo time model %s. Human input speed is NOT measured; these rows are what-ifs.' % json.dumps(tm)),
            'rows': sens,
            'basedOn': 'blitzTimeAward: floor(10 * max(0, 180 - timeSec)), scaled by cardsPlayed/52 for early endings (PROVISIONAL rule)',
            'checkAtRecordedModel': {'recordedMeanTimeAward': rec_mean, 'recomputedAt2.0': next((r['meanTimeAward'] for r in sens if r['secondsPerCard'] == base_spc), None)},
        }
    summary['modes']['undo'] = m

# ---------- write ----------
COLS = ['benchmark_revision', 'mode', 'tier', 'engine_id', 'revision', 'role', 'deck_id', 'deck_sha256', 'score', 'headline_score', 'failure',
        'reference_check', 'reference_detail', 'busts', 'holds_used', 'undos', 'recoveries', 'cards_played', 'deck_completed', 'perfect',
        'no_bust_award', 'n21', 'n777', 'n_five', 'n_five21', 'wild_clears', 'longest_streak', 'streak_points', 'avoidable_busts',
        'displayed_score_timed', 'time_award', 'time_sec', 'decision_ms_total', 'max_decision_ms', 'fallbacks', 'original_max_decision_ms']
csv_path = os.path.join(OUT, 'BENCHMARK_RESULTS.csv')
with open(csv_path, 'w', newline='') as fh:
    w = csv.DictWriter(fh, fieldnames=COLS, extrasaction='ignore')
    w.writeheader()
    for r in rows:
        w.writerow({'benchmark_revision': BENCHMARK_REVISION, **{k: (int(v) if isinstance(v, bool) else v) for k, v in r.items()}})
# failures, every one
summary['failures'] = [{k: r[k] for k in ('mode', 'tier', 'engine_id', 'deck_id', 'failure', 'reference_check', 'reference_detail', 'max_decision_ms')}
                       for r in rows if r['failure']]
summary['gameCounts'] = {}
for r in rows:
    k = f"{r['mode']}/{r['tier']}"
    summary['gameCounts'][k] = summary['gameCounts'].get(k, 0) + 1
_app = load(f'reference/appReplay-{S}.json')
if _app:
    summary['appRulesEngineReplay'] = {'tool': 'scripts/appReplay.ts (src/engine/gameEngine.ts applyCard)', 'file': f'reference/appReplay-{S}.json',
                                      'byReplayFile': {k: {x: v[x] for x in ('games', 'scoreMismatch', 'deckMismatch', 'illegal', 'endMismatch', 'avoidableBusts', 'locallyForcedBusts')} for k, v in _app['summary'].items()}}
json.dump(summary, open(os.path.join(OUT, 'BENCHMARK_SUMMARY.json'), 'w'), indent=1)
print(f'wrote {csv_path} ({len(rows)} rows) and BENCHMARK_SUMMARY.json')
for mode, m in summary['modes'].items():
    print(f'\n== {mode} ({m["deckSet"]})')
    for key, st in m['engines'].items():
        h = st['headlineScore']
        print(f"  {st['tier']:<44} n={st['gamesAttempted']:<5} fail={sum(st['failures'].values())} mean={h.get('mean')} median={h.get('median')} sd={h.get('sd')} busts/g={st['bustsPerGame']} perfect={st['perfectRate']} maxDecMs={st['maxSingleDecisionMs']}")
    for p in m['pairs']:
        print(f"  {p['new']} - {p['old']}: {p['meanPairedDiff']:+} {p['bootstrap95']} W/T/L {p['wins']}/{p['ties']}/{p['losses']} worse>=1000: {p['substantiallyWorse']['>=1000']['count']} >=500: {p['substantiallyWorse']['>=500']['count']}")
    if 'parityLastGenHistoricalVsHeadCopy' in m:
        print('  parity:', m['parityLastGenHistoricalVsHeadCopy']['verdict'], m['parityLastGenHistoricalVsHeadCopy']['decksWithAnyDifference'])
