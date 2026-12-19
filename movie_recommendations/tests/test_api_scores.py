import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

import api


class ApiScoreEndpointsTest(unittest.TestCase):
    def setUp(self):
        self.identity = api.Identity(subject="auth0|admin", user_id="admin123", email="admin@example.com", name="Admin")

    def test_movie_score_returns_none_when_database_is_unconfigured(self):
        with patch.object(api, "_database", return_value=None):
            self.assertEqual(api.movie_score("t123", identity=self.identity), {"score": None})

    def test_movie_score_returns_stored_score(self):
        db = Mock()
        expected = {"final": 92.0, "classification": "Exceptional Cinema"}
        with patch.object(api, "_database", return_value=db), \
                patch.object(api.store, "score_for_movie", return_value=expected) as lookup:
            result = api.movie_score("t123", identity=self.identity)
        self.assertEqual(result, {"score": expected})
        lookup.assert_called_once_with(db, "t123")

    def test_admin_scores_read_and_save_and_delete(self):
        db = Mock()
        db.is_admin.return_value = True
        db.scores_list.return_value = [{"movie_id": 7, "final_score": 88.5}]

        with patch.object(api, "_database", return_value=db):
            listed = api.admin_read("scores", identity=self.identity)
            self.assertEqual(listed["items"], [{"movie_id": 7, "final_score": 88.5}])
            self.assertEqual(len(listed["parameters"]), 7)
            self.assertEqual(listed["bands"][0]["label"], "All-Time Masterpiece")

            save_body = api.AdminAction(
                action="save-score",
                payload={
                    "movie": {"id": "t123", "title": "Example"},
                    "values": {
                        "story": 9,
                        "direction": 9,
                        "cinematography": 8,
                        "acting": 8,
                        "originality": 9,
                        "audience": 8,
                        "impact": 9,
                    },
                    "explanation": "Strong direction.",
                    "audience_provisional": True,
                    "is_published": True,
                },
            )
            with patch.object(api.store, "clear") as clear_cache:
                self.assertEqual(api.admin_action(save_body, identity=self.identity), {"ok": True})
                clear_cache.assert_called_once()
            db.save_score.assert_called_once()

            delete_body = api.AdminAction(action="delete-score", payload={"movie_id": 7})
            self.assertEqual(api.admin_action(delete_body, identity=self.identity), {"ok": True})
            db.delete_score.assert_called_once_with("admin123", 7)

    def test_admin_save_score_rejects_invalid_values(self):
        db = Mock()
        db.is_admin.return_value = True
        bad_body = api.AdminAction(
            action="save-score",
            payload={
                "movie": {"id": "t123", "title": "Example"},
                "values": {"story": 11},
            },
        )
        with patch.object(api, "_database", return_value=db):
            with self.assertRaises(HTTPException) as exc:
                api.admin_action(bad_body, identity=self.identity)
        self.assertEqual(exc.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
