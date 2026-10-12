#!/usr/bin/env python3
"""Verify recorded replays against the independent reference rules (rules_ref.py).

Usage:  python3 product-audit/reference/verify_replays.py --set smoke      (or --set final)

Checks, per replay (one CSV row per engine/arm and deck):
  * deck integrity – deck file: every deck has exactly the rule set's composition (no repeated / missing cards), its
    sha256 = sha256(ranks joined by ','), ids and hashes unique, setHash = sha256(concatenated deck hashes);
    replay: its cards equal the deck file's prefix, one move per card.
  * legality – move code decodes to (hold, target) with target 0..3, a Hold only with Holds left and on a non-empty
    column (Blitz: never), no move after the game ended; Blitz: a peek's provisional placement must be reversible (plain,
    non-clearing, non-busting, not the last card), a recovery may only undo a plain placement of the previous card.
  * terminal consistency – the replay ends exactly at the third bust or after the last deck card.
  * agreement with the recorded result –
      bust: score, busts, holds, completed, perfect (required) + tallies / streak / chain / card-flow bookkeeping
            fields (extra);
      undo: score, ptsHands, ptsStreak, ptsTerminal, busts, completed, perfect, noBust, wildClears, clears,
            longestStreak, timeAward, displayed (required, time under the ASSUMED 2.0 / 0.5 / 0.8 s model incl.
            undos) + cardsPlayed, timeSec, timeUp, undo / peek / recovery counters, forced / avoidable busts (extra).
    A trace step flagged 'recovered' does not record where the previous card was re-placed: every legal alternative
    target of that card is tried, and the game is accepted as OK_RECONSTRUCTED if some alternative reproduces the
    record (reported separately; the matching alternative is written to the CSV).

Statuses: OK, OK_RECONSTRUCTED, MISMATCH (a required field differs), MISMATCH_EXTRA (only a bookkeeping field differs),
ILLEGAL, TERMINAL_ERROR, DECK_ERROR, RECORD_ERROR (trace carries an error / failed flag or no recorded result).
Output: product-audit/reference/verify-<set>.csv and a summary on stdout. Exit status 1 on anything but OK /
OK_RECONSTRUCTED.
"""
from __future__ import annotations

import argparse
import csv
import glob
import hashlib
import itertools
import json
import os
import sys
from collections import Counter, OrderedDict
from typing import Dict, List, Optional, Tuple

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from rules_ref import (BLITZ_RULES, BLITZ_RULES_VERSION, TIME_MODEL_TENTHS, TRIUMPH_RULES,  # noqa: E402
                       TRIUMPH_RULES_VERSION, Game, IllegalMove, blitz_time_award, decode_move, deck_composition_ok,
                       elapsed_tenths)

AUDIT = os.path.dirname(HERE)

BUST_REQUIRED = ["score", "busts", "holds", "completed", "perfect"]
BUST_EXTRA = ["cards", "n21", "n777", "n5", "n521", "longestStreak", "ptsStreak", "scoringEvents", "isolated",
              "chains2", "chains3", "chains4plus", "chains4", "chains5plus", "avoidableBusts", "unavoidableBusts",
              "firstBustCard", "cardsScored", "cardsStranded", "cardsHeld", "cardsBusted", "failed"]
UNDO_FIELDS = ["displayed", "score", "timeAward", "ptsHands", "ptsStreak", "ptsTerminal", "timeSec", "timeUp",
               "cardsPlayed", "busts", "completed", "perfect", "noBust", "wildClears", "clears", "longestStreak",
               "peeks", "peekChanges", "recoveries", "recoveriesConsidered", "forcedBusts", "avoidableBusts", "undos",
               "decisionUs", "maxDecisionUs", "failed"]
UNDO_REQUIRED = ["score", "ptsHands", "ptsStreak", "ptsTerminal", "busts", "completed", "perfect", "noBust",
                 "wildClears", "clears", "longestStreak", "timeAward", "displayed"]
UNDO_EXTRA = ["cardsPlayed", "timeSec", "timeUp", "undos", "peeks", "peekChanges", "recoveries",
              "recoveriesConsidered", "forcedBusts", "avoidableBusts", "failed"]

GOOD = {"OK", "OK_RECONSTRUCTED"}


def sha(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def b(x) -> int:
    return 1 if x else 0


# ----------------------------------------------------------------------------------------------------------------------
# Deck files
# ----------------------------------------------------------------------------------------------------------------------

def load_deck_file(mode: str, set_name: str, rules: Dict) -> Tuple[Dict, List[str]]:
    paths = sorted(glob.glob(os.path.join(AUDIT, "decks", f"{mode}-{set_name}-*.json")))
    if len(paths) != 1:
        raise SystemExit(f"expected exactly one deck file decks/{mode}-{set_name}-<n>.json, found {paths}")
    with open(paths[0]) as f:
        df = json.load(f)
    problems = []
    ids, hashes = set(), set()
    for i, d in enumerate(df["decks"]):
        msg = deck_composition_ok(d["ranks"], rules)
        if msg:
            problems.append(f"{d['id']}: {msg}")
        if sha(",".join(str(x) for x in d["ranks"])) != d["sha256"]:
            problems.append(f"{d['id']}: sha256 does not match its ranks")
        if d["id"] in ids or d["sha256"] in hashes:
            problems.append(f"{d['id']}: duplicate id or duplicate deck")
        ids.add(d["id"])
        hashes.add(d["sha256"])
    if sha("".join(d["sha256"] for d in df["decks"])) != df.get("setHash"):
        problems.append("setHash does not match the deck hashes")
    n_expected = int(paths[0].rsplit("-", 1)[1].split(".")[0])
    if len(df["decks"]) != n_expected:
        problems.append(f"file name says {n_expected} decks, file holds {len(df['decks'])}")
    df["_path"] = paths[0]
    return df, problems


# ----------------------------------------------------------------------------------------------------------------------
# Mode bust (Triumph 21)
# ----------------------------------------------------------------------------------------------------------------------

def bust_reference_record(g: Game) -> Dict:
    chains = g.chain_lengths()
    return {
        "score": g.score, "busts": g.busts, "holds": g.holds_used, "cards": g.cards_played,
        "completed": b(g.completed), "perfect": b(g.perfect),
        "n21": g.tally["21"], "n777": g.tally["777"], "n5": g.tally["5"], "n521": g.tally["521"],
        "longestStreak": g.longest_streak, "ptsStreak": g.pts_streak, "scoringEvents": g.clears,
        "isolated": sum(1 for c in chains if c == 1), "chains2": sum(1 for c in chains if c == 2),
        "chains3": sum(1 for c in chains if c == 3), "chains4": sum(1 for c in chains if c == 4),
        "chains4plus": sum(1 for c in chains if c >= 4), "chains5plus": sum(1 for c in chains if c >= 5),
        "avoidableBusts": g.avoidable_busts, "unavoidableBusts": g.busts - g.avoidable_busts,
        "firstBustCard": g.first_bust_card, "cardsScored": g.cards_scored, "cardsStranded": g.cards_stranded,
        "cardsHeld": g.cards_held, "cardsBusted": g.cards_busted, "failed": 0,
    }


def verify_bust(set_name: str, rows: List[Dict], notes: List[str]) -> None:
    df, deck_problems = load_deck_file("bust", set_name, TRIUMPH_RULES)
    if deck_problems:
        notes.append("bust deck file problems: " + "; ".join(deck_problems))
    decks = df["decks"]

    # Recorded results. The replay files replays/<set>/bust/<engine>.jsonl belong to results/<set>/bust-head.json
    # ONLY: other bust-*.json files of the set (e.g. bust-lastgen-<commit>.json) reuse engine NAMES ("optimal") for
    # other engine versions and have no replays, so they are listed as not verifiable instead of being merged in.
    recorded: Dict[str, Dict] = {}
    head = os.path.join(AUDIT, "results", set_name, "bust-head.json")
    for p in sorted(glob.glob(os.path.join(AUDIT, "results", set_name, "bust-*.json"))):
        with open(p) as f:
            res = json.load(f)
        if res.get("rulesVersion") != TRIUMPH_RULES_VERSION:
            notes.append(f"{os.path.basename(p)}: rulesVersion {res.get('rulesVersion')} != {TRIUMPH_RULES_VERSION}")
        if res.get("deckFile", {}).get("setHash") not in (None, df["setHash"]):
            notes.append(f"{os.path.basename(p)}: deckFile.setHash differs from the deck file")
        if os.path.abspath(p) != os.path.abspath(head):
            notes.append(f"bust: {os.path.basename(p)} (engines {', '.join(e['name'] for e in res['engines'])}, "
                         f"commit {res.get('commit')}) has no replay files: not verifiable here")
            continue
        fields = res["recordFields"]
        n = len(fields)
        for e in res["engines"]:
            recs = [dict(zip(fields, e["records"][i * n:(i + 1) * n])) for i in range(len(e["records"]) // n)]
            recorded[e["name"]] = {"file": os.path.basename(p), "records": recs, "scores": e.get("scores")}
    if not recorded:
        notes.append(f"bust: {os.path.relpath(head, AUDIT)} missing")

    replay_engines = set()
    for path in sorted(glob.glob(os.path.join(AUDIT, "replays", set_name, "bust", "*.jsonl"))):
        with open(path) as f:
            lines = [json.loads(x) for x in f if x.strip()]
        for rep in lines:
            eng = rep["engine"]
            replay_engines.add(eng)
            idx = rep["index"]
            row = OrderedDict(mode="bust", engine=eng, index=idx, deck_id="", status="OK", mismatched_fields="",
                              detail="", notes="")
            rows.append(row)
            if not (0 <= idx < len(decks)):
                row.update(status="DECK_ERROR", detail=f"index {idx} outside the deck file")
                continue
            deck = decks[idx]
            row["deck_id"] = deck["id"]
            cards = [int(x) for x in rep["cards"].split(",")] if rep["cards"] else []
            moves = [int(x) for x in rep["moves"].split(",")] if rep["moves"] else []
            if rep.get("set") != df["name"]:
                row.update(status="DECK_ERROR", detail=f"replay set {rep.get('set')} != deck file {df['name']}")
                continue
            if deck_composition_ok(deck["ranks"], TRIUMPH_RULES):
                row.update(status="DECK_ERROR", detail="deck composition wrong")
                continue
            if cards != deck["ranks"][:len(cards)]:
                k = next((i for i, (a, c) in enumerate(zip(cards, deck["ranks"])) if a != c), min(len(cards), 52))
                row.update(status="DECK_ERROR", detail=f"replay cards differ from the deck file at card {k + 1}")
                continue
            if len(moves) != len(cards):
                row.update(status="DECK_ERROR", detail=f"{len(cards)} cards but {len(moves)} moves")
                continue

            g = Game(TRIUMPH_RULES)
            err = None
            for k, (card, m) in enumerate(zip(cards, moves)):
                try:
                    hold, target = decode_move(m)
                    g.play(card, target, hold)
                except IllegalMove as ex:
                    err = f"card {k + 1} (rank {card}, move {m}): {ex}"
                    break
            if err:
                row.update(status="TERMINAL_ERROR" if "after the game ended" in err else "ILLEGAL", detail=err)
                continue
            if not g.ended:
                row.update(status="TERMINAL_ERROR",
                           detail=f"replay stops after {len(cards)} cards with {g.busts} busts (game not over)")
                continue

            ref = bust_reference_record(g)
            rec_eng = recorded.get(eng)
            if rec_eng is None or idx >= len(rec_eng["records"]):
                row.update(status="RECORD_ERROR", detail="no recorded result for this engine/index")
                continue
            rec = rec_eng["records"][idx]
            req = [k for k in BUST_REQUIRED if rec.get(k) != ref[k]]
            if rep.get("score") != rec.get("score"):
                req.append("replay.score")
            if rec_eng["scores"] is not None and rec_eng["scores"][idx] != rec.get("score"):
                req.append("results.scores[]")
            extra = [k for k in BUST_EXTRA if k in rec and rec.get(k) != ref[k]]
            if req or extra:
                row["status"] = "MISMATCH" if req else "MISMATCH_EXTRA"
                row["mismatched_fields"] = " ".join(req + extra)
                row["detail"] = "; ".join(f"{k}: recorded {rec.get(k)} ref {ref.get(k)}" for k in req + extra
                                          if k in ref)
            row["notes"] = f"ref score {ref['score']} busts {ref['busts']} holds {ref['holds']}"

    missing = sorted(set(recorded) - replay_engines)
    if missing:
        notes.append("bust: recorded engines without replay files (not verifiable here): " + ", ".join(
            f"{m} [{recorded[m]['file']}]" for m in missing))
    for eng in sorted(replay_engines & set(recorded)):
        n_rep = sum(1 for r in rows if r["mode"] == "bust" and r["engine"] == eng)
        if n_rep != len(recorded[eng]["records"]):
            notes.append(f"bust {eng}: {n_rep} replays but {len(recorded[eng]['records'])} recorded games")


# ----------------------------------------------------------------------------------------------------------------------
# Mode undo (21 Blitz)
# ----------------------------------------------------------------------------------------------------------------------

class TraceError(Exception):
    def __init__(self, status: str, msg: str):
        super().__init__(msg)
        self.status = status


def simulate_undo(cards: List[int], steps: List[Dict], alts: Dict[int, int]) -> Tuple[Dict, List[str]]:
    """Replay one Blitz trace. ``alts[k]`` = re-placement target of card k-1 for a step k flagged 'recovered'.
    Returns (reference record, soft notes). Raises TraceError for illegal / terminal problems."""
    g = Game(BLITZ_RULES)
    soft: List[str] = []
    n = len(steps)
    undos = replaces = peeks = peek_changes = recoveries = considered = forced = 0
    last_kind: Optional[str] = None
    for k, st in enumerate(steps):
        card = st["card"]
        if g.ended:
            raise TraceError("TERMINAL_ERROR", f"step {k + 1}: move after the game ended ({g.end_reason})")
        try:
            hold, target = decode_move(st["move"])
        except IllegalMove as ex:
            raise TraceError("ILLEGAL", f"step {k + 1}: {ex}")
        if hold != -1:
            raise TraceError("ILLEGAL", f"step {k + 1}: Hold in 21 Blitz (maxHolds 0)")

        # --- recovery: undo the previous card's (plain) placement and re-place it at alts[k] ---
        if st.get("recovered"):
            if k == 0 or k not in alts:
                raise TraceError("ILLEGAL", f"step {k + 1}: recovery with no previous card")
            if last_kind != "stay":
                raise TraceError("ILLEGAL", f"step {k + 1}: recovery undoes a '{last_kind}' placement "
                                            f"(undo only after a plain placement: undo.afterClear/afterBust false)")
            g.restore(snap_before_prev)
            orig_prev = steps[k - 1]["move"] % 8
            if alts[k] == orig_prev:
                raise TraceError("ILLEGAL", f"step {k + 1}: re-placement identical to the original")
            # soft check: on the ORIGINAL board every placement of this card busts (why recovery was considered)
            chk = Game(BLITZ_RULES)
            chk.restore(snap_before_prev)
            chk.place(steps[k - 1]["card"], orig_prev)
            if any(not chk.would_bust(card, c) for c in range(4)):
                soft.append(f"step {k + 1}: recovered although the card had a non-busting placement")
            res_prev = g.place(steps[k - 1]["card"], alts[k])
            if res_prev.ended:
                raise TraceError("TERMINAL_ERROR", f"step {k + 1}: re-placed card ended the game")
            undos += 1
            replaces += 1
            recoveries += 1
        if "recovery" in st:
            considered += 1
            if not st.get("recovered") and any(not g.would_bust(card, c) for c in range(4)):
                soft.append(f"step {k + 1}: recovery considered although a non-busting placement existed")

        # --- peek: provisional reversible placement, next card revealed, optional undo + re-place ---
        prov = st.get("provisional", -1)
        if prov is not None and prov != -1:
            peeks += 1
            if k == n - 1 or g.cards_played + 1 >= g.deck_size:
                raise TraceError("ILLEGAL", f"step {k + 1}: peek on the last card (no next card)")
            if not (0 <= prov < 4):
                raise TraceError("ILLEGAL", f"step {k + 1}: provisional column {prov} out of range")
            chk = Game(BLITZ_RULES)
            chk.restore(g.snapshot())
            pr = chk.place(card, prov)
            if pr.kind != "stay" or pr.ended:
                raise TraceError("ILLEGAL", f"step {k + 1}: provisional placement is a '{pr.kind}' (not reversible)")
            if st.get("known", -1) != cards[k + 1]:
                soft.append(f"step {k + 1}: known={st.get('known')} but next card is {cards[k + 1]}")
        if st.get("undo"):
            if prov is None or prov == -1:
                soft.append(f"step {k + 1}: undo without a provisional placement")
            elif prov == target:
                soft.append(f"step {k + 1}: undo back to the same column")
            undos += 1
            replaces += 1
            peek_changes += 1

        # --- the final placement of this card (deferred if the NEXT step re-places it) ---
        snap_before_prev = g.snapshot()
        avoidable_before = g.bust_is_avoidable(card)
        try:
            res = g.place(card, target)
        except IllegalMove as ex:
            raise TraceError("ILLEGAL", f"step {k + 1}: {ex}")
        if res.kind == "bust" and not avoidable_before:
            forced += 1
        last_kind = res.kind if not res.ended else "terminal"
    if not g.ended:
        raise TraceError("TERMINAL_ERROR", f"trace stops after {n} cards with {g.busts} busts (game not over)")

    t = elapsed_tenths(g.cards_played, undos, replaces)
    time_award = blitz_time_award(BLITZ_RULES, t, g.cards_played, g.completed)
    ref = {
        "score": g.score, "ptsHands": g.pts_hands, "ptsStreak": g.pts_streak, "ptsTerminal": g.pts_terminal,
        "busts": g.busts, "completed": b(g.completed), "perfect": b(g.perfect), "noBust": b(g.no_bust),
        "wildClears": g.tally["wild"], "clears": g.clears, "longestStreak": g.longest_streak,
        "timeAward": time_award, "displayed": g.score + time_award,
        "cardsPlayed": g.cards_played, "timeSec": t / 10, "timeUp": b(t >= 10 * BLITZ_RULES["blitz"]["time"]["limitSec"]),
        "undos": undos, "peeks": peeks, "peekChanges": peek_changes, "recoveries": recoveries,
        "recoveriesConsidered": considered, "forcedBusts": forced, "avoidableBusts": g.busts - forced, "failed": 0,
    }
    if ref["timeUp"]:
        soft.append("clock ran out under the time model: TIME_UP ending is not specified by the sources")
    return ref, soft


def compare_undo(rec: Dict, ref: Dict) -> Tuple[List[str], List[str]]:
    req = [k for k in UNDO_REQUIRED if rec.get(k) != ref[k]]
    extra = []
    for k in UNDO_EXTRA:
        if k == "timeSec":
            if abs(float(rec.get(k, -1)) - ref[k]) > 1e-6:
                extra.append(k)
        elif rec.get(k) != ref[k]:
            extra.append(k)
    return req, extra


def verify_undo(set_name: str, rows: List[Dict], notes: List[str]) -> None:
    df, deck_problems = load_deck_file("undo", set_name, BLITZ_RULES)
    if deck_problems:
        notes.append("undo deck file problems: " + "; ".join(deck_problems))
    by_id = {d["id"]: d for d in df["decks"]}

    res_path = os.path.join(AUDIT, "results", set_name, "undo.json")
    results = None
    if os.path.exists(res_path):
        with open(res_path) as f:
            results = json.load(f)
        if results.get("rulesVersion") != BLITZ_RULES_VERSION:
            notes.append(f"undo.json: rulesVersion {results.get('rulesVersion')} != {BLITZ_RULES_VERSION}")
        if results.get("recordFields") != UNDO_FIELDS:
            notes.append("undo.json: recordFields differ from the documented order: " + str(results.get("recordFields")))
        tm = results.get("timeModel", {})
        want = {"limitSec": 180, "pointsPerSecond": 10, "secondsPerCard": TIME_MODEL_TENTHS["perCard"] / 10,
                "secondsPerUndo": TIME_MODEL_TENTHS["perUndo"] / 10,
                "secondsPerReplace": TIME_MODEL_TENTHS["perReplace"] / 10}
        diff = {k: (tm.get(k), v) for k, v in want.items() if tm.get(k) != v}
        if diff:
            notes.append(f"undo.json: timeModel differs from the documented ASSUMED model: {diff}")
        if results.get("deckFile", {}).get("setHash") not in (None, df["setHash"]):
            notes.append("undo.json: deckFile.setHash differs from the deck file")
    fields = results["recordFields"] if results else UNDO_FIELDS
    arm_records = {}
    if results:
        for a in results["arms"]:
            arm_records[a["arm"]] = dict(zip(a["decks"], a["records"]))

    for path in sorted(glob.glob(os.path.join(AUDIT, "replays", set_name, "undo", "*.jsonl"))):
        arm = os.path.basename(path)[:-len(".jsonl")]
        arm_name = arm.split("__", 1)[1] if "__" in arm else arm
        with open(path) as f:
            traces = [json.loads(x) for x in f if x.strip()]
        for i, tr in enumerate(traces):
            row = OrderedDict(mode="undo", engine=arm, index=i, deck_id=tr.get("deck", ""), status="OK",
                              mismatched_fields="", detail="", notes="")
            rows.append(row)
            deck = by_id.get(tr.get("deck"))
            if deck is None:
                row.update(status="DECK_ERROR", detail="deck id not in the deck file")
                continue
            row["index"] = df["decks"].index(deck)
            if tr.get("error") is not None or tr.get("record") is None:
                row.update(status="RECORD_ERROR", detail=f"trace error: {tr.get('error')}")
                continue
            rec = dict(zip(fields, tr["record"]))
            steps = tr["steps"]
            cards = [s["card"] for s in steps]
            if cards != deck["ranks"][:len(cards)]:
                k = next((j for j, (a, c) in enumerate(zip(cards, deck["ranks"])) if a != c), min(len(cards), 52))
                row.update(status="DECK_ERROR", detail=f"trace cards differ from the deck file at card {k + 1}")
                continue
            file_note = ""
            if arm_name in arm_records:
                frec = arm_records[arm_name].get(tr["deck"])
                if frec is None:
                    file_note = "deck missing from undo.json arm records; "
                elif list(frec) != list(tr["record"]):
                    file_note = "trace record differs from undo.json record; "
            if rec.get("failed"):
                row.update(status="RECORD_ERROR", detail="record flagged failed")
                continue

            rec_steps = [k for k, s in enumerate(steps) if s.get("recovered")]
            if len(rec_steps) > 6:
                row.update(status="RECORD_ERROR", detail=f"{len(rec_steps)} recovered steps: reconstruction too large")
                continue
            choices = []
            for k in rec_steps:
                orig = steps[k - 1]["move"] % 8 if k > 0 else -1
                choices.append([c for c in range(4) if c != orig])
            matches, best = [], None
            first_error: Optional[TraceError] = None
            for combo in itertools.product(*choices) if rec_steps else [()]:
                alts = dict(zip(rec_steps, combo))
                try:
                    ref, soft = simulate_undo(cards, steps, alts)
                except TraceError as ex:
                    first_error = first_error or ex
                    continue
                req, extra = compare_undo(rec, ref)
                cand = (len(req), len(extra), alts, ref, soft, req, extra)
                if best is None or cand[:2] < best[:2]:
                    best = cand
                if not req:
                    matches.append(cand)
            if best is None:
                row.update(status=first_error.status, detail=str(first_error))
                continue
            chosen = min(matches, key=lambda c: c[1]) if matches else best
            _, _, alts, ref, soft, req, extra = chosen
            bad = req + extra
            if req:
                row["status"] = "MISMATCH"
            elif extra:
                row["status"] = "MISMATCH_EXTRA"
            elif rec_steps:
                row["status"] = "OK_RECONSTRUCTED"
            if bad:
                row["mismatched_fields"] = " ".join(bad)
                row["detail"] = "; ".join(f"{k}: recorded {rec.get(k)} ref {ref.get(k)}" for k in bad)
            nt = file_note
            if rec_steps:
                desc = ", ".join(f"step {k + 1}: card {k} re-placed on column {a}" for k, a in alts.items())
                nt += f"reconstruction ({len(matches)} of {len(list(itertools.product(*choices)))} alternatives " \
                      f"reproduce the record): {desc}; "
            if soft:
                nt += "trace notes: " + " | ".join(soft) + "; "
            nt += f"ref displayed {ref['displayed']} score {ref['score']} time {ref['timeSec']}s"
            row["notes"] = nt


# ----------------------------------------------------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--set", required=True, choices=["smoke", "final"])
    ap.add_argument("--out", default=None, help="CSV path (default product-audit/reference/verify-<set>.csv)")
    args = ap.parse_args()

    rows: List[Dict] = []
    notes: List[str] = []
    if glob.glob(os.path.join(AUDIT, "replays", args.set, "bust", "*.jsonl")):
        verify_bust(args.set, rows, notes)
    else:
        notes.append("no bust replays found")
    if glob.glob(os.path.join(AUDIT, "replays", args.set, "undo", "*.jsonl")):
        verify_undo(args.set, rows, notes)
    else:
        notes.append("no undo traces found")

    out = args.out or os.path.join(HERE, f"verify-{args.set}.csv")
    with open(out, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["mode", "engine", "index", "deck_id", "status", "mismatched_fields",
                                          "detail", "notes"])
        w.writeheader()
        for r in rows:
            w.writerow(r)

    print(f"verify_replays --set {args.set}: {len(rows)} replays -> {os.path.relpath(out, os.path.dirname(AUDIT))}")
    by_eng: Dict[Tuple[str, str], Counter] = {}
    for r in rows:
        by_eng.setdefault((r["mode"], r["engine"]), Counter())[r["status"]] += 1
    for (mode, eng), c in sorted(by_eng.items()):
        print(f"  {mode:4s} {eng:40s} " + "  ".join(f"{s}={n}" for s, n in sorted(c.items())))
    bad = [r for r in rows if r["status"] not in GOOD]
    recon = [r for r in rows if r["status"] == "OK_RECONSTRUCTED"]
    if recon:
        print("verified by reconstruction (recovered steps):")
        for r in recon:
            print(f"  {r['mode']} {r['engine']} {r['deck_id']}: {r['notes']}")
    if notes:
        print("notes:")
        for n in notes:
            print("  " + n)
    if bad:
        print(f"{len(bad)} replay(s) NOT verified:")
        for r in bad:
            print(f"  {r['mode']} {r['engine']} #{r['index']} {r['deck_id']}: {r['status']} "
                  f"[{r['mismatched_fields']}] {r['detail']}")
        return 1
    print("all replays verified")
    return 0


if __name__ == "__main__":
    sys.exit(main())
