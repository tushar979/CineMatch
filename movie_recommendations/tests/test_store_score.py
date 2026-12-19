import unittest
from unittest.mock import Mock

import store


class StoredScoreLookupTest(unittest.TestCase):
    def test_fetches_only_one_published_score_by_movie_id(self):
        database = Mock()
        database.select.return_value = [{
            "final_score": 91.25,
            "story": 9,
            "direction": 9,
            "cinematography": 9,
            "acting": 9,
            "originality": 8,
            "audience": 8,
            "impact": 9,
            "explanation": "Strong filmmaking.",
            "audience_provisional": False,
            "audience_confidence_status": "established",
            "audience_confidence_details": {"rated_reviews": 32},
            "movies": {"app_id": "t123"},
        }]

        result = store.score_for_movie(database, "t123")

        self.assertEqual(result["final"], 91.25)
        self.assertEqual(result["classification"], "Exceptional Cinema")
        self.assertEqual(result["parameters"]["audience"], 8.0)
        self.assertEqual(result["audience_confidence"], "established")
        query = database.select.call_args.args[1]
        self.assertEqual(query["movies.app_id"], "eq.t123")
        self.assertEqual(query["limit"], "1")

    def test_missing_published_score_returns_none_without_fallback_calls(self):
        database = Mock()
        database.select.return_value = []
        self.assertIsNone(store.score_for_movie(database, "t123"))
        database.select.assert_called_once()

    def test_falls_back_to_base_score_columns_before_lces_migration(self):
        database = Mock()
        database.select.side_effect = [
            RuntimeError("database unavailable"),
            [{
                "final_score": 88.0,
                "story": 9,
                "direction": 9,
                "cinematography": 8.5,
                "acting": 9,
                "originality": 8.5,
                "audience": 8.5,
                "impact": 9,
                "explanation": "Classic.",
                "audience_provisional": True,
                "movies": {"app_id": "t123"},
            }],
        ]

        result = store.score_for_movie(database, "t123")

        self.assertEqual(result["final"], 88.0)
        self.assertEqual(result["classification"], "Outstanding Film")
        self.assertTrue(result["provisional"])
        self.assertEqual(database.select.call_count, 2)


if __name__ == "__main__":
    unittest.main()
