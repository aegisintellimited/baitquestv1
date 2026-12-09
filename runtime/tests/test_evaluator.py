from __future__ import annotations

import unittest
from pathlib import Path

from runtime.evaluator import (
    EvaluationError,
    calculate_attempt_scores,
    evaluate_interaction_response,
    get_player_mission_view,
)
from runtime.importer import import_package_directory

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


class EvaluatorTests(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.spot_package = import_package_directory(EXAMPLES / "spot-the-bait")
        cls.sort_package = import_package_directory(EXAMPLES / "sort-the-signals")

    def test_player_mission_view_strips_server_keys(self):
        view = get_player_mission_view(self.spot_package)
        self.assertEqual(view["id"], "spot-the-bait")
        serialized = str(view).lower()
        forbidden = [
            "correct_option_id",
            "max_raw_score",
            "required_evidence_ids",
            "points_per_item",
            "private_feedback",
            "expected_placements",
        ]
        for term in forbidden:
            self.assertNotIn(term, serialized)

    def test_evaluate_spot_the_bait_correct_responses(self):
        # 1. Inspect interaction (30 points)
        res1 = evaluate_interaction_response(
            self.spot_package,
            "identify-red-flags",
            {"evidence_ids": ["sender", "urgent-text"]},
        )
        self.assertTrue(res1.is_correct)
        self.assertFalse(res1.is_partial)
        self.assertEqual(res1.raw_score_awarded, 30.0)
        self.assertIn("examined both", res1.feedback)

        # 2. Single choice interaction (70 points)
        res2 = evaluate_interaction_response(
            self.spot_package,
            "choose-response",
            {"option_id": "verify-independently"},
        )
        self.assertTrue(res2.is_correct)
        self.assertEqual(res2.raw_score_awarded, 70.0)
        self.assertIn("trusted channel", res2.feedback)

        # Score calculation
        submissions = {"identify-red-flags": res1, "choose-response": res2}
        raw, norm, is_complete = calculate_attempt_scores(self.spot_package, submissions)
        self.assertEqual(raw, 100.0)
        self.assertEqual(norm, 100.0)
        self.assertTrue(is_complete)

    def test_evaluate_spot_the_bait_partial_credit(self):
        # Submitting 1 of 2 required evidence items
        res = evaluate_interaction_response(
            self.spot_package,
            "identify-red-flags",
            {"evidence_ids": ["sender"]},
        )
        self.assertFalse(res.is_correct)
        self.assertTrue(res.is_partial)
        self.assertEqual(res.raw_score_awarded, 15.0)
        self.assertIn("Look at both", res.feedback)

    def test_evaluate_spot_the_bait_incorrect_choice(self):
        res = evaluate_interaction_response(
            self.spot_package,
            "choose-response",
            {"option_id": "click-link"},
        )
        self.assertFalse(res.is_correct)
        self.assertEqual(res.raw_score_awarded, 0.0)
        self.assertIn("Do not use links", res.feedback)

    def test_evaluate_sort_the_signals_drag_and_drop(self):
        # Correct classification
        res = evaluate_interaction_response(
            self.sort_package,
            "classify-message-cards",
            {"item_zone_map": {"message-a": "suspicious", "message-b": "routine"}},
        )
        self.assertTrue(res.is_correct)
        self.assertEqual(res.raw_score_awarded, 100.0)
        self.assertIn("Correct", res.feedback)

        # Partial credit: 1 correct, 1 incorrect
        res_partial = evaluate_interaction_response(
            self.sort_package,
            "classify-message-cards",
            {"item_zone_map": {"message-a": "suspicious", "message-b": "suspicious"}},
        )
        self.assertFalse(res_partial.is_correct)
        self.assertTrue(res_partial.is_partial)
        self.assertEqual(res_partial.raw_score_awarded, 50.0)
        self.assertIn("One placement needs another look", res_partial.feedback)

    def test_rejects_client_score_injection(self):
        with self.assertRaises(EvaluationError):
            evaluate_interaction_response(
                self.spot_package,
                "choose-response",
                {"option_id": "click-link", "score": 100},
            )

    def test_rejects_unknown_option_or_evidence_id(self):
        with self.assertRaises(EvaluationError) as ctx:
            evaluate_interaction_response(
                self.spot_package,
                "choose-response",
                {"option_id": "hack-system"},
            )
        self.assertIn("not a declared option", str(ctx.exception))

        with self.assertRaises(EvaluationError) as ctx2:
            evaluate_interaction_response(
                self.spot_package,
                "identify-red-flags",
                {"evidence_ids": ["nonexistent-id"]},
            )
        self.assertIn("not declared", str(ctx2.exception))

    def test_rejects_unplaced_items_when_prohibited(self):
        with self.assertRaises(EvaluationError) as ctx:
            evaluate_interaction_response(
                self.sort_package,
                "classify-message-cards",
                {"item_zone_map": {"message-a": "suspicious"}},
            )
        self.assertIn("All items must be placed", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
