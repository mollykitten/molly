#!/usr/bin/env python3
"""Pick the Terminal-Bench 2.0 tasks for the paired run: a recorded filter, then a seeded stratified draw.

    harbor datasets download terminal-bench@2.0 -o <dir>
    <harbor's python> bench/harbor/select_tasks.py <dir>/terminal-bench -n 30 --seed 20261203 --out bench/harbor/tasks-selected.json

Needs Python 3.11+ (``tomllib``); Harbor's own interpreter has it.

Sampling frame (what can run here at all, on a 24 GB Mac, amd64 images under emulation, two containers at a time):
  * agent timeout <= MAX_TIMEOUT seconds (bounds wall time and the cost of a run that never finishes);
  * memory <= 4 GB and cpus <= 2;
  * not a VM-in-a-container task (qemu, windows install);
  * not excluded afterwards by the oracle check (``--drop`` names tasks whose reference solution fails here).
Stratification: by difficulty, with counts proportional to the frame (at least one of each level present), and inside a
level the draw is spread over categories first (round robin over categories in a seeded random order), so a single
category such as software-engineering cannot take the whole sample.
"""

from __future__ import annotations

import argparse
import json
import random
import tomllib
from collections import defaultdict
from pathlib import Path

MAX_TIMEOUT = 1200
MAX_MEMORY_MB = 4096
MAX_CPUS = 2
VM_TASKS = ("qemu", "windows")


def memory_mb(value) -> int:
    if isinstance(value, (int, float)):
        return int(value)
    text = str(value or "2G").upper()
    return int(float(text[:-1]) * (1024 if text.endswith("G") else 1))


def load(root: Path) -> list[dict]:
    tasks = []
    for path in sorted(root.glob("*/task.toml")):
        data = tomllib.loads(path.read_text())
        env, meta = data.get("environment", {}), data.get("metadata", {})
        tasks.append(
            {
                "name": path.parent.name,
                "difficulty": meta.get("difficulty"),
                "category": meta.get("category"),
                "timeout": data.get("agent", {}).get("timeout_sec"),
                "memory_mb": memory_mb(env.get("memory_mb") or env.get("memory")),
                "cpus": env.get("cpus") or 1,
            }
        )
    return tasks


def reason(task: dict, dropped: set[str]) -> str | None:
    if task["name"] in dropped:
        return "reference solution fails here (oracle check)"
    if task["timeout"] > MAX_TIMEOUT:
        return f"agent timeout {task['timeout']:.0f}s > {MAX_TIMEOUT}s"
    if task["memory_mb"] > MAX_MEMORY_MB or task["cpus"] > MAX_CPUS:
        return f"needs {task['cpus']} cpus / {task['memory_mb']} MB"
    if any(part in task["name"] for part in VM_TASKS):
        return "VM inside a container"
    return None


def allocate(counts: dict[str, int], n: int) -> dict[str, int]:
    total = sum(counts.values())
    quota = {k: max(1, round(n * v / total)) for k, v in counts.items()}
    while sum(quota.values()) > n:
        quota[max(quota, key=quota.get)] -= 1
    while sum(quota.values()) < n:
        quota[max(counts, key=lambda k: counts[k] - quota[k])] += 1
    return {k: min(v, counts[k]) for k, v in quota.items()}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("-n", type=int, required=True)
    parser.add_argument("--seed", type=int, required=True)
    parser.add_argument("--drop", default="", help="comma separated tasks that failed the oracle check")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    dropped = {name for name in args.drop.split(",") if name}
    everything = load(args.root)
    excluded = {t["name"]: r for t in everything if (r := reason(t, dropped))}
    frame = [t for t in everything if t["name"] not in excluded]
    rng = random.Random(args.seed)

    by_level: dict[str, list[dict]] = defaultdict(list)
    for task in frame:
        by_level[task["difficulty"]].append(task)
    quota = allocate({k: len(v) for k, v in by_level.items()}, min(args.n, len(frame)))

    selected = []
    for level in sorted(by_level):
        pools: dict[str, list[dict]] = defaultdict(list)
        for task in sorted(by_level[level], key=lambda t: t["name"]):
            pools[task["category"]].append(task)
        for pool in pools.values():
            rng.shuffle(pool)
        order = sorted(pools)
        rng.shuffle(order)
        chosen = []
        while len(chosen) < quota[level]:
            for category in order:
                if pools[category] and len(chosen) < quota[level]:
                    chosen.append(pools[category].pop())
        selected += chosen

    result = {
        "dataset": "terminal-bench@2.0",
        "seed": args.seed,
        "n": len(selected),
        "rules": {
            "max_agent_timeout_sec": MAX_TIMEOUT,
            "max_memory_mb": MAX_MEMORY_MB,
            "max_cpus": MAX_CPUS,
            "excluded_name_parts": list(VM_TASKS),
            "oracle_dropped": sorted(dropped),
            "stratification": "difficulty, proportional to the frame; inside a level round robin over categories in a seeded order",
        },
        "frame_size": len(frame),
        "quota_by_difficulty": quota,
        "selected": sorted(selected, key=lambda t: t["name"]),
        "excluded": excluded,
    }
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    print(f"frame {len(frame)} of {len(everything)}; selected {len(selected)}; quota {quota}")


if __name__ == "__main__":
    main()
