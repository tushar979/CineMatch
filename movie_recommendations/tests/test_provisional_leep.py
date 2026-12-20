import unittest

import scores


class ProvisionalLeepTests(unittest.TestCase):
    def test_high_rating_few_votes_omits_audience_and_reweights(self):
        result = scores.provisional_leep(
            rating=9.0,
            vote_count=12,
            metascore=80,
        )
        self.assertEqual(result["status"], "Provisional")
        self.assertEqual(result["confidence"], "Unavailable")
        self.assertIsNone(result["parameters"]["audience"])
        # 6 craft parameters at 8.0 * weight 9.0 = 72.0; re-weighted / 0.9 = 80.0
        self.assertEqual(result["final_score"], 80.0)
        self.assertEqual(result["classification"], "Highly Recommended")

    def test_high_rating_many_votes_adds_zero_bonus_points(self):
        medium_votes = scores.provisional_leep(
            rating=8.5,
            vote_count=500,
            metascore=82,
        )
        huge_votes = scores.provisional_leep(
            rating=8.5,
            vote_count=500000,
            metascore=82,
        )
        self.assertEqual(medium_votes["confidence"], "Medium")
        self.assertEqual(huge_votes["confidence"], "High")
        # Both have the same critic consensus and nearly identical Bayesian-smoothed audience score
        # (no bonus points for 1000x more votes; difference is < 0.1 from the 10-vote prior).
        self.assertLess(abs(huge_votes["final_score"] - medium_votes["final_score"]), 0.1)

        # Identical inputs must always produce the exact same score.
        self.assertEqual(
            huge_votes,
            scores.provisional_leep(rating=8.5, vote_count=500000, metascore=82),
        )

    def test_low_rating_many_votes(self):
        result = scores.provisional_leep(
            rating=3.2,
            vote_count=5000,
            rotten_tomatoes=35,
        )
        self.assertEqual(result["confidence"], "High")
        self.assertLess(result["final_score"], 50.0)
        self.assertEqual(result["classification"], "Poor Cinema")

    def test_no_critic_data_returns_not_enough_data(self):
        result = scores.provisional_leep(
            rating=8.8,
            vote_count=12000,
            metascore=None,
            rotten_tomatoes=None,
        )
        self.assertIsNone(result["final_score"])
        self.assertIsNone(result["classification"])
        self.assertIn("Not enough data", result["explanation"])

    def test_provisional_never_labelled_masterpiece(self):
        result = scores.provisional_leep(
            rating=9.0,
            vote_count=50000,
            metascore=98,
            rotten_tomatoes=98,
        )
        self.assertGreaterEqual(result["final_score"], 95.0)
        self.assertEqual(result["classification"], "Highly Recommended")
        self.assertNotIn("Masterpiece", result["classification"])
        self.assertEqual(scores.classify(96.0, status="Verified"), "All-Time Masterpiece")


if __name__ == "__main__":
    unittest.main()
