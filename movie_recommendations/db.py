"""Saves users, their likes, watched movies and reminders in Supabase (tables are in schema.sql)."""
import requests

NAMES = ("liked", "watched", "reminders")
FLAGS = {"watched": "watched", "reminders": "reminder"}  # list name -> column in user_watchlists


class Database:
    def __init__(self, url, key):
        self.url = url.strip().rstrip("/").removesuffix("/rest/v1") + "/rest/v1/"
        self.headers = {"apikey": key}
        if key.startswith("eyJ"):  # older style "service_role" keys also need this header
            self.headers["Authorization"] = f"Bearer {key}"

    def _call(self, method, table, params=None, rows=None, prefer=None):
        headers = {**self.headers, **({"Prefer": prefer} if prefer else {})}
        try:
            reply = requests.request(method, self.url + table, headers=headers, params=params,
                                     json=rows, timeout=(5, 10))
            reply.raise_for_status()
            return reply.json() if reply.content else []
        except (requests.RequestException, ValueError) as error:
            # Only the table and status code are logged, never the address or key.
            status = getattr(getattr(error, "response", None), "status_code", type(error).__name__)
            print(f"Database {method} {table} failed: {status}")
            raise RuntimeError("database unavailable") from None

    def sign_in(self, user_id, email, name):
        """Record the user and return their role. The role is never sent, so it cannot be changed from here."""
        rows = self._call("POST", "users", params={"on_conflict": "id"},
                          rows={"id": user_id, "email": email, "name": name},
                          prefer="resolution=merge-duplicates,return=representation")
        return rows[0]["role"] if rows else "user"

    def load(self, user_id):
        mine = {"user_id": f"eq.{user_id}"}
        data = {name: {} for name in NAMES}
        for row in self._call("GET", "user_favourites", {**mine, "select": "movies(app_id,details)"}):
            movie = row["movies"]
            data["liked"][movie["app_id"]] = movie["details"]
        for row in self._call("GET", "user_watchlists", {**mine, "select": "watched,reminder,movies(app_id,details)"}):
            movie = row["movies"]
            for name, column in FLAGS.items():
                if row[column]:
                    data[name][movie["app_id"]] = movie["details"]
        return data

    def _movie_ids(self, movies):
        """Add any movies not stored yet (never overwriting edits) and return their database numbers."""
        rows = [{"app_id": app_id,
                 "tmdb_id": int(app_id[1:]) if app_id[:1] == "t" and app_id[1:].isdigit() else None,
                 "title": m["title"], "release_year": m.get("year"), "release_date": m.get("date") or None,
                 "language": m.get("lang"), "overview": m.get("story"), "poster_url": m.get("poster"),
                 "details": m} for app_id, m in movies.items()]
        self._call("POST", "movies", {"on_conflict": "app_id"}, rows, "resolution=ignore-duplicates,return=minimal")
        found = self._call("GET", "movies", {"app_id": _in(movies), "select": "id,app_id"})
        return {row["app_id"]: row["id"] for row in found}

    def save(self, user_id, before, now):
        """Write only what changed here, so changes made on another device are not lost."""
        added = {name: {k: now[name][k] for k in set(now[name]) - set(before[name])} for name in NAMES}
        removed = {name: set(before[name]) - set(now[name]) for name in NAMES}
        changed = {}
        for name in NAMES:
            changed.update(added[name])
            changed.update({k: before[name][k] for k in removed[name]})
        if changed:
            ids = self._movie_ids(changed)
            mine = {"user_id": f"eq.{user_id}"}
            if added["liked"]:
                self._call("POST", "user_favourites", {"on_conflict": "user_id,movie_id"},
                           [{"user_id": user_id, "movie_id": ids[k]} for k in added["liked"]],
                           "resolution=ignore-duplicates,return=minimal")
            if removed["liked"]:
                self._call("DELETE", "user_favourites", {**mine, "movie_id": _in(ids[k] for k in removed["liked"])})
            for name, column in FLAGS.items():
                if added[name]:
                    self._call("POST", "user_watchlists", {"on_conflict": "user_id,movie_id"},
                               [{"user_id": user_id, "movie_id": ids[k], column: True} for k in added[name]],
                               "resolution=merge-duplicates,return=minimal")
                if removed[name]:
                    self._call("PATCH", "user_watchlists", {**mine, "movie_id": _in(ids[k] for k in removed[name])},
                               {column: False})
            self._call("DELETE", "user_watchlists", {**mine, "watched": "is.false", "reminder": "is.false"})
        return self.load(user_id)


def _in(values):
    return "in.(" + ",".join(str(v) for v in values) + ")"