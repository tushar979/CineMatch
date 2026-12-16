"""Saves users, their likes, watched movies and reminders in Supabase (tables are in schema.sql)."""
import time
from datetime import datetime, timedelta, timezone

import requests

NAMES = ("liked", "watched", "reminders")
FLAGS = {"watched": "watched", "reminders": "reminder"}  # list name -> column in user_watchlists


class Database:
    _down_until = 0.0  # after a timeout, skip the database for a short while so the site stays quick

    def __init__(self, url, key):
        self.url = url.strip().rstrip("/").removesuffix("/rest/v1") + "/rest/v1/"
        self.headers = {"apikey": key}
        if key.startswith("eyJ"):  # older style "service_role" keys also need this header
            self.headers["Authorization"] = f"Bearer {key}"

    def _call(self, method, table, params=None, rows=None, prefer=None):
        headers = {**self.headers, **({"Prefer": prefer} if prefer else {})}
        if time.time() < Database._down_until:
            raise RuntimeError("database unavailable")
        try:
            reply = requests.request(method, self.url + table, headers=headers, params=params,
                                     json=rows, timeout=(5, 10))
            reply.raise_for_status()
            return reply.json() if reply.content else []
        except (requests.Timeout, requests.ConnectionError) as error:
            Database._down_until = time.time() + 30
            print(f"Database {method} {table} failed: {type(error).__name__} (pausing database calls for 30 seconds)")
            raise RuntimeError("database unavailable") from None
        except (requests.RequestException, ValueError) as error:
            # Only the table and status code are logged, never the address or key.
            status = getattr(getattr(error, "response", None), "status_code", type(error).__name__)
            print(f"Database {method} {table} failed: {status}")
            raise RuntimeError("database unavailable") from None

    def select(self, table, params):
        """Read rows from any table (used for the editorial content)."""
        return self._call("GET", table, {("or" if k == "or_" else k): v for k, v in params.items()})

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
        ids = {row["app_id"]: row["id"] for row in found}
        if len(ids) != len(movies):  # a movie could not be stored, so do not write a half-saved list
            print("Database could not store every movie")
            raise RuntimeError("database unavailable")
        return ids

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

    # ---------- OMDb cache ----------
    def omdb_get(self, imdb_id):
        since = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        try:
            rows = self._call("GET", "omdb_cache", {"imdb_id": f"eq.{imdb_id}", "checked_at": f"gte.{since}", "select": "*"})
        except RuntimeError:
            return None
        return rows[0] if rows else None

    def omdb_put(self, imdb_id, data):
        row = {k: data.get(k) for k in ("imdb_rating", "imdb_votes", "rotten_tomatoes", "metascore", "awards")}
        try:
            self._call("POST", "omdb_cache", {"on_conflict": "imdb_id"},
                       {**row, "imdb_id": imdb_id, "checked_at": datetime.now(timezone.utc).isoformat()},
                       "resolution=merge-duplicates,return=minimal")
        except RuntimeError:
            pass

    # ---------- administrator actions. Each one re-checks the role in the database. ----------
    def is_admin(self, user_id):
        rows = self._call("GET", "users", {"id": f"eq.{user_id}", "select": "role"})
        return bool(rows) and rows[0]["role"] == "admin"

    def _admin(self, user_id):
        if not self.is_admin(user_id):
            raise PermissionError("Only administrators can do this.")

    def ensure_movie(self, movie):
        """Store (or refresh) the movie row that editorial choices point to, and return its number."""
        row = {"app_id": movie["id"], "title": movie["title"], "release_year": movie.get("year"),
               "release_date": movie.get("date") or None, "language": movie.get("lang"),
               "overview": movie.get("story"), "poster_url": movie.get("poster"), "details": movie, "is_published": True,
               "tmdb_id": int(movie["id"][1:]) if movie["id"][:1] == "t" and movie["id"][1:].isdigit() else None}
        self._call("POST", "movies", {"on_conflict": "app_id"}, row, "resolution=merge-duplicates,return=minimal")
        found = self._call("GET", "movies", {"app_id": f"eq.{movie['id']}", "select": "id"})
        if not found:
            raise RuntimeError("database unavailable")
        return found[0]["id"]

    def scores_list(self, user_id):
        self._admin(user_id)
        return self._call("GET", "cinematic_scores", {"select": "*,movies(app_id,title,details)", "order": "updated_at.desc"})

    def save_score(self, user_id, movie, values, explanation, provisional, published):
        self._admin(user_id)
        movie_id = self.ensure_movie(movie)
        self._call("POST", "cinematic_scores", {"on_conflict": "movie_id"},
                   {"movie_id": movie_id, **values, "explanation": explanation or None, "audience_provisional": provisional,
                    "is_published": published, "updated_by": user_id, "updated_at": datetime.now(timezone.utc).isoformat()},
                   "resolution=merge-duplicates,return=minimal")

    def delete_score(self, user_id, movie_id):
        self._admin(user_id)
        self._call("DELETE", "cinematic_scores", {"movie_id": f"eq.{movie_id}"})

    def picks_list(self, user_id):
        self._admin(user_id)
        return self._call("GET", "editors_choice", {"select": "*,movies(app_id,title,details)", "order": "position.asc,id.asc"})

    def save_pick(self, user_id, movie, fields):
        self._admin(user_id)
        movie_id = self.ensure_movie(movie)
        self._call("POST", "editors_choice", {"on_conflict": "movie_id,category"}, {"movie_id": movie_id, **fields,
                   "updated_at": datetime.now(timezone.utc).isoformat()}, "resolution=merge-duplicates,return=minimal")

    def update_pick(self, user_id, pick_id, **fields):
        self._admin(user_id)
        allowed = {k: v for k, v in fields.items() if k in ("position", "is_published", "is_featured")}
        if allowed:
            self._call("PATCH", "editors_choice", {"id": f"eq.{pick_id}"}, allowed)

    def delete_pick(self, user_id, pick_id):
        self._admin(user_id)
        self._call("DELETE", "editors_choice", {"id": f"eq.{pick_id}"})

    # ---- Hidden Gems and site settings ----
    def setting_get(self, key):
        rows = self._call("GET", "site_settings", {"key": f"eq.{key}", "select": "value"})
        return rows[0]["value"] if rows else None

    def setting_put(self, key, value):
        self._call("POST", "site_settings", {"on_conflict": "key"},
                   {"key": key, "value": value, "updated_at": datetime.now(timezone.utc).isoformat()},
                   "resolution=merge-duplicates,return=minimal")

    def admin_setting(self, user_id, key, value):
        self._admin(user_id)
        self.setting_put(key, value)

    def gem_ids(self):
        """App ids of every film already judged (any status), so a refresh does not repeat or undo admin choices."""
        rows = self._call("GET", "hidden_gems", {"select": "movies(app_id)"})
        return {r["movies"]["app_id"] for r in rows if r.get("movies")}

    def gem_save(self, movie, categories, eligibility, description):
        """Add a new automatic gem. An existing row (featured / excluded by an admin) is left alone."""
        movie_id = self.ensure_movie(movie)
        if self._call("GET", "hidden_gems", {"movie_id": f"eq.{movie_id}", "select": "movie_id"}):
            return
        self._call("POST", "hidden_gems", None, {"movie_id": movie_id, "categories": categories, "status": "auto",
                   "eligibility": eligibility, "description": description, "is_published": True}, "return=minimal")

    def gems_list(self, user_id):
        self._admin(user_id)
        return self._call("GET", "hidden_gems", {"select": "*,movies(app_id,title,details)", "order": "eligibility.desc"})

    def gem_update(self, user_id, movie_id, **fields):
        self._admin(user_id)
        allowed = {k: v for k, v in fields.items() if k in ("status", "is_published", "description")}
        if allowed.get("status", "auto") not in ("auto", "featured", "excluded"):
            raise ValueError("Unknown status.")
        if allowed:
            self._call("PATCH", "hidden_gems", {"movie_id": f"eq.{movie_id}"},
                       {**allowed, "updated_at": datetime.now(timezone.utc).isoformat()})

    # ---- World Cinema / Indian Cinema collections: films the admin added or hid ----
    def collection_list(self, user_id, name):
        self._admin(user_id)
        return self._call("GET", "collection_items", {"collection": f"eq.{name}", "select": "*,movies(app_id,title,details)",
                                                      "order": "position.asc,id.asc"})

    def collection_set(self, user_id, name, movie, action, position=0):
        """Add a film to a collection, or hide one from its automatic list. Setting it again changes the action."""
        self._admin(user_id)
        if name not in ("World Cinema", "Indian Cinema") or action not in ("add", "hide"):
            raise ValueError("Unknown collection or action.")
        movie_id = self.ensure_movie(movie)
        self._call("POST", "collection_items", {"on_conflict": "collection,movie_id"},
                   {"collection": name, "movie_id": movie_id, "action": action, "position": int(position)},
                   "resolution=merge-duplicates,return=minimal")

    def collection_move(self, user_id, item_id, position):
        self._admin(user_id)
        self._call("PATCH", "collection_items", {"id": f"eq.{item_id}"}, {"position": int(position)})

    def collection_remove(self, user_id, item_id):
        """Remove an admin change (an added film leaves, a hidden film comes back). The movie itself is kept."""
        self._admin(user_id)
        self._call("DELETE", "collection_items", {"id": f"eq.{item_id}"})

    # ---- admin statistics and the stored movie list ----
    def stats(self, user_id):
        self._admin(user_id)
        users = self._call("GET", "users", {"select": "id,role"})
        liked = self._call("GET", "user_favourites", {"select": "movies(title)"})
        lists = self._call("GET", "user_watchlists", {"select": "watched,reminder"})
        top = {}
        for row in liked:
            title = (row.get("movies") or {}).get("title")
            if title:
                top[title] = top.get(title, 0) + 1
        gems = self._call("GET", "hidden_gems", {"select": "status"})
        return {"users": len(users), "admins": sum(1 for u in users if u["role"] == "admin"), "likes": len(liked),
                "watched": sum(1 for r in lists if r["watched"]), "reminders": sum(1 for r in lists if r["reminder"]),
                "gems": {s: sum(1 for g in gems if g["status"] == s) for s in ("auto", "featured", "excluded")},
                "picks": len(self._call("GET", "editors_choice", {"select": "id"})),
                "top_liked": sorted(top.items(), key=lambda kv: -kv[1])[:10]}

    def movies_list(self, user_id, query=""):
        self._admin(user_id)
        params = {"select": "id,app_id,title,release_year,is_published", "order": "id.desc", "limit": "100"}
        if query.strip():
            params["title"] = "ilike.*" + "".join(ch for ch in query.strip() if ch.isalnum() or ch == " ") + "*"
        return self._call("GET", "movies", params)

    def movie_publish(self, user_id, movie_id, published):
        self._admin(user_id)
        self._call("PATCH", "movies", {"id": f"eq.{movie_id}"}, {"is_published": bool(published)})


def _in(values):
    return "in.(" + ",".join(str(v) for v in values) + ")"