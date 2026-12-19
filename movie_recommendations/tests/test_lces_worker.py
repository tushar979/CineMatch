import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

import lces_worker


class LCESWorkerTest(unittest.TestCase):
    def test_groq_classifies_only_new_review_text_and_validates_ids(self):
        response = Mock()
        response.raise_for_status = Mock()
        response.json.return_value = {
            "choices": [{
                "message": {
                    "content": json.dumps({
                        "reviews": [
                            {"id": "r1", "sentiment": "positive"},
                            {"id": "r2", "sentiment": "mixed"},
                        ],
                    }),
                },
            }],
        }
        post = Mock(return_value=response)
        input_reviews = [
            {"tmdb_review_id": "r1", "review_text": "A moving story.", "author_rating": 9},
            {"tmdb_review_id": "r2", "review_text": "Good visuals, uneven pacing.", "author_rating": 6},
        ]

        result = lces_worker._groq_sentiments("key", input_reviews, post=post)

        self.assertEqual([row["sentiment"] for row in result], ["positive", "mixed"])
        prompt = post.call_args.kwargs["json"]["messages"][1]["content"]
        self.assertNotIn("author_rating", prompt)
        self.assertNotIn("9", prompt)
        self.assertEqual(result[0]["prompt_version"], lces_worker.PROMPT_VERSION)

    def test_groq_rejects_missing_or_invalid_review_classifications(self):
        response = Mock()
        response.raise_for_status = Mock()
        response.json.return_value = {
            "choices": [{"message": {"content": '{"reviews":[{"id":"r1","sentiment":"positive"}]}'}}],
        }
        with self.assertRaisesRegex(RuntimeError, "omitted"):
            lces_worker._groq_sentiments(
                "key",
                [
                    {"tmdb_review_id": "r1", "review_text": "Good."},
                    {"tmdb_review_id": "r2", "review_text": "Bad."},
                ],
                post=Mock(return_value=response),
            )

    def test_review_collector_pages_gradually_and_preserves_real_fields(self):
        pages = {
            1: {"total_pages": 4, "results": [{
                "id": "review-1",
                "author": "A reviewer",
                "url": "https://example.test/review-1",
                "content": "A genuine review.",
                "author_details": {"rating": 8},
                "created_at": "2025-01-01T00:00:00.000Z",
            }]},
            2: {"total_pages": 4, "results": [{"id": "review-2", "content": "Second page."}]},
            3: {"total_pages": 4, "results": [{"id": "review-3", "content": "Third page."}]},
        }
        with patch.object(
            lces_worker.catalog,
            "_request",
            side_effect=lambda _key, _path, params: pages[params["page"]],
        ) as request:
            reviews, next_cursor = lces_worker._tmdb_reviews("tmdb-key", 123, 1)

        self.assertEqual([review["id"] for review in reviews], ["review-1", "review-2", "review-3"])
        self.assertEqual(next_cursor, 4)
        self.assertEqual(reviews[0]["rating"], 8)
        self.assertEqual(request.call_count, 3)

    def test_run_once_only_queues_and_claims_when_worker_is_scheduled(self):
        database = Mock()
        database.claim_lces_job.return_value = []
        with patch.object(lces_worker.catalog, "set_backup_key") as set_backup_key:
            self.assertEqual(lces_worker.run_once(
                database=database,
                tmdb_key="tmdb-key",
                groq_key="",
            ), 0)

        database.enqueue_due_lces_jobs.assert_called_once()
        database.claim_lces_job.assert_called_once()
        set_backup_key.assert_called_once()

    def test_process_movie_maps_database_rating_snapshots_for_scoring(self):
        now = datetime.now(timezone.utc)
        database = Mock()
        database.lces_movie.return_value = {
            "story": 8,
            "direction": 8,
            "cinematography": 8,
            "acting": 8,
            "originality": 8,
            "audience": None,
            "impact": 8,
            "updated_at": now.isoformat(),
            "movies": {"tmdb_id": 123},
        }
        database.lces_state.return_value = {
            "last_rating_refresh_at": now.isoformat(),
            "last_reviews_refresh_at": now.isoformat(),
            "review_page_cursor": 1,
        }
        snapshots = [{
            "captured_on": (now.date() - timedelta(days=days)).isoformat(),
            "vote_average": 8,
            "vote_count": 1000,
        } for days in (30, 21, 14, 0)]
        database.lces_rating_snapshots.return_value = snapshots
        database.lces_unanalyzed_reviews.return_value = []
        database.lces_reviews.return_value = [
            {"sentiment": "positive", "author_rating": 8}
            for _ in range(20)
        ]

        result = lces_worker.process_movie(
            database,
            {"movie_id": 5},
            "tmdb-key",
            "",
            lces_worker.DEFAULT_GROQ_MODEL,
        )

        self.assertIsNotNone(result["final_score"])
        database.save_lces_audience_score.assert_called_once()
        self.assertEqual(database.save_lces_audience_score.call_args.args[0], 5)


if __name__ == "__main__":
    unittest.main()
