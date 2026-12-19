import unittest
from unittest.mock import Mock, patch

import search


class SearchHelpersTest(unittest.TestCase):
    def test_query_hash_is_normalized_and_industry_scoped(self):
        first = search.query_hash("  Dark  Thriller ", "All")
        second = search.query_hash("dark thriller", "All")
        third = search.query_hash("dark thriller", "Indian")
        self.assertEqual(first, second)
        self.assertNotEqual(first, third)

    def test_embedding_request_checks_dimension_and_normalizes(self):
        search._embedding_cache.clear()
        response = Mock()
        response.raise_for_status = Mock()
        response.json.return_value = {
            "embedding": {"values": [1.0] + [0.0] * (search.EMBEDDING_DIMENSION - 1)}
        }
        with patch("search.requests.post", return_value=response):
            embedding = search.embed_text("test-key", "a dark thriller", "RETRIEVAL_QUERY")
        self.assertEqual(len(embedding), search.EMBEDDING_DIMENSION)
        self.assertAlmostEqual(sum(value * value for value in embedding), 1.0)

    def test_embedding_dimension_mismatch_is_rejected(self):
        search._embedding_cache.clear()
        response = Mock()
        response.raise_for_status = Mock()
        response.json.return_value = {"embedding": {"values": [1.0, 0.0]}}
        with patch("search.requests.post", return_value=response):
            with self.assertRaisesRegex(RuntimeError, "Unexpected"):
                search.embed_text("test-key", "a movie", "RETRIEVAL_QUERY")


if __name__ == "__main__":
    unittest.main()
