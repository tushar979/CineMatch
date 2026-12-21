import os
import unittest
from unittest.mock import Mock, patch

import api


class FeaturesBatchTest(unittest.TestCase):
    def setUp(self):
        with api._BUG_RATE_LOCK:
            api._BUG_USER_WINDOWS.clear()
            api._BUG_GLOBAL_DAY.clear()

    def test_me_scopes_industries_to_preferred_and_hides_password_for_google(self):
        db = Mock()
        db.sign_in.return_value = "user"
        db.load.return_value = {"liked": {}, "watched": {}, "reminders": {}}
        db.get_profile.return_value = {
            "full_name": "Tushar C",
            "username": "tushar_c",
            "preferred_industries": ["Hindi (Bollywood)", "Hollywood"],
            "default_industry": "Hollywood",
        }
        google_identity = api.Identity(
            subject="u1",
            user_id="u1",
            email="u1@example.com",
            name="Tushar C",
            provider="google",
        )
        with patch.object(api, "_database", return_value=db):
            res = api.me(identity=google_identity)

        self.assertFalse(res["can_change_password"])
        self.assertEqual(res["industries"], ["All", "Hindi (Bollywood)", "Hollywood"])
        self.assertEqual(res["profile"]["default_industry"], "Hollywood")

    def test_recommendations_uses_preferred_industries_from_profile(self):
        db = Mock()
        db.get_profile.return_value = {
            "full_name": "Tushar C",
            "username": "tushar_c",
            "preferred_industries": ["Korean", "Japanese"],
            "default_industry": "All",
        }
        db.load.return_value = {"liked": {}, "watched": {}, "reminders": {}}
        identity = api.Identity(subject="u2", user_id="u2", email="u2@example.com")
        captured = {}

        def fake_catalog(industry, preferred_industries=None):
            captured["industry"] = industry
            captured["preferred"] = preferred_industries
            cat = Mock()
            cat.live = False
            cat.trending.return_value = [{"id": "t1", "title": "Seoul Drift", "year": 2025, "genres": ["Drama"]}]
            return cat

        with patch.object(api, "_database", return_value=db), \
                patch.object(api, "_catalog", side_effect=fake_catalog):
            body = api.RecommendationRequest(industry="All", limit=10)
            res = api.recommendations(body=body, identity=identity)

        self.assertEqual(captured["industry"], "All")
        self.assertEqual(captured["preferred"], ["Korean", "Japanese"])
        self.assertEqual(len(res["items"]), 1)

    def test_bug_report_sends_escaped_resend_email_and_handles_failure_gracefully(self):
        db = Mock()
        db.save_bug_report.side_effect = lambda row: {**row, "id": 42, "created_at": "2026-12-21T06:00:00Z"}
        db.get_profile.return_value = {"full_name": "Tushar <Admin>", "username": "tushar_99"}
        identity = api.Identity(subject="u3", user_id="u3", email="u3@example.com", name="Tushar")
        posted = {}

        class FakeResp:
            ok = True

        def fake_post(url, headers=None, json=None, timeout=None):
            posted["url"] = url
            posted["headers"] = headers
            posted["json"] = json
            return FakeResp()

        env = {
            "BUG_REPORT_TO": "bugs-test@example.com",
            "BUG_REPORT_FROM": "noreply@leep.website",
            "RESEND_API_KEY": "re_test_key",
        }
        with patch.object(api, "_database", return_value=db), \
                patch.dict(os.environ, env, clear=False), \
                patch.object(api.requests, "post", side_effect=fake_post):
            body = api.BugReportRequest(
                title="Button <script>alert(1)</script> bug",
                description="Description with <b>HTML</b> that is longer than 20 chars.",
                category="UI",
                page_url="https://leep.website/trending",
                user_agent="Chrome/130",
                screen_size="375x812",
            )
            res = api.submit_bug_report(body=body, identity=identity)

        self.assertEqual(res, {"ok": True, "message": "Thanks, your report was received."})
        self.assertEqual(posted["url"], "https://api.resend.com/emails")
        self.assertEqual(posted["json"]["subject"], "[LEEP bug] Button <script>alert(1)</script> bug")
        self.assertIn("&lt;b&gt;HTML&lt;/b&gt;", posted["json"]["html"])
        self.assertIn("Tushar &lt;Admin&gt; (@tushar_99)", posted["json"]["html"])
        self.assertIn("https://leep.website/trending", posted["json"]["html"])
        self.assertIn("375x812", posted["json"]["html"])

        # Email delivery failure still returns success message because report was saved.
        with patch.object(api, "_database", return_value=db), \
                patch.dict(os.environ, env, clear=False), \
                patch.object(api.requests, "post", side_effect=api.requests.RequestException("Resend down")):
            res2 = api.submit_bug_report(body=body, identity=identity)
        self.assertEqual(res2, {"ok": True, "message": "Thanks, your report was received."})

        # 3rd succeeds, 4th within 1 hour hits 429 rate limit
        with patch.object(api, "_database", return_value=db), \
                patch.dict(os.environ, env, clear=False), \
                patch.object(api.requests, "post", side_effect=fake_post):
            api.submit_bug_report(body=body, identity=identity)
            with self.assertRaises(api.HTTPException) as ctx:
                api.submit_bug_report(body=body, identity=identity)
        self.assertEqual(ctx.exception.status_code, 429)


if __name__ == "__main__":
    unittest.main()
