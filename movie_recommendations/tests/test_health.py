import asyncio
import json
import unittest

import api


def _asgi_request(method: str, path: str, headers: list[tuple[bytes, bytes]] | None = None):
    async def _run():
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method,
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": headers or [],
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
        resp_headers = dict(next(m.get("headers", []) for m in messages if m["type"] == "http.response.start"))
        body = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
        return status, resp_headers, body

    return asyncio.run(_run())


class HealthEndpointTest(unittest.TestCase):
    def test_api_health_get_and_head_without_token(self):
        status, _, body = _asgi_request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body.decode("utf-8")), {"status": "ok"})

        head_status, _, _ = _asgi_request("HEAD", "/api/health")
        self.assertEqual(head_status, 200)

    def test_health_alias_get_and_head_without_token(self):
        status, _, body = _asgi_request("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body.decode("utf-8")), {"status": "ok"})

        head_status, _, _ = _asgi_request("HEAD", "/health")
        self.assertEqual(head_status, 200)

    def test_health_with_cors_origin_header(self):
        status, headers, body = _asgi_request(
            "GET",
            "/api/health",
            headers=[(b"origin", b"http://localhost:5173")],
        )
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body.decode("utf-8")), {"status": "ok"})
        self.assertEqual(headers.get(b"access-control-allow-origin"), b"http://localhost:5173")


if __name__ == "__main__":
    unittest.main()
