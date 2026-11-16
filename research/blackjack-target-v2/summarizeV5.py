"""Aggregate checkpointed paired shoes and export terminal scores for inspection."""

import argparse
import csv
import glob
import hashlib
import json
import math
from pathlib import Path
from statistics import fmean, stdev, median, NormalDist


def paired(differences):
    mean = fmean(differences)
    se = stdev(differences) / math.sqrt(len(differences))
    return {
        "mean": mean,
        "ci95": [mean - 1.96 * se, mean + 1.96 * se],
        "ci95_family5": [mean - NormalDist().inv_cdf(1 - 0.05 / 10) * se, mean + NormalDist().inv_cdf(1 - 0.05 / 10) * se],
        "candidate_only": sum(d > 0 for d in differences),
        "control_only": sum(d < 0 for d in differences),
    }


def summarize(paths, expected, output):
    shards = [json.loads(Path(p).read_text()) for p in sorted(glob.glob(paths)) if not p.endswith(".models.json")]
    if not shards:
        raise ValueError("No completed shards")
    config = {k: v for k, v in shards[0]["config"].items() if k not in ("start", "size")}
    rows = []
    for shard in shards:
        setup = shard["config"]
        if {k: v for k, v in setup.items() if k not in ("start", "size")} != config:
            raise ValueError("Mixed configurations")
        if [r["seed"] for r in shard["rows"]] != list(range(setup["start"], setup["start"] + setup["size"])):
            raise ValueError("Incomplete or out-of-sequence shard")
        rows.extend(shard["rows"])
    rows.sort(key=lambda row: row["seed"])
    if len(rows) != expected or [r["seed"] for r in rows] != list(range(rows[0]["seed"], rows[0]["seed"] + expected)):
        raise ValueError("Expected a complete, unique, contiguous seed range")
    names = config["names"]
    baseline = [r["results"]["combined"] for r in rows]
    csv_files = []
    for offset in range(0, len(rows), 2500):
        path = output.with_name(f"{output.stem}-scores-{offset // 2500}.csv")
        with path.open("w", newline="") as f:
            writer = csv.writer(f, lineterminator="\n")
            writer.writerow(["seed", *names])
            writer.writerows([row["seed"], *(row["results"][name]["score"] for name in names)] for row in rows[offset:offset + 2500])
        csv_files.append({"file": path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    report = {}
    for name in names:
        sample = [r["results"][name] for r in rows]
        score = [x["score"] for x in sample]
        bet_calls = sum(x["betCalls"] for x in sample)
        act_calls = sum(x["actCalls"] for x in sample)
        report[name] = {
            "reached_target": sum(s >= 5000 for s in score),
            "below_2000": sum(s < 2000 for s in score),
            "bankrupt": sum(x["bankrupt"] for x in sample),
            "mean_score": fmean(score),
            "median_score": median(score),
            "p10_score": sorted(score)[max(0, int(len(score) * 0.1) - 1)],
            "worst_score": min(score),
            "max_drawdown": max(x["drawdown"] for x in sample),
            "mean_bankroll": fmean(x["bankroll"] for x in sample),
            "mean_drawdown": fmean(x["drawdown"] for x in sample),
            "mean_bet_ms": sum(x["meanBetMs"] * x["betCalls"] for x in sample) / bet_calls,
            "mean_action_ms": sum(x["meanActMs"] * x["actCalls"] for x in sample) / act_calls,
            "exact_bets": sum(x["exactBets"] for x in sample),
            "late_offers": sum(x["lateOffers"] for x in sample),
            "early_actions": sum(x["earlyActions"] for x in sample),
            "target_delta": paired([int(x["score"] >= 5000) - int(y["score"] >= 5000) for x, y in zip(sample, baseline)]),
            "score_delta": paired([x["score"] - y["score"] for x, y in zip(sample, baseline)]),
            "sub2000_delta": paired([int(x["score"] < 2000) - int(y["score"] < 2000) for x, y in zip(sample, baseline)]),
        }
    output.write_text(json.dumps({"config": config, "shoes": expected, "first_seed": rows[0]["seed"], "last_seed": rows[-1]["seed"], "policies": report, "evidence": csv_files}, indent=2) + "\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("shard_glob")
    cli.add_argument("expected", type=int)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    summarize(args.shard_glob, args.expected, args.output)
