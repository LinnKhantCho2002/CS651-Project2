"""Normalize reviewed Roomwise analysis into a traceable requirements contract."""

from __future__ import annotations

import re
from typing import Any


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _items(values: Any) -> list[tuple[int, str]]:
    return [(index, text) for index, value in enumerate(values or []) if (text := _text(value))]


def _req(identifier: str, statement: str, *paths: str) -> dict[str, Any]:
    return {"id": identifier, "statement": statement, "sourcePaths": list(paths)}


def _conflict(identifier: str, message: str, *paths: str) -> dict[str, Any]:
    return {"id": identifier, "message": message, "sourcePaths": list(paths), "resolution": "user_review_required"}


def _terms(value: str) -> set[str]:
    stop_words = {"the", "keep", "retain", "remove", "discard", "replace", "get", "rid", "of"}
    return {part for part in re.findall(r"[a-z0-9]+", value.lower()) if len(part) > 2 and part not in stop_words}


def build_requirements(project: dict[str, Any]) -> dict[str, Any]:
    """Build requirements from a saved project's reviewed inputs.

    This function does not infer missing measurements. Every generated item keeps
    one or more JSON-like source paths so a user or downstream agent can trace it
    back to the reviewed analysis.
    """
    review = project.get("review") if isinstance(project, dict) else None
    constraints: list[dict[str, Any]] = []
    must_haves: list[dict[str, Any]] = []
    preferences: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []

    if not isinstance(review, dict):
        conflicts.append(_conflict("missing-review", "Reviewed room analysis is required before requirements can be generated.", "review"))
        return {"version": 1, "status": "needs_resolution", "constraints": [], "mustHaves": [], "preferences": [], "conflicts": conflicts}

    geometry = review.get("geometry") if isinstance(review.get("geometry"), dict) else {}
    audio = review.get("audio") if isinstance(review.get("audio"), dict) else {}
    inventory = review.get("inventory") if isinstance(review.get("inventory"), list) else []

    for key in ("width", "depth"):
        value = geometry.get(key)
        path = f"review.geometry.{key}"
        if not isinstance(value, (int, float)) or value <= 0:
            conflicts.append(_conflict(f"missing-room-{key}", f"A reviewed room {key} measurement is required; no value was invented.", path))
        elif geometry.get("confirmed") is True:
            constraints.append(_req(f"room-{key}", f"Room {key} is {value:g} m.", path))
        else:
            conflicts.append(_conflict(f"unconfirmed-room-{key}", f"Room {key} is present but not confirmed by the user.", path, "review.geometry.confirmed"))

    door = geometry.get("door") if isinstance(geometry.get("door"), dict) else {}
    if not door or door.get("confirmed") is not True:
        conflicts.append(_conflict("unconfirmed-door", "The doorway measurement must be confirmed before layout constraints are used.", "review.geometry.door"))
    else:
        missing_door_measurement = False
        for key in ("x", "y", "width", "depth"):
            if not isinstance(door.get(key), (int, float)):
                missing_door_measurement = True
                conflicts.append(_conflict(f"missing-door-{key}", f"A reviewed doorway {key} measurement is required; no value was invented.", f"review.geometry.door.{key}"))
        if not missing_door_measurement:
            constraints.append(_req("door-clearance", "Keep the confirmed doorway area clear.", "review.geometry.door"))

    for index, item in enumerate(inventory):
        if not isinstance(item, dict):
            conflicts.append(_conflict(f"invalid-item-{index}", "A reviewed furniture observation is not an object.", f"review.inventory[{index}]"))
            continue
        name = _text(item.get("name"))
        base = f"review.inventory[{index}]"
        if not name:
            conflicts.append(_conflict(f"missing-item-name-{index}", "Every reviewed furniture item needs a name.", f"{base}.name"))
            continue
        observation = _text(item.get("observation"))
        if observation:
            must_haves.append(_req(f"item-{index}", f"Account for the existing {name} ({observation}).", f"{base}.name", f"{base}.observation"))
        dimensions = item.get("dimensions")
        if isinstance(dimensions, dict):
            valid_dimensions = all(isinstance(dimensions.get(key), (int, float)) and dimensions[key] > 0 for key in ("width", "depth"))
            if dimensions.get("confirmed") is True and valid_dimensions:
                constraints.append(_req(f"size-{index}", f"Keep {name} within {dimensions['width']:g} m by {dimensions['depth']:g} m.", f"{base}.dimensions"))
            elif dimensions.get("confirmed") is not True:
                conflicts.append(_conflict(f"unconfirmed-size-{index}", f"The reviewed size for {name} is not confirmed.", f"{base}.dimensions"))
            else:
                for key in ("width", "depth"):
                    if not isinstance(dimensions.get(key), (int, float)) or dimensions[key] <= 0:
                        conflicts.append(_conflict(f"missing-size-{index}-{key}", f"A reviewed {key} measurement is required for {name}; no value was invented.", f"{base}.dimensions.{key}"))

    goals = _items(audio.get("goals"))
    retain = _items(audio.get("retain"))
    changes = _items(audio.get("changes"))
    priorities = _items(audio.get("priorities"))
    measurements = _items(audio.get("measurements"))
    if not any((goals, retain, changes, priorities, measurements)):
        conflicts.append(_conflict("missing-voice-brief", "The reviewed voice brief contains no usable goals, preferences, changes, priorities, or measurements.", "review.audio"))
    for index, value in goals:
        must_haves.append(_req(f"goal-{index}", value, f"review.audio.goals[{index}]"))
    for index, value in retain:
        must_haves.append(_req(f"retain-{index}", f"Retain: {value}", f"review.audio.retain[{index}]"))
    for index, value in changes:
        preferences.append(_req(f"change-{index}", f"Requested change: {value}", f"review.audio.changes[{index}]"))
    for index, value in priorities:
        preferences.append(_req(f"priority-{index}", f"Prioritize: {value}", f"review.audio.priorities[{index}]"))
    for index, value in measurements:
        constraints.append(_req(f"spoken-measurement-{index}", f"Review spoken measurement before using it: {value}", f"review.audio.measurements[{index}]"))

    for retain_index, retained in retain:
        retained_terms = _terms(retained)
        for change_index, change in changes:
            if retained_terms & _terms(change) and any(word in change.lower() for word in ("remove", "discard", "replace", "get rid")):
                conflicts.append(_conflict(f"retain-change-{retain_index}-{change_index}", f"The brief asks to retain and remove the same item: {retained} / {change}.", f"review.audio.retain[{retain_index}]", f"review.audio.changes[{change_index}]"))

    width, depth = geometry.get("width"), geometry.get("depth")
    if isinstance(width, (int, float)) and isinstance(depth, (int, float)):
        for index, item in enumerate(inventory):
            dimensions = item.get("dimensions") if isinstance(item, dict) else None
            name = _text(item.get("name")) if isinstance(item, dict) else "item"
            if isinstance(dimensions, dict) and dimensions.get("confirmed") is True:
                if isinstance(dimensions.get("width"), (int, float)) and dimensions["width"] > width:
                    conflicts.append(_conflict(f"item-width-{index}", f"Confirmed {name} width exceeds the confirmed room width; resolve the measurements.", f"review.inventory[{index}].dimensions.width", "review.geometry.width"))
                if isinstance(dimensions.get("depth"), (int, float)) and dimensions["depth"] > depth:
                    conflicts.append(_conflict(f"item-depth-{index}", f"Confirmed {name} depth exceeds the confirmed room depth; resolve the measurements.", f"review.inventory[{index}].dimensions.depth", "review.geometry.depth"))

    return {"version": 1, "status": "needs_resolution" if conflicts else "ready", "constraints": constraints, "mustHaves": must_haves, "preferences": preferences, "conflicts": conflicts}
