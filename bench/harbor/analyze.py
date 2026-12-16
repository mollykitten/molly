#!/usr/bin/env python3
"""Turn a results directory into numbers: pass rates, the paired table, an exact sign test, cost and tokens.

    python3 bench/harbor/analyze.py <results dir> [--json out.json]

Reads ``<dir>/jobs/<arm>/<task>-r<k>/<task>__*/{result.json,agent/tally.json}``. Standard library only.

Pre-registered rules (also written in bench/harbor/README.md before the run):
* A trial passes when the verifier reward is 1.0. A trial that raised an *infrastructure* exception before the agent
  started (the container, the upload, the dependency install) is neither a pass nor a fail: the task is dropped from the
  paired analysis for that repeat and listed. Agent-side errors (the agent exited non-zero, a timeout, an error event
  from the provider) are failures of the arm.
* Pairing is by (task, repeat). The paired table and the sign test use the per-pair outcome; the pass rate per arm is the
  mean over repeats of the per-repeat pass rate, with the spread (min..max) over repeats.
* The sign test is exact and two-sided on the discordant pairs (only-molly versus only-stock), i.e. McNemar's exact test.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import defaultdict
from math import comb
from pathlib import Path

ARMS = ("stock", "molly")
INFRA = {"EnvironmentStartTimeoutError", "AgentSetupTimeoutError", "RuntimeError", "DockerError", "EnvironmentBuildError"}


def load(root: Path) -> list[dict]:
    rows = []
    for result in sorted(root.glob("jobs/*/*/*__*/result.json")):
        arm = result.relative_to(root).parts[1]
        job = result.relative_to(root).parts[2]
        task, _, repeat = job.rpartition("-r")
        data = json.loads(result.read_text())
        rewards = (data.get("verifier_result") or {}).get("rewards") or {}
        exception = (data.get("exception_info") or {}).get("exception_type")
        tally_path = result.parent / "agent" / "tally.json"
        tally = json.loads(tally_path.read_text()) if tally_path.exists() else None
        started, finished = data.get("started_at"), data.get("finished_at")
        agent = data.get("agent_execution") or {}
        rows.append(
            {
                "arm": arm,
                "task": task,
                "repeat": int(repeat),
                "trial": result.parent.name,
                "reward": rewards.get("reward"),
                "exception": exception,
                "cost": tally["cost"] if tally else None,
                "tokens": tally["tokens"] if tally else None,
                "child_sessions": tally["child_sessions"] if tally else None,
                "models": (tally["models"] + tally["background_models"]) if tally else None,
                "agent_seconds": seconds(agent.get("started_at"), agent.get("finished_at")),
                "total_seconds": seconds(started, finished),
            }
        )
    return rows


def seconds(start: str | None, end: str | None) -> float | None:
    if not start or not end:
        return None
    from datetime import datetime

    parse = lambda text: datetime.fromisoformat(text.replace("Z", "+00:00"))
    return (parse(end) - parse(start)).total_seconds()


def outcome(row: dict) -> str:
    if row["reward"] is not None and row["exception"] in (None, "NonZeroAgentExitCodeError", "AgentTimeoutError"):
        return "pass" if row["reward"] >= 1.0 else "fail"
    if row["reward"] is not None:
        return "pass" if row["reward"] >= 1.0 else "fail"
    return "infra"


def sign_test(only_molly: int, only_stock: int) -> float:
    n = only_molly + only_stock
    if n == 0:
        return 1.0
    k = min(only_molly, only_stock)
    return min(1.0, 2 * sum(comb(n, i) for i in range(k + 1)) / 2**n)


def analyze(rows: list[dict]) -> dict:
    cell = {(r["arm"], r["task"], r["repeat"]): r for r in rows}
    pairs = sorted({(r["task"], r["repeat"]) for r in rows})
    table = {"both pass": [], "only molly": [], "only stock": [], "both fail": []}
    dropped = []
    for task, repeat in pairs:
        stock, molly = cell.get(("stock", task, repeat)), cell.get(("molly", task, repeat))
        if not stock or not molly or outcome(stock) == "infra" or outcome(molly) == "infra":
            dropped.append({"task": task, "repeat": repeat})
            continue
        key = {
            (True, True): "both pass",
            (True, False): "only stock",
            (False, True): "only molly",
            (False, False): "both fail",
        }[(outcome(stock) == "pass", outcome(molly) == "pass")]
        table[key].append(f"{task}#r{repeat}")

    counted = {(p.rsplit("#r", 1)[0], int(p.rsplit("#r", 1)[1])) for group in table.values() for p in group}
    per_arm = {}
    for arm in ARMS:
        by_repeat = defaultdict(list)
        for pair in pairs:
            row = cell.get((arm, *pair))
            if pair in counted and row:
                by_repeat[pair[1]].append(1.0 if outcome(row) == "pass" else 0.0)
        rates = [statistics.mean(v) for _, v in sorted(by_repeat.items())]
        mine = [r for r in rows if r["arm"] == arm]
        per_arm[arm] = {
            "pass_rate_by_repeat": rates,
            "pass_rate_mean": statistics.mean(rates) if rates else None,
            "pass_rate_spread": [min(rates), max(rates)] if rates else None,
            "cost_total": sum(r["cost"] or 0 for r in mine),
            "cost_per_trial": statistics.mean([r["cost"] or 0 for r in mine]) if mine else None,
            "tokens_total": {k: sum((r["tokens"] or {}).get(k, 0) for r in mine) for k in ("input", "output", "reasoning", "cache_read", "cache_write")},
            "agent_seconds_mean": statistics.mean([r["agent_seconds"] for r in mine if r["agent_seconds"]] or [0]),
        }
    p = sign_test(len(table["only molly"]), len(table["only stock"]))
    return {"table": table, "dropped": dropped, "per_arm": per_arm, "sign_test_p": p, "n_pairs": sum(len(v) for v in table.values())}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    rows = load(args.root)
    result = {"trials": rows, **analyze(rows)}
    if args.json:
        args.json.write_text(json.dumps(result, indent=2) + "\n")
    for row in rows:
        print(f"{row['arm']:6} {row['task']:28} r{row['repeat']} reward={row['reward']} exc={row['exception']} cost={row['cost']} s={row['agent_seconds']}")
    print(json.dumps({k: v for k, v in result.items() if k != "trials"}, indent=2))


if __name__ == "__main__":
    main()
