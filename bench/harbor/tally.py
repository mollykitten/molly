"""Whole-session cost and tokens of one trial, read from what the agent left in /logs/agent.

Harbor only sees the root session's ``step_finish`` events. Molly's subagents (scout, implementer, ...) are child
sessions and its judge is a background call, so neither shows up there. This reads the session database (every session of
the trial, children included; the database belongs to this one trial) and, when there is one, molly's routing ledger
(``background`` lines only: ``session`` lines are cumulative copies of what the database already holds).
"""

import json
import shutil
import sqlite3
import tempfile
from pathlib import Path


def tally(agent_dir: Path) -> dict:
    out = {
        "cost": 0.0,
        "tokens": {"input": 0, "output": 0, "reasoning": 0, "cache_read": 0, "cache_write": 0},
        "sessions": 0,
        "child_sessions": 0,
        "models": [],
        "agents": [],
        "background_cost": 0.0,
        "background_models": [],
    }
    models: set[str] = set()
    for db in sorted((agent_dir / "opencode-v2" / "xdg-data" / "opencode").glob("*.db")):
        with tempfile.TemporaryDirectory(prefix="bench-db-") as temp:
            # Copy the database with its write-ahead log so sqlite sees the last, un-checkpointed writes.
            for suffix in ("", "-wal", "-shm"):
                source = Path(str(db) + suffix)
                if source.exists():
                    shutil.copy(source, Path(temp) / (db.name + suffix))
            con = sqlite3.connect(str(Path(temp) / db.name))
            rows = con.execute(
                "select parent_id, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read,"
                " tokens_cache_write, model, agent from session_v2"
            ).fetchall()
            con.close()
        for parent, cost, tin, tout, tre, tcr, tcw, model, agent in rows:
            out["sessions"] += 1
            out["child_sessions"] += 1 if parent else 0
            out["cost"] += cost or 0
            for key, value in zip(("input", "output", "reasoning", "cache_read", "cache_write"), (tin, tout, tre, tcr, tcw)):
                out["tokens"][key] += value or 0
            if model:
                parsed = json.loads(model)
                models.add(f"{parsed.get('providerID')}/{parsed.get('id')}")
            if agent and agent not in out["agents"]:
                out["agents"].append(agent)
    out["models"] = sorted(models)
    ledger = agent_dir / "molly-home" / "routing" / "ledger.jsonl"
    if ledger.exists():
        background: set[str] = set()
        for line in ledger.read_text().splitlines():
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry.get("kind") == "background":
                out["background_cost"] += entry.get("cost") or 0
                if entry.get("model"):
                    background.add(entry["model"])
        out["background_models"] = sorted(background)
        out["cost"] += out["background_cost"]
    return out
