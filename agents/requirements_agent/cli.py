"""Offline fixture runner for the Roomwise requirements agent."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

try:
    from .core import build_requirements
except ImportError:  # Direct `python agents/.../cli.py` invocation.
    from core import build_requirements


def main() -> None:
    parser = argparse.ArgumentParser(description="Build traceable Roomwise requirements from a reviewed project JSON file.")
    parser.add_argument("input", type=Path, help="Reviewed project fixture JSON")
    parser.add_argument("--output", type=Path, help="Optional output JSON path")
    args = parser.parse_args()
    raw = args.input.read_text() if str(args.input) != "-" else __import__("sys").stdin.read()
    result = build_requirements(json.loads(raw))
    rendered = json.dumps(result, indent=2) + "\n"
    if args.output:
        args.output.write_text(rendered)
    print(rendered, end="")


if __name__ == "__main__":
    main()
