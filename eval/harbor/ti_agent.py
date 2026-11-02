"""Harbor agent adapter for TI Agent's headless mode.

Harbor (github.com/harbor-framework/harbor, Apache-2.0) runs an agent inside a
task container and scores whatever the agent left in the workspace. TI Agent's
headless mode (``--headless``) is the command-line surface this adapter drives:
one instruction in, one reply on stdout, exit code says whether the run worked.

The adapter is deliberately thin. It resolves a model connection through
Harbor's usual BYOK mechanism, exports it as ``TI_AGENT_*`` environment
variables, and runs the binary once. Everything else -- which tools the agent
may use, how the workspace is scoped -- is TI Agent's own business.

Prerequisite this file cannot provide: a **Linux** build of TI Agent reachable
over HTTP. Harbor's containers are Linux; TI Agent currently ships Windows and
macOS installers only. Point ``TI_AGENT_DOWNLOAD_URL`` at a Linux build (any
self-contained executable that accepts ``--headless``) on the Harbor host.
"""

from __future__ import annotations

import os
import shlex
from typing import Annotated, override

from pydantic import Field

from harbor.agents.capabilities import AgentCapabilities
from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template
from harbor.agents.options import Cli, InstalledAgentOptions
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext
from harbor.models.agent.name import AgentName
from harbor.models.model_api_format import ModelApiFormat
from harbor.models.trial.paths import EnvironmentPaths


class TiAgentOptions(InstalledAgentOptions):
    timeout: Annotated[int | None, Cli("--timeout")] = Field(
        default=None, description="Per-run timeout in seconds."
    )


class TiAgent(BaseInstalledAgent):
    """TI Agent, driven through its headless mode."""

    capabilities = AgentCapabilities(base_url=True)

    options_model = TiAgentOptions

    _DATA_DIR = "/tmp/harbor-ti-agent"
    _BINARY = f"{_DATA_DIR}/ti-agent"
    _OUTPUT_FILENAME = "ti-agent.json"
    _STDERR_FILENAME = "ti-agent.stderr"

    @staticmethod
    @override
    def name() -> str:
        return AgentName.TI_AGENT.value

    @override
    def get_version_command(self) -> str | None:
        return f"{self._BINARY} --version"

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await self.ensure_system_dependencies(environment, ("curl", "coreutils"))
        url = os.environ.get("TI_AGENT_DOWNLOAD_URL")
        if not url:
            raise ValueError(
                "TI_AGENT_DOWNLOAD_URL must point at a TI Agent build for Linux. "
                "Harbor's containers are Linux and TI Agent ships Windows/macOS "
                "installers only, so this cannot be defaulted."
            )
        await self.exec_as_agent(
            environment,
            command=(
                "set -euo pipefail; "
                f"mkdir -p {shlex.quote(self._DATA_DIR)} && "
                f"curl -fsSL {shlex.quote(url)} -o {shlex.quote(self._BINARY)} && "
                f"chmod +x {shlex.quote(self._BINARY)}"
            ),
        )

    @override
    @with_prompt_template
    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        if not self.model_name:
            raise ValueError("TI Agent requires a model name.")
        access = self.model_connection
        # TI Agent talks the OpenAI chat-completions API (pi runtime registers
        # every provider with api: 'openai-completions'), so an Anthropic-native
        # endpoint cannot be used as-is.
        if access.model_api_format not in (
            None,
            ModelApiFormat.OPENAI_CHAT_COMPLETIONS,
        ):
            raise ValueError(
                "TI Agent speaks the OpenAI chat-completions API only; got "
                f"{access.model_api_format}. Use a provider that exposes an "
                "OpenAI-compatible endpoint."
            )
        if not access.api_key:
            raise ValueError(
                "An API key is required. Set it on the host or pass it with --ae."
            )
        base_url = access.execution_base_url or access.candidate_base_url
        if not base_url:
            raise ValueError("A base URL is required for the model provider.")

        # _parse_model_name already honours skip_model_parsing.
        _, model_id = self._parse_model_name(self.model_name)
        if not model_id:
            raise ValueError("TI Agent requires a nonempty model ID.")

        env = {
            **access.env,
            "TI_AGENT_BASE_URL": base_url,
            "TI_AGENT_API_KEY": access.api_key,
            "TI_AGENT_MODEL": model_id,
        }
        timeout = self.options.timeout
        timeout_arg = f" --timeout {timeout}" if timeout else ""
        output_path = (EnvironmentPaths.agent_dir / self._OUTPUT_FILENAME).as_posix()
        stderr_path = (EnvironmentPaths.agent_dir / self._STDERR_FILENAME).as_posix()
        await self.exec_as_agent(
            environment,
            command=(
                # --no-sandbox: Chromium refuses to start as root, and Harbor's
                # default container user is root.
                f"{shlex.quote(self._BINARY)} --headless --json --no-sandbox"
                f"{timeout_arg}"
                f" {shlex.quote(instruction)}"
                f" 2> >(tee {shlex.quote(stderr_path)} >&2) |"
                f" tee {shlex.quote(output_path)}"
            ),
            env=env,
        )
