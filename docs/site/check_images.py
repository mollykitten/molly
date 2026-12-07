"""Fail when a Markdown page points at an image that does not exist.

Zensical's strict mode checks links between pages but not image paths, so build.sh runs this first.
"""
import pathlib
import re
import sys

root = pathlib.Path(__file__).parent
missing = []
for lang in ("en", "ru"):
    for page in (root / lang).rglob("*.md"):
        for target in re.findall(r"!\[[^\]]*\]\(([^)\s]+)\)", page.read_text(encoding="utf-8")):
            if "://" in target:
                continue
            if not (page.parent / target).resolve().is_file():
                missing.append(f"{page.relative_to(root)}: {target}")
for line in missing:
    print(f"missing image: {line}")
sys.exit(1 if missing else 0)
