#!/usr/bin/env python3
"""Independent reference check of the historical Last Gen game on deck bust-final-0153 (FIXES.md F7): replays the
moves recorded by scripts/blockMoves.ts in the 6c036de worktree (results/parity153/replays/lastgen-6c036de.jsonl)
with the reference rules and compares every field with the historical benchmark record
(results/final/bust-lastgen-6c036de.json, engine 'optimal', record 153).
    python3 product-audit/reference/verify_parity153.py"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from verify_replays import AUDIT, TRIUMPH_RULES, Game, decode_move, bust_reference_record, BUST_REQUIRED, BUST_EXTRA, load_deck_file
rep = json.loads(open(os.path.join(AUDIT, 'results', 'parity153', 'replays', 'lastgen-6c036de.jsonl')).readline())
df, _ = load_deck_file('bust', 'final', TRIUMPH_RULES)
deck = df['decks'][rep['index']]
cards = [int(x) for x in rep['cards'].split(',')]
moves = [int(x) for x in rep['moves'].split(',')]
assert cards == deck['ranks'][:len(cards)], 'cards differ from the deck file'
g = Game(TRIUMPH_RULES)
for c, m in zip(cards, moves):
    h, t = decode_move(m)
    g.play(c, t, h)
assert g.ended, 'game not over at the end of the replay'
ref = bust_reference_record(g)
res = json.load(open(os.path.join(AUDIT, 'results', 'final', 'bust-lastgen-6c036de.json')))
f = res['recordFields']; n = len(f)
e = next(x for x in res['engines'] if x['name'] == 'optimal')
rec = dict(zip(f, e['records'][rep['index'] * n:(rep['index'] + 1) * n]))
bad = [k for k in BUST_REQUIRED + BUST_EXTRA if k in rec and k in ref and rec[k] != ref[k]]
print(f"deck {deck['id']}: reference score {ref['score']}, recorded {rec['score']}; fields compared "
      f"{len([k for k in BUST_REQUIRED + BUST_EXTRA if k in rec and k in ref])}; mismatches {bad or 'none'}")
sys.exit(1 if bad else 0)
