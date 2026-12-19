import unittest
from unittest.mock import Mock

import store


class DiscoveryFilterMetadataTest(unittest.TestCase):
    def test_returns_only_stored_scores_gems_and_genuine_review_counts(self):
        database = Mock()
        database.select.side_effect = [
            [{"final_score": "96.5", "movies": {"app_id": "t1"}}],
            [{"movies": {"app_id": "t2"}}],
            [{"id": 11, "app_id": "t1"}, {"id": 12, "app_id": "t2"}],
            [{"movie_id": 11}, {"movie_id": 11}, {"movie_id": 12}],
        ]

        result = store.discovery_filter_metadata(database, ["t1", "t2", "t1"])

        self.assertEqual(result, {
            "t1": {"leep_score": 96.5, "review_count": 2},
            "t2": {"hidden_gem": True, "review_count": 1},
        })
        self.assertEqual(database.select.call_count, 4)
        self.assertEqual(database.select.call_args_list[0].args[1]["movies.app_id"], "in.(t1,t2)")

    def test_missing_lces_reviews_table_does_not_hide_other_metadata(self):
        database = Mock()
        database.select.side_effect = [
            [{"final_score": "91", "movies": {"app_id": "t1"}}],
            [],
            [{"id": 11, "app_id": "t1"}],
            RuntimeError("database unavailable"),
        ]

        result = store.discovery_filter_metadata(database, ["t1"])

        self.assertEqual(result, {"t1": {"leep_score": 91.0}})


if __name__ == "__main__":
    unittest.main()
