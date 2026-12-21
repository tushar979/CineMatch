import asyncio
import json
import time
import unittest
from unittest.mock import Mock, patch

import api
import db as db_module
import homepage_snapshot


def _asgi_get(path: str):
    async def _run():
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": [],
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }
        messages = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            messages.append(message)

        await api.app(scope, receive, send)
        status = next(m["status"] for m in messages if m["type"] == "http.response.start")
        body = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
        return status, json.loads(body.decode("utf-8"))

    return asyncio.run(_run())


class FakeCatalog:
    live = False

    def trending(self, genre="All", pages=2):
        return [{"id": "t1", "title": "Trending One", "year": 2025, "genres": ["Drama"]}]

    def family_page(self, page=1):
        if page > 1:
            return []
        return [{"id": "t2", "title": "Family One", "year": 2024, "genres": ["Family"]}]

    def upcoming(self, pages=2):
        return [{"id": "t3", "title": "Upcoming One", "year": 2027, "genres": ["Sci-Fi"]}]

    def vault_list(self, collection, pages=1):
        return [{"id": f"t_{collection[:2]}", "title": f"{collection} Film", "year": 2020, "genres": ["Drama"]}]


class HomepageSnapshotTest(unittest.TestCase):
    def setUp(self):
        homepage_snapshot._memory_snapshot = None

    def test_generate_and_increment_snapshot_version(self):
        db = Mock()
        db.get_homepage_snapshot.return_value = None
        with patch.object(homepage_snapshot.store, "editors_choice", return_value=[{"movie": {"id": "t4", "title": "Editor Pick"}, "note": "Top pick", "category": "Editor's Pick", "categories": []}]), \
                patch.object(homepage_snapshot.store, "hidden_gems", return_value=[{"movie": {"id": "t5", "title": "Hidden Gem"}, "note": "Gem", "category": "Gem", "categories": []}]), \
                patch.object(homepage_snapshot.store, "collection_changes", return_value=([], set())), \
                patch.object(homepage_snapshot.ratings, "prefetch"), \
                patch.object(homepage_snapshot.ratings, "get", return_value=None):
            snap = homepage_snapshot.get_or_create_snapshot(db, lambda _: FakeCatalog(), lambda movies: movies)

        self.assertEqual(snap["version"], 1)
        self.assertIn("trending", snap["sections"])
        self.assertIn("for-you", snap["sections"])
        self.assertIn("family", snap["sections"])
        self.assertIn("upcoming", snap["sections"])
        self.assertIn("editors-choice", snap["sections"])
        self.assertIn("hidden-gems", snap["sections"])
        self.assertIn("World Cinema", snap["sections"]["collection"])
        self.assertIn("Indian Cinema", snap["sections"]["collection"])
        db.save_homepage_snapshot.assert_called_once()

        # Simulate trending TTL expired while upcoming is still fresh -> only trending refreshes, version becomes 2
        snap["section_updated_at"]["trending"] = "2020-01-01T00:00:00+00:00"
        homepage_snapshot._memory_snapshot = snap
        with patch.object(homepage_snapshot.store, "editors_choice", side_effect=AssertionError("Should not refresh fresh editors-choice")), \
                patch.object(homepage_snapshot.ratings, "prefetch"), \
                patch.object(homepage_snapshot.ratings, "get", return_value=None):
            updated = homepage_snapshot.refresh_due_sections(db, lambda _: FakeCatalog(), lambda movies: movies)
        self.assertEqual(updated["version"], 2)

    def test_failed_refresh_preserves_last_valid_snapshot(self):
        db = Mock()
        existing = {
            "id": "public_home",
            "version": 4,
            "hero": homepage_snapshot.DEFAULT_HERO,
            "sections": {"trending": {"items": [{"movie": {"id": "t1", "title": "Kept"}}]}},
            "section_updated_at": {s: "2020-01-01T00:00:00+00:00" for s in homepage_snapshot.SECTION_TTLS},
            "generated_at": "2020-01-01T00:00:00+00:00",
        }
        homepage_snapshot._memory_snapshot = existing

        def broken_catalog(_):
            raise RuntimeError("TMDB down")

        with patch.object(homepage_snapshot.store, "editors_choice", side_effect=RuntimeError("DB down")), \
                patch.object(homepage_snapshot.store, "hidden_gems", side_effect=RuntimeError("DB down")):
            result = homepage_snapshot.refresh_due_sections(db, broken_catalog, lambda movies: movies)

        self.assertEqual(result["version"], 4)
        self.assertEqual(result["sections"]["trending"]["items"][0]["movie"]["id"], "t1")
        db.save_homepage_snapshot.assert_not_called()

    def test_public_endpoints_do_not_require_auth(self):
        sample = {
            "id": "public_home",
            "version": 7,
            "hero": homepage_snapshot.DEFAULT_HERO,
            "sections": {"trending": {"items": [{"movie": {"id": "t1", "title": "Public Film"}}]}},
            "section_updated_at": {"trending": "2026-12-21T00:00:00+00:00"},
            "generated_at": "2026-12-21T00:00:00+00:00",
        }
        homepage_snapshot._memory_snapshot = sample
        with patch.object(api, "_database", return_value=None):
            ver_status, ver_body = _asgi_get("/api/homepage/version")
            snap_status, snap_body = _asgi_get("/api/homepage/snapshot")

        self.assertEqual(ver_status, 200)
        self.assertEqual(ver_body["version"], 7)
        self.assertEqual(snap_status, 200)
        self.assertEqual(snap_body["version"], 7)

    def test_db_save_persists_user_likes_to_supabase(self):
        db = db_module.Database("https://example.supabase.co", "secret")
        calls = []
        db._call = lambda method, table, params=None, rows=None, prefer=None: calls.append((method, table)) or []
        db._movie_ids = lambda movies: {k: 101 for k in movies}
        db.load = lambda user_id: {"liked": {"t99": {"id": "t99", "title": "Liked Film"}}, "watched": {}, "reminders": {}}

        before = {"liked": {}, "watched": {}, "reminders": {}}
        after = {
            "liked": {"t99": {"id": "t99", "title": "Liked Film"}},
            "watched": {},
            "reminders": {},
        }
        db.save("user-1", before, after)
        self.assertIn(("POST", "user_favourites"), calls)


if __name__ == "__main__":
    unittest.main()
