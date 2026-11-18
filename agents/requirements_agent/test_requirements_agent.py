import json
import unittest
from pathlib import Path

from core import build_requirements


ROOT = Path(__file__).parent


class RequirementsAgentTest(unittest.TestCase):
    def load(self, name):
        return json.loads((ROOT / "fixtures" / name).read_text())

    def test_normal_review_is_traceable_and_ready(self):
        result = build_requirements(self.load("normal.json"))
        self.assertEqual(result["status"], "ready")
        self.assertTrue(result["constraints"])
        self.assertTrue(result["mustHaves"])
        self.assertTrue(all(item["sourcePaths"] for group in ("constraints", "mustHaves", "preferences") for item in result[group]))

    def test_contradiction_requires_user_resolution(self):
        result = build_requirements(self.load("contradictory.json"))
        self.assertEqual(result["status"], "needs_resolution")
        messages = " ".join(item["message"] for item in result["conflicts"])
        self.assertIn("retain and remove", messages)
        self.assertIn("exceeds", messages)
        self.assertTrue(all(item["resolution"] == "user_review_required" for item in result["conflicts"]))

    def test_incomplete_confirmed_measurements_never_become_constraints(self):
        project = self.load("normal.json")
        project["review"]["geometry"]["door"].pop("width")
        project["review"]["inventory"][0]["dimensions"].pop("depth")
        result = build_requirements(project)
        self.assertEqual(result["status"], "needs_resolution")
        self.assertNotIn("door-clearance", {item["id"] for item in result["constraints"]})
        conflict_ids = {item["id"] for item in result["conflicts"]}
        self.assertIn("missing-door-width", conflict_ids)
        self.assertIn("missing-size-0-depth", conflict_ids)

    def test_blank_lines_keep_original_source_indexes_and_non_conflicting_changes(self):
        project = self.load("normal.json")
        project["review"]["audio"]["goals"] = ["", "Keep a clear path"]
        project["review"]["audio"]["retain"] = ["Keep the desk"]
        project["review"]["audio"]["changes"] = ["", "Remove the chair"]
        result = build_requirements(project)
        self.assertEqual(result["status"], "ready")
        paths = {path for item in result["mustHaves"] + result["preferences"] for path in item["sourcePaths"]}
        self.assertIn("review.audio.goals[1]", paths)
        self.assertIn("review.audio.changes[1]", paths)
        self.assertFalse(any("retain-change" in item["id"] for item in result["conflicts"]))

    def test_valid_max_length_line_is_accepted(self):
        project = self.load("normal.json")
        project["review"]["audio"]["changes"] = ["x" * 1000]
        result = build_requirements(project)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(len(result["preferences"][0]["statement"]), 1018)


if __name__ == "__main__":
    unittest.main()
