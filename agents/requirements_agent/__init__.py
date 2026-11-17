"""Roomwise requirements agent.

The deterministic normalizer is intentionally usable without cloud credentials so
fixtures and conflict handling can be verified independently of the editor.
"""

from .core import build_requirements

__all__ = ["build_requirements"]
