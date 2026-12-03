"""Arm 1: upstream OpenCode, nothing of molly's.

The binary is built from upstream/dev at the commit molly-base last merged (see bench/harbor/README.md), with the same
build script and target as the molly arm. Harbor launches it exactly as it launches any OpenCode V2:
``opencode run --standalone --model=... --format=json --thinking --auto -- <instruction>``.
"""

from typing import override

from bundled import BundledOpenCode


class OpenCodeStock(BundledOpenCode):
    ARM = "stock"

    @staticmethod
    @override
    def name() -> str:
        return "opencode-stock"
