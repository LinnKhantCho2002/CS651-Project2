"""Google ADK adapter for the deterministic Roomwise requirements contract."""

from __future__ import annotations

try:
    from .core import build_requirements
except ImportError:  # Direct `python agents/.../cli.py` invocation.
    from core import build_requirements

try:  # ADK is optional for offline fixtures and CI.
    from google.adk.agents import LlmAgent
except ImportError:  # pragma: no cover - exercised only when ADK is installed.
    LlmAgent = None


INSTRUCTION = """Convert the reviewed Roomwise project into requirements JSON.
Use only reviewed measurements, photo observations, and the voice brief. Never
invent missing values. Return constraints, mustHaves, preferences, and conflicts;
each item must include sourcePaths. Contradictory or unconfirmed inputs must set
status to needs_resolution and explain what the user must resolve."""


def create_agent():
    if LlmAgent is None:
        raise RuntimeError("Install agents/requirements_agent/requirements.txt to run the live ADK adapter.")
    return LlmAgent(name="roomwise_requirements_agent", model="gemini-2.5-flash", instruction=INSTRUCTION, tools=[build_requirements])


def run_agent(project: dict, adk_response: dict | None = None) -> dict:
    """Run the contract tool used by the ADK agent.

    ``adk_response`` is a test seam for the application integration test. Live
    deployments can replace it with the response returned by the configured ADK
    runner, while the deterministic tool remains the validation boundary.
    """
    return adk_response if adk_response is not None else build_requirements(project)


root_agent = create_agent() if LlmAgent is not None else None

__all__ = ["INSTRUCTION", "build_requirements", "create_agent", "run_agent", "root_agent"]
