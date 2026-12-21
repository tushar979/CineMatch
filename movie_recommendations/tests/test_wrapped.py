import unittest
from unittest.mock import patch

import wrapped


class LeepWrappedTest(unittest.TestCase):
    def setUp(self):
        with wrapped._CREDITS_LOCK:
            wrapped._CREDITS_CACHE.clear()

    def test_zero_and_two_saved_movies_are_locked(self):
        res0 = wrapped.build_wrapped({"liked": {}, "watched": {}, "reminders": {}}, tmdb_key="")
        self.assertFalse(res0["unlocked"])
        self.assertEqual(res0["unique_count"], 0)
        self.assertEqual(res0["message"], "Like or watch a few movies to unlock your Wrapped.")

        res2 = wrapped.build_wrapped(
            {
                "liked": {"t1": {"id": "t1", "title": "One"}, "t2": {"id": "t2", "title": "Two"}},
                "watched": {},
                "reminders": {},
            },
            tmdb_key="",
        )
        self.assertFalse(res2["unlocked"])
        self.assertEqual(res2["unique_count"], 2)
        self.assertEqual(res2["message"], "Like or watch a few movies to unlock your Wrapped.")

    def test_twenty_saved_movies_computes_real_stats_and_no_decade_or_year(self):
        liked = {}
        watched = {}
        reminders = {}
        for i in range(1, 21):
            movie = {
                "id": f"t{i}",
                "title": f"Film {i}",
                "genres": ["Thriller", "Drama"] if i <= 12 else ["Comedy"],
                "lang": "hi" if i <= 14 else "en",
                "rating": 8.5 if i <= 5 else 7.0,
            }
            if i <= 10:
                liked[movie["id"]] = movie
            elif i <= 16:
                watched[movie["id"]] = movie
            else:
                reminders[movie["id"]] = movie

        def fake_credits(tmdb_id, tmdb_key):
            return {
                "runtime": 120,
                "genres": ["Thriller"],
                "lang": "hi" if tmdb_id <= 14 else "en",
                "cast": [
                    {"id": 10, "name": "Lead Star", "order": 0, "photo": "https://image.tmdb.org/t/p/w185/lead.jpg"},
                    {"id": 20, "name": "Co Star", "order": 1, "photo": None},
                ],
                "directors": [
                    {"id": 99, "name": "Auteur Director", "photo": "https://image.tmdb.org/t/p/w185/dir.jpg"},
                ],
            }

        with patch.object(wrapped, "_fetch_tmdb_movie_credits", side_effect=fake_credits):
            res = wrapped.build_wrapped(
                {"liked": liked, "watched": watched, "reminders": reminders},
                preferred_industries=["Hindi (Bollywood)"],
                tmdb_key="fake_key",
            )

        self.assertTrue(res["unlocked"])
        self.assertEqual(res["unique_count"], 20)
        self.assertEqual(res["totals"], {"liked": 10, "watched": 6, "wishlist": 4})
        self.assertEqual(res["top_genre"]["name"], "Thriller")
        self.assertEqual(res["top_industry"]["name"], "Hindi (Bollywood)")
        self.assertEqual(res["favourite_actor"]["name"], "Lead Star")
        self.assertEqual(res["favourite_actor"]["subtitle"], "appears in 20 of your movies")
        self.assertEqual(res["favourite_director"]["name"], "Auteur Director")
        self.assertEqual(res["total_watch_time"]["minutes"], 2400)
        self.assertEqual(res["total_watch_time"]["formatted"], "40h 0m")
        self.assertEqual(res["personality"]["label"], "The Edge-of-Seat Watcher")
        self.assertNotIn("decade", res)
        self.assertNotIn("year", res)


if __name__ == "__main__":
    unittest.main()
