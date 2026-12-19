import unittest
from datetime import date, timedelta

import scores


def _reviews(positive, negative, neutral=0, mixed=0, rated_reviews=20, rating=8):
    rows = []
    sentiment_counts = {
        "positive": positive,
        "negative": negative,
        "neutral": neutral,
        "mixed": mixed,
    }
    for sentiment, count in sentiment_counts.items():
        rows.extend({"sentiment": sentiment} for _ in range(count))
    for review in rows[:rated_reviews]:
        review["author_rating"] = rating
    return rows


def _snapshots(rating=8.0):
    today = date.today()
    return [
        {"captured_on": (today - timedelta(days=day)).isoformat(), "rating": rating}
        for day in (30, 21, 14, 0)
    ]


class LEEPScoreTest(unittest.TestCase):
    def test_weighted_formula_and_classification_bands(self):
        values = {name: 10 for name, _, _ in scores.PARAMETERS}
        self.assertEqual(scores.total(values), 100)
        self.assertEqual(scores.classify(95), "All-Time Masterpiece")
        self.assertEqual(scores.classify(90), "Exceptional Cinema")
        self.assertEqual(scores.classify(85), "Outstanding Film")
        self.assertEqual(scores.classify(80), "Highly Recommended")
        self.assertEqual(scores.classify(70), "Good Cinema")
        self.assertEqual(scores.classify(60), "Average Cinema")
        self.assertEqual(scores.classify(50), "Below Average")
        self.assertEqual(scores.classify(49.99), "Poor Cinema")

    def test_parameter_validation_rejects_out_of_range_nonfinite_and_boolean(self):
        valid = {name: 5 for name, _, _ in scores.PARAMETERS}
        for invalid in (-0.1, 10.1, float("nan"), float("inf"), True):
            with self.subTest(value=invalid):
                with self.assertRaises(ValueError):
                    scores.validate({**valid, "story": invalid})

    def test_audience_positive_sentiment_outweighs_negative(self):
        positive = scores.audience_appreciation(
            _reviews(90, 5, neutral=5, rated_reviews=20, rating=8),
            _snapshots(8.0),
            1000,
        )
        negative = scores.audience_appreciation(
            _reviews(10, 80, neutral=10, rated_reviews=20, rating=2),
            _snapshots(3.0),
            1000,
        )
        self.assertGreater(positive["score"], negative["score"])
        self.assertEqual(positive["confidence"]["status"], "established")

    def test_review_count_changes_confidence_not_a_direct_score_bonus(self):
        many = scores.audience_appreciation(
            _reviews(850, 100, neutral=50, rated_reviews=20),
            _snapshots(8.5),
            100000,
        )
        fewer = scores.audience_appreciation(
            _reviews(90, 5, neutral=5, rated_reviews=20),
            _snapshots(9.0),
            1000,
        )
        self.assertGreater(many["score"], 8)
        self.assertGreater(fewer["score"], 8)
        self.assertEqual(many["confidence"]["status"], "established")
        self.assertEqual(fewer["confidence"]["status"], "established")
        self.assertGreater(
            many["confidence"]["positive_95_interval"][1]
            - many["confidence"]["positive_95_interval"][0],
            0,
        )
        self.assertLess(
            many["confidence"]["positive_95_interval"][1]
            - many["confidence"]["positive_95_interval"][0],
            fewer["confidence"]["positive_95_interval"][1]
            - fewer["confidence"]["positive_95_interval"][0],
        )
        self.assertLess(
            many["confidence"]["tmdb_rating_95_interval"][1]
            - many["confidence"]["tmdb_rating_95_interval"][0],
            fewer["confidence"]["tmdb_rating_95_interval"][1]
            - fewer["confidence"]["tmdb_rating_95_interval"][0],
        )

    def test_reference_sentiment_examples_are_fair(self):
        movie_a = scores.audience_appreciation(
            _reviews(850, 100, neutral=50),
            _snapshots(8.5),
            100000,
        )
        movie_b = scores.audience_appreciation(
            _reviews(900, 50, neutral=50),
            _snapshots(9.0),
            1000,
        )
        movie_c = scores.audience_appreciation(
            _reviews(400, 450, neutral=150, rating=3),
            _snapshots(3.5),
            50000,
        )
        self.assertGreater(movie_a["score"], 8)
        self.assertGreater(movie_b["score"], 8)
        self.assertLess(movie_c["score"], 6)
        self.assertGreater(
            movie_b["confidence"]["tmdb_rating_95_interval"][1]
            - movie_b["confidence"]["tmdb_rating_95_interval"][0],
            movie_a["confidence"]["tmdb_rating_95_interval"][1]
            - movie_a["confidence"]["tmdb_rating_95_interval"][0],
        )

    def test_rating_count_never_changes_component_points_for_same_evidence(self):
        inputs = (_reviews(90, 5, neutral=5), _snapshots(8.0))
        low_count = scores.audience_appreciation(*inputs, tmdb_rating_count=1000)
        high_count = scores.audience_appreciation(*inputs, tmdb_rating_count=100000)
        self.assertEqual(low_count["score"], high_count["score"])

    def test_review_rating_agreement_and_mixed_category_mapping(self):
        reviews = [
            {"sentiment": "positive", "author_rating": 9},
            {"sentiment": "negative", "author_rating": 2},
            {"sentiment": "neutral", "author_rating": 5},
            {"sentiment": "mixed", "author_rating": 6},
        ] * 5
        result = scores.audience_appreciation(reviews, _snapshots(), 1000)
        self.assertEqual(result["agreement"]["matches"], 20)
        self.assertEqual(result["agreement"]["rated_reviews"], 20)
        self.assertEqual(result["agreement"]["percentage"], 100)

    def test_missing_long_term_history_is_provisional_without_inventing_score(self):
        result = scores.audience_appreciation(
            _reviews(18, 1, neutral=1, rated_reviews=20),
            [],
            1000,
        )
        self.assertIsNone(result["score"])
        self.assertEqual(result["confidence"]["status"], "provisional")
        self.assertIn("missing_audience_component_data", result["confidence"]["reasons"])

    def test_small_sample_is_provisional_and_zero_vote_snapshots_do_not_count(self):
        reviews = _reviews(18, 1, neutral=1, rated_reviews=20)
        small_sample = scores.audience_appreciation(reviews, _snapshots(), 99)
        self.assertIsNotNone(small_sample["score"])
        self.assertEqual(small_sample["confidence"]["status"], "provisional")
        self.assertIn("insufficient_tmdb_rating_sample", small_sample["confidence"]["reasons"])

        no_valid_history = scores.audience_appreciation(
            reviews,
            [{
                "captured_on": (date.today() - timedelta(days=days)).isoformat(),
                "rating": 8,
                "vote_count": 0,
            } for days in (30, 21, 14, 0)],
            1000,
        )
        self.assertIsNone(no_valid_history["score"])
        self.assertIn("insufficient_long_term_history", no_valid_history["confidence"]["reasons"])

    def test_incomplete_audience_prevents_final_score(self):
        audience = {
            "score": None,
            "confidence": {"status": "provisional", "provisional": True, "reasons": []},
        }
        result = scores.calculate(
            {name: 8 for name, _, _ in scores.PARAMETERS if name != "audience"},
            audience,
        )
        self.assertIsNone(result["final_score"])
        self.assertIsNone(result["classification"])
        self.assertIsNone(result["parameters"]["audience"])


if __name__ == "__main__":
    unittest.main()
