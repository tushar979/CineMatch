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

    def test_genre_breakdown_sums_to_100_for_1_6_and_20_movies(self):
        # 1 movie with 3 genres -> 34 + 33 + 33 = 100
        g1 = wrapped.compute_genre_breakdown(wrapped.Counter({"Thriller": 1, "Action": 1, "Drama": 1}))
        self.assertEqual(sum(r["pct"] for r in g1), 100)

        # 6 movies with 6 genres -> top 4 + Other = 5 rows summing to 100
        g6 = wrapped.compute_genre_breakdown(
            wrapped.Counter({"Thriller": 4, "Action": 3, "Drama": 2, "Comedy": 2, "Sci-Fi": 1, "Mystery": 1})
        )
        self.assertEqual(len(g6), 5)
        self.assertEqual(g6[-1]["name"], "Other")
        self.assertEqual(sum(r["pct"] for r in g6), 100)

        # 20 movies
        g20 = wrapped.compute_genre_breakdown(
            wrapped.Counter({"Thriller": 12, "Drama": 8, "Action": 5, "Comedy": 4, "Horror": 2, "Romance": 1})
        )
        self.assertEqual(len(g20), 5)
        self.assertEqual(sum(r["pct"] for r in g20), 100)

    def test_twenty_saved_movies_full_cast_watch_time_and_no_wishlist_runtime(self):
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
                    {"id": 10, "name": "Billed 1", "order": 0, "photo": None},
                    {"id": 30, "name": "Deep Cast Star", "order": 18, "photo": "https://image.tmdb.org/t/p/w185/deep.jpg"},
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
        # Watch time only sums Liked (10) + Watched (6) = 16 * 120 = 1920 min (excludes 4 wishlist!)
        self.assertEqual(res["total_watch_time"]["minutes"], 1920)
        self.assertEqual(res["total_watch_time"]["formatted"], "32 h 0 min")
        self.assertEqual(sum(g["pct"] for g in res["genre_breakdown"]), 100)
        self.assertEqual(res["favourite_director"]["name"], "Auteur Director")
        self.assertNotIn("decade", res)
        self.assertNotIn("year", res)


if __name__ == "__main__":
    unittest.main()
