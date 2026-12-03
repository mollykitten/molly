"""Arm 2: molly, built from molly-base, run headless the way a CI job would run it.

What is on, and what is switched off or changed for a container run, and why. Everything not listed here is molly's
shipped default (base prompt and tool prompt, the molly brain as default agent, the team roles, the judge, routing with
its empty default rules, the five experimental flags molly turns on in every build).

Changed, each of them because the shipped behaviour cannot run, or would spend money on something that cannot matter
in one task in a fresh container:

* Sandbox. Molly's sandbox is macOS only (Seatbelt). On linux, with the default configuration, every shell command is
  refused (exit 126), so the agent could not work at all. ``$MOLLY_HOME/sandbox/config.json`` is set to ``mode: off``;
  the task container is the sandbox. The classifier and the sandbox are therefore NOT measured.
* Advisor. The shipped advisor slot resolves to ``openrouter/moonshotai/kimi-k3.1-pro`` as soon as the openrouter provider
  is connected, which is a different and much more expensive model. For a same-model comparison the advisor is pinned to
  the task model. The advisor is still there; it is just not a second opinion from another model.
* Learning (``molly-learn``). It reviews the session in the background and writes candidates for the *next* session.
  Each container is fresh, so it cannot help a later task and would only add spend. It is switched off.
* ``MOLLY_HOME`` points into ``/logs/agent`` so the routing ledger (it holds the judge's spend) comes back to the host.

Left on: the judge (it only judges ``implementer`` children, with a model of another family chosen by molly from the
connected provider; its spend is counted from the ledger) and team delegation.
"""

import json
import shlex
from typing import Any, override

from bundled import BundledOpenCode

MOLLY_HOME = "/logs/agent/molly-home"
# Molly picks the judge from the connected provider on its own: another family than the worker, cheap lines first.
# Pinned to the model that rule resolves to on OpenRouter, so the price is known and fixed (see the module docstring).
JUDGE_MODEL = "openrouter/z-ai/glm-4.7-flash"


class OpenCodeMolly(BundledOpenCode):
    ARM = "molly"

    @staticmethod
    @override
    def name() -> str:
        return "opencode-molly"

    @override
    def bench_env(self) -> dict[str, str]:
        return {
            "MOLLY_HOME": MOLLY_HOME,
            "MOLLY_LEARN_DAILY_TOKENS": "0",
            "MOLLY_JUDGE_MODELS": JUDGE_MODEL,
        }

    @override
    async def install(self, environment) -> None:
        await super().install(environment)
        files = {
            "sandbox/config.json": {"mode": "off"},
            "learned/config.json": {"enabled": False},
        }
        for path, content in files.items():
            target = f"{MOLLY_HOME}/{path}"
            directory = target.rsplit("/", 1)[0]
            await self.exec_as_agent(
                environment,
                command=f"mkdir -p {shlex.quote(directory)} && printf '%s\\n' {shlex.quote(json.dumps(content))} > {shlex.quote(target)}",
            )

    @override
    def _native_config(self) -> dict[str, Any]:
        config = super()._native_config()
        provider, _, model = (self._execution_model_name().partition("#")[0]).partition("/")
        agents = config.setdefault("agents", {})
        agents["advisor"] = {**agents.get("advisor", {}), "model": {"providerID": provider, "model": model}}
        return config
