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


if __name__ == "__main__":
    unittest.main()
