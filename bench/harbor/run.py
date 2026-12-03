#!/usr/bin/env python3
"""Run Terminal-Bench 2.0 tasks for both arms under a hard spend limit.

    python3 bench/harbor/run.py --out <dir> --tasks fix-git,regex-log --repeats 1 [--arms stock,molly] [--abort-at 19]

A batch is one (task, repeat) with both arms started together, so the two arms of a pair always run side by side.
At most two task containers exist at a time (one per arm). Before every batch the driver

* checks free memory and waits while it is under MIN_FREE_GB,
* reads the key's usage from OpenRouter (the source of truth for spend) and stops when
  ``usage - baseline + RESERVE >= abort_at``, and after the batch reads it again and appends both numbers and the
  per-trial sums to ``<out>/spend.jsonl``,
* scans everything under ``<out>`` for the key (binary-safe) and stops if it is there.

The key is read from a file into the child processes' environment only. It is never printed, logged or written.
Harbor itself refers to it as ``${OPENROUTER_API_KEY}`` and scrubs its jobs directory.

State is the output directory: a (task, repeat) whose two trial results already exist is skipped, so a stopped run
resumes with the same command.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
KEY_FILE = Path(os.environ.get("BENCH_KEY_FILE", "~/.config/opencode/secrets/openrouter.token")).expanduser()
MODEL = "openrouter/deepseek/deepseek-v4-flash"
DATASET = "terminal-bench@2.0"
MIN_FREE_GB = 3.0
RESERVE = 2.0  # worst case of one batch of two trials that the driver is willing to risk before it starts
ARMS = {
    "stock": ("stock:OpenCodeStock", "BENCH_STOCK_BIN"),
    "molly": ("molly:OpenCodeMolly", "BENCH_MOLLY_BIN"),
}


def read_key() -> str:
    return KEY_FILE.read_text().strip()


def usage(key: str) -> float:
    if os.environ.get("BENCH_NO_USAGE"):  # driver test with a fake key: no network, no spend
        return 0.0
    request = urllib.request.Request("https://openrouter.ai/api/v1/key", headers={"Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return float(json.load(response)["data"]["usage"])


def free_gb() -> float:
    text = subprocess.run(["vm_stat"], capture_output=True, text=True).stdout
    page = int(text.split("page size of ")[1].split(" ")[0])
    pages = {}
    for line in text.splitlines():
        if line.startswith("Pages") and ":" in line:
            name, value = line.split(":", 1)
            pages[name.strip()] = int(value.strip().rstrip("."))
    return (pages["Pages free"] + pages["Pages inactive"] + pages["Pages speculative"]) * page / 1e9


def wait_for_memory() -> None:
    while (gb := free_gb()) < MIN_FREE_GB:
        print(f"[memory] {gb:.1f} GB available, waiting for {MIN_FREE_GB} GB", flush=True)
        time.sleep(30)


def key_in_tree(root: Path, key: str) -> list[str]:
    needle = key.encode()
    return [str(p) for p in root.rglob("*") if p.is_file() and needle in p.read_bytes()]


def trial_dirs(out: Path, arm: str, task: str, repeat: int) -> list[Path]:
    return sorted((out / "jobs" / arm / f"{task}-r{repeat}").glob(f"{task}__*"))


def done(out: Path, task: str, repeat: int, arms: list[str]) -> bool:
    return all(any((d / "result.json").exists() for d in trial_dirs(out, arm, task, repeat)) for arm in arms)


def start(out: Path, key: str, arm: str, task: str, repeat: int, bins: dict[str, str]) -> subprocess.Popen:
    agent, _ = ARMS[arm]
    env = {**os.environ, "OPENROUTER_API_KEY": key, "PYTHONPATH": str(HERE)}
    logs = out / "driver-logs"
    logs.mkdir(parents=True, exist_ok=True)
    command = [
        "harbor", "run", "-d", DATASET, "-i", task, "-m", MODEL,
        "--agent-import-path", agent,
        "--ak", f"binary_path={bins[arm]}",
        "--ae", "OPENROUTER_API_KEY=${OPENROUTER_API_KEY}",
        "-o", str(out / "jobs" / arm), "--job-name", f"{task}-r{repeat}",
        "-n", "1", "-k", "1", "-r", "0", "-y", "-q",
    ]
    log = open(logs / f"{arm}-{task}-r{repeat}.log", "wb")
    return subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT)


def trial_cost(out: Path, arm: str, task: str, repeat: int) -> float:
    total = 0.0
    for directory in trial_dirs(out, arm, task, repeat):
        tally = directory / "agent" / "tally.json"
        if tally.exists():
            total += json.loads(tally.read_text())["cost"]
    return total


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--tasks", required=True, help="comma separated Terminal-Bench 2.0 task names")
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--first-repeat", type=int, default=1, help="repeat numbering starts here")
    parser.add_argument("--arms", default="stock,molly")
    parser.add_argument("--abort-at", type=float, default=19.0, help="stop when this much has been spent in total")
    parser.add_argument("--spent-before", type=float, default=0.0, help="spend of earlier steps of the same budget")
    parser.add_argument("--stock-bin", default=os.environ.get("BENCH_STOCK_BIN"))
    parser.add_argument("--molly-bin", default=os.environ.get("BENCH_MOLLY_BIN"))
    args = parser.parse_args()

    arms = args.arms.split(",")
    bins = {"stock": args.stock_bin, "molly": args.molly_bin}
    for arm in arms:
        if not bins[arm] or not Path(bins[arm]).is_file():
            sys.exit(f"--{arm}-bin: a linux binary is required")
    args.out.mkdir(parents=True, exist_ok=True)
    key = read_key()
    baseline_file = args.out / "baseline.json"
    if baseline_file.exists():
        baseline = json.loads(baseline_file.read_text())["usage"]
    else:
        baseline = usage(key)
        baseline_file.write_text(json.dumps({"usage": baseline, "t": time.time()}))
    spend_log = args.out / "spend.jsonl"
    tasks = args.tasks.split(",")

    for repeat in range(args.first_repeat, args.first_repeat + args.repeats):
        for task in tasks:
            if done(args.out, task, repeat, arms):
                continue
            wait_for_memory()
            before = usage(key)
            spent = args.spent_before + before - baseline
            if spent + RESERVE >= args.abort_at:
                print(f"[budget] spent ${spent:.2f}, a batch could reach ${args.abort_at}: stopping", flush=True)
                return 3
            print(f"[batch] {task} r{repeat} arms={arms} spent so far ${spent:.3f}", flush=True)
            processes = [start(args.out, key, arm, task, repeat, bins) for arm in arms]
            for process in processes:
                process.wait()
            time.sleep(5)  # the usage figure lags the last requests a little
            after = usage(key)
            record = {
                "task": task,
                "repeat": repeat,
                "usage_before": before,
                "usage_after": after,
                "delta": after - before,
                "cumulative": args.spent_before + after - baseline,
                "per_trial_cost": {arm: trial_cost(args.out, arm, task, repeat) for arm in arms},
                "t": time.time(),
            }
            with spend_log.open("a") as handle:
                handle.write(json.dumps(record) + "\n")
            print(f"[batch] delta ${record['delta']:.4f} (trials report {sum(record['per_trial_cost'].values()):.4f}), "
                  f"cumulative ${record['cumulative']:.3f}", flush=True)
            if leaked := key_in_tree(args.out, key):
                print(f"[secret] the key is in {len(leaked)} file(s) under the output directory; stopping", flush=True)
                for path in leaked:
                    print("   ", path, flush=True)
                return 4
            if record["cumulative"] >= args.abort_at:
                print(f"[budget] ${record['cumulative']:.2f} reached ${args.abort_at}: stopping", flush=True)
                return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
