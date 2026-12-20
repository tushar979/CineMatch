import unittest
from datetime import date, timedelta
from unittest.mock import Mock, patch

from fastapi import HTTPException

import api
import catalog as catalog_module
from db import Database


class ProfilesAndFiltersTest(unittest.TestCase):
    def setUp(self):
        self.user = api.Identity(
            subject="auth0|user1",
            user_id="user1234567890ab",
            email="user@example.com",
            name="User One",
        )
        self.admin = api.Identity(
            subject="auth0|admin1",
            user_id="admin1234567890a",
            email="admin@example.com",
            name="Admin One",
        )
        with api._USERNAME_RATE_LOCK:
            api._USERNAME_RATE_WINDOWS.clear()
        with api._FILTER_CACHE_LOCK:
            api._FILTER_CACHE.clear()
        with catalog_module._ACTOR_CACHE_LOCK:
            catalog_module._ACTOR_CACHE.clear()

    def test_me_returns_null_profile_before_onboarding_and_omits_dob_after(self):
        db = Mock()
        db.sign_in.return_value = "user"
        db.load.return_value = {"liked": {}, "watched": {}, "reminders": {}}
        db.get_profile.return_value = None
        with patch.object(api, "_database", return_value=db):
            res = api.me(identity=self.user)
        self.assertIsNone(res["profile"])
        self.assertTrue(res["profile_schema_ready"])

        db.get_profile.return_value = {
            "full_name": "Test User",
            "username": "test_user",
            "preferred_industries": ["Bollywood", "Hollywood"],
            "default_industry": "Bollywood",
        }
        with patch.object(api, "_database", return_value=db):
            res2 = api.me(identity=self.user)
        self.assertEqual(res2["profile"]["default_industry"], "Bollywood")
        self.assertNotIn("date_of_birth", res2["profile"])

    def test_username_availability_and_rate_limit(self):
        db = Mock()
        db.username_available.return_value = False
        with patch.object(api, "_database", return_value=db):
            invalid = api.username_available(u="ab", identity=self.user)
            self.assertFalse(invalid["available"])
            self.assertFalse(invalid["valid"])

            taken = api.username_available(u="Taken_Name", identity=self.user)
            self.assertFalse(taken["available"])
            self.assertTrue(taken["valid"])

            for _ in range(28):
                api.username_available(u="free_name", identity=self.user)
            with self.assertRaises(HTTPException) as exc:
                api.username_available(u="free_name", identity=self.user)
            self.assertEqual(exc.exception.status_code, 429)

    def test_profile_rejects_under_13_and_taken_username_and_hides_dob(self):
        db = Mock()
        under_13 = (date.today() - timedelta(days=365 * 12)).isoformat()
        with patch.object(api, "_database", return_value=db):
            with self.assertRaises(HTTPException) as exc:
                api.upsert_profile(
                    api.ProfileRequest(
                        full_name="Young Viewer",
                        username="young_viewer",
                        date_of_birth=under_13,
                        preferred_industries=["Bollywood"],
                        default_industry="Bollywood",
                    ),
                    identity=self.user,
                )
            self.assertEqual(exc.exception.status_code, 422)

        db.save_profile.side_effect = ValueError("That username is already taken.")
        valid_dob = "2000-05-15"
        with patch.object(api, "_database", return_value=db):
            with self.assertRaises(HTTPException) as exc:
                api.upsert_profile(
                    api.ProfileRequest(
                        full_name="Valid Viewer",
                        username="taken_user",
                        date_of_birth=valid_dob,
                        preferred_industries=["Bollywood"],
                        default_industry="Bollywood",
                    ),
                    identity=self.user,
                )
            self.assertEqual(exc.exception.status_code, 409)

        db.save_profile.side_effect = None
        db.save_profile.return_value = {
            "full_name": "Valid Viewer",
            "username": "valid_user",
            "preferred_industries": ["Bollywood", "South Indian"],
            "default_industry": "South Indian",
        }
        with patch.object(api, "_database", return_value=db):
            saved = api.upsert_profile(
                api.ProfileRequest(
                    full_name="Valid Viewer",
                    username="valid_user",
                    date_of_birth=valid_dob,
                    preferred_industries=["Bollywood", "South Indian"],
                    default_industry="South Indian",
                ),
                identity=self.user,
            )
        self.assertEqual(saved["profile"]["username"], "valid_user")
        self.assertNotIn("date_of_birth", saved["profile"])

    def test_db_username_available_escapes_underscore_and_checks_case_insensitively(self):
        database = Database("https://example.supabase.co", "key")
        with patch.object(database, "_call", return_value=[{"id": "other", "username": "Cine_Fan"}]) as call:
            self.assertFalse(database.username_available("cine_fan", exclude_user_id="mine"))
            self.assertEqual(call.call_args.args[2]["username"], "ilike.cine\\_fan")
        with patch.object(database, "_call", return_value=[{"id": "mine", "username": "Cine_Fan"}]):
            self.assertTrue(database.username_available("cine_fan", exclude_user_id="mine"))

    def test_actors_round_robin_by_preferred_industries_and_cached(self):
        def fake_get(_key, path, **params):
            query = params.get("query", "")
            return {"results": [{
                "id": abs(hash(query)) % 100000,
                "name": query,
                "known_for_department": "Acting",
                "popularity": 90,
                "profile_path": "/p.jpg",
            }]}

        cat = catalog_module.Catalog("tmdb-key", "All")
        with patch.dict(catalog_module.CURATED_ACTORS, {
            "Hindi (Bollywood)": ["Bolly One", "Bolly Two"],
            "Hollywood": ["Holly One", "Holly Two"],
        }, clear=True), \
                patch.dict(catalog_module._ACTOR_TMDB_CACHE, {}, clear=True), \
                patch("catalog._save_actor_tmdb_cache"), \
                patch("catalog._get", side_effect=fake_get) as get_mock:
            first = cat.actors("", industries=["Hindi (Bollywood)", "Hollywood"])
            second = cat.actors("", industries=["Hindi (Bollywood)", "Hollywood"])
        self.assertEqual([a["name"] for a in first], ["Bolly One", "Holly One", "Bolly Two", "Holly Two"])
        self.assertEqual([a["industry"] for a in first], ["Hindi (Bollywood)", "Hollywood", "Hindi (Bollywood)", "Hollywood"])
        self.assertEqual(first, second)
        self.assertEqual(get_mock.call_count, 4)

    def test_filtered_trending_collects_across_pages_and_caches(self):
        fake_catalog = Mock()
        fake_catalog.live = True

        def fake_page(genre, page_num, **_kwargs):
            if page_num > 4:
                return []
            return [
                {
                    "id": f"t{page_num}_{i}",
                    "title": f"Film {page_num}-{i}",
                    "year": 2024,
                    "genres": ["Action" if i < 4 else "Comedy"],
                    "rating": 7.5,
                    "lang": "en",
                    "story": "Story",
                }
                for i in range(5)
            ]

        fake_catalog.trending_page.side_effect = fake_page
        with patch.object(api, "_catalog", return_value=fake_catalog), \
                patch.object(api, "_database", return_value=None):
            res = api.home_section(section="trending", genres="Action", limit=15, batch=0, identity=self.user)
            res_cached = api.home_section(section="trending", genres="Action", limit=15, batch=0, identity=self.user)
        self.assertEqual(len(res["items"]), 15)
        self.assertEqual(res, res_cached)
        self.assertEqual(fake_catalog.trending_page.call_count, 4)

    def test_admin_access_blocks_normal_user_and_allows_admin(self):
        db = Mock()
        db.sign_in.return_value = "user"
        db.is_admin.return_value = False
        with patch.object(api, "_database", return_value=db):
            with self.assertRaises(HTTPException) as exc:
                api.admin_access(identity=self.user)
            self.assertEqual(exc.exception.status_code, 403)

        db.sign_in.return_value = "admin"
        db.is_admin.return_value = True
        with patch.object(api, "_database", return_value=db):
            self.assertEqual(api.admin_access(identity=self.admin), {"role": "admin"})


if __name__ == "__main__":
    unittest.main()
