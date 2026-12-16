"""Shared base of the two benchmark arms.

Both arms are Harbor's own ``opencode-v2`` installed agent (same command line, same JSONL to trajectory
conversion, same token and cost reporting) with one difference: the OpenCode binary is not installed from npm, it is a
prebuilt linux binary that the host uploads into the task container. That is what lets the "stock" arm be the exact
upstream commit molly-base last merged, and the "molly" arm be molly-base itself, both built by the same build script.

Nothing here knows about the API key. Harbor resolves ``OPENROUTER_API_KEY`` from its own environment and passes it to
the agent process only; the generated ``opencode.json`` refers to it as ``{env:...}``.
"""

import json
import shlex
from pathlib import Path, PurePosixPath
from typing import Any, override

from harbor.agents.installed.opencode_v2 import OpenCodeV2, OpenCodeV2Options
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

from tally import tally

INSTALL_DIR = "/opt/bench-agent"


class BundledOptions(OpenCodeV2Options):
    binary_path: str | None = None


class BundledOpenCode(OpenCodeV2):
    """OpenCode V2 from a binary on the host. Subclasses say which one and how it is launched."""

    options_model = BundledOptions
    options: BundledOptions

    # Overridden by the arms.
    ARM = "bundled"

    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, **kwargs)
        binary_path = self.options.binary_path
        if not binary_path:
            raise ValueError("pass the host path of the linux binary: --ak binary_path=/abs/path/opencode")
        self._host_binary = Path(binary_path).expanduser()
        if not self._host_binary.is_file():
            raise FileNotFoundError(self._host_binary)

    @staticmethod
    @override
    def name() -> str:
        # Reported in trajectories and results; the arms override it.
        return "opencode-v2"

    @property
    def _remote_binary(self) -> str:
        return f"{INSTALL_DIR}/{self.ARM}/opencode"

    def launcher(self) -> str:
        """Text of the executable Harbor calls as ``<exe> run --standalone ...``. The stock arm needs no wrapper."""
        return ""

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        # `stdbuf` (coreutils) is used by Harbor's run command.
        await self.ensure_system_dependencies(environment, ("coreutils",))
        directory = PurePosixPath(self._remote_binary).parent.as_posix()
        await self.exec_as_root(environment, command=f"mkdir -p {shlex.quote(directory)}")
        await environment.upload_file(self._host_binary, self._remote_binary)
        launcher = self.launcher()
        if launcher:
            await self._write_launcher(environment, launcher)
        await self.exec_as_root(environment, command=f"chmod -R a+rx {shlex.quote(INSTALL_DIR)}")

    async def _write_launcher(self, environment: BaseEnvironment, text: str) -> None:
        import tempfile

        with tempfile.TemporaryDirectory(prefix="bench-launcher-") as temp:
            local = Path(temp) / "launch.sh"
            local.write_text(text)
            await environment.upload_file(local, self._launcher_path)

    @property
    def _launcher_path(self) -> str:
        return f"{INSTALL_DIR}/{self.ARM}/launch.sh"

    @override
    def _runtime_env(self) -> dict[str, str]:
        # Same for both arms. Nothing here is a secret; the key comes from Harbor's model connection.
        return {**super()._runtime_env(), "OPENCODE_DISABLE_AUTOUPDATE": "1", **self.bench_env()}

    def bench_env(self) -> dict[str, str]:
        return {}

    @override
    def _discover_binary_command(self) -> str:
        path = self._launcher_path if self.launcher() else self._remote_binary
        return f"printf '%s\\n' {shlex.quote(path)}"

    @override
    def get_version_command(self) -> str:
        # Report the real binary, not the wrapper.
        return f"{shlex.quote(self._remote_binary)} --version"

    @override
    def parse_version(self, stdout: str) -> str:
        # The build embeds a dev/preview version string that is not a clean 2.x; keep whatever it prints.
        return stdout.strip().splitlines()[-1]

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        # Root-session numbers first (Harbor's own conversion), then replace them with the whole-session totals.
        super().populate_context_post_run(context)
        result = tally(self.logs_dir)
        (self.logs_dir / "tally.json").write_text(json.dumps(result, indent=2))
        tokens = result["tokens"]
        context.cost_usd = result["cost"]
        context.n_input_tokens = tokens["input"] + tokens["cache_read"] + tokens["cache_write"]
        context.n_cache_tokens = tokens["cache_read"]
        context.n_output_tokens = tokens["output"] + tokens["reasoning"]
