"""Saves users, their likes, watched movies and reminders in Supabase (tables are in schema.sql)."""
import time
from datetime import datetime, timedelta, timezone

import requests

from http_client import DEFAULT_TIMEOUT, request_with_retry

NAMES = ("liked", "watched", "reminders")
FLAGS = {"watched": "watched", "reminders": "reminder"}  # list name -> column in user_watchlists


class DatabaseError(RuntimeError):
    """Supabase/PostgREST error with safe diagnostic metadata (no credentials)."""

    def __init__(self, message="database unavailable", *, status_code=None, code=None, details=None, hint=None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.details = details
        self.hint = hint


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
        retries = 2 if method.upper() == "GET" else 1
        try:
            reply = request_with_retry(
                "Supabase",
                method,
                self.url + table,
                endpoint=f"{method.upper()} {table}",
                headers=headers,
                params=params,
                json=rows,
                timeout=DEFAULT_TIMEOUT,
                retries=retries,
            )
            reply.raise_for_status()
            return reply.json() if reply.content else []
        except (requests.Timeout, requests.ConnectionError) as error:
            Database._down_until = time.time() + 15
            print(f"Database {method} {table} failed: {type(error).__name__} (pausing database calls for 15 seconds)")
            raise RuntimeError("database unavailable") from None
        except (requests.RequestException, ValueError) as error:
            resp = getattr(error, "response", None)
            status = getattr(resp, "status_code", type(error).__name__)
            pg_code = None
            pg_msg = None
            pg_details = None
            pg_hint = None
            if resp is not None:
                try:
                    payload = resp.json()
                    if isinstance(payload, dict):
                        pg_code = payload.get("code")
                        pg_msg = payload.get("message")
                        pg_details = payload.get("details")
                        pg_hint = payload.get("hint")
                except ValueError:
                    pass
            # Only table, status, and PostgREST error fields are logged; never URLs, keys, or tokens.
            print(
                f"Database {method} {table} failed ({status}): "
                f"code={pg_code} message={pg_msg} details={pg_details} hint={pg_hint}"
            )
            raise DatabaseError(
                pg_msg or f"database error ({status})",
                status_code=status if isinstance(status, int) else None,
                code=pg_code,
                details=pg_details,
                hint=pg_hint,
            ) from None

    def select(self, table, params):
        """Read rows from any table (used for the editorial content)."""
        return self._call("GET", table, {("or" if k == "or_" else k): v for k, v in params.items()})

    def sign_in(self, user_id, email, name):
        """Record the user and return their role. The role is never sent, so it cannot be changed from here."""
        user = {"id": user_id}
        if email:
            user["email"] = email
        if name:
            user["name"] = name
        rows = self._call("POST", "users", params={"on_conflict": "id"},
                          rows=user,
                          prefer="resolution=merge-duplicates,return=representation")
        return rows[0]["role"] if rows else "user"

    def get_profile(self, user_id):
        """Return the user's profile fields and industry preferences, or None if onboarding is incomplete."""
        prof_row = None
        user_row = None
        try:
            rows = self._call("GET", "profiles", {
                "id": f"eq.{user_id}",
                "select": "id,full_name,username,avatar_url,preferred_industries,default_industry",
            })
            if rows:
                prof_row = rows[0]
        except RuntimeError:
            prof_row = None
        try:
            rows = self._call("GET", "users", {
                "id": f"eq.{user_id}",
                "select": "id,full_name,username,preferred_industries,default_industry",
            })
            if rows:
                user_row = rows[0]
        except RuntimeError:
            user_row = None
        row = prof_row or user_row
        if not row or not row.get("full_name") or not row.get("username"):
            if user_row and user_row.get("full_name") and user_row.get("username"):
                row = user_row
            else:
                return None
        preferred = list(row.get("preferred_industries") or [])
        default_ind = row.get("default_industry") or "All"
        if not preferred and user_row and user_row.get("preferred_industries"):
            preferred = list(user_row.get("preferred_industries") or [])
            default_ind = user_row.get("default_industry") or default_ind
        return {
            "full_name": row["full_name"],
            "username": row["username"],
            "avatar_url": (prof_row or {}).get("avatar_url"),
            "preferred_industries": preferred,
            "default_industry": default_ind,
        }

    def username_available(self, username, exclude_user_id=None):
        """Check case-insensitive username availability."""
        escaped = username.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        target = username.lower()
        for table in ("profiles", "users"):
            try:
                rows = self._call("GET", table, {
                    "username": f"ilike.{escaped}",
                    "select": "id,username",
                    "limit": "10",
                })
                for row in rows:
                    if (row.get("username") or "").lower() == target and row.get("id") != exclude_user_id:
                        return False
            except RuntimeError:
                continue
        return True

    def save_profile(self, user_id, email, full_name, username, date_of_birth,
                     preferred_industries=None, default_industry=None, avatar_url=None):
        """Create or update the caller's profile; never accepts role or another user's ID."""
        if not self.username_available(username, exclude_user_id=user_id):
            raise ValueError("That username is already taken.")
        now_iso = datetime.now(timezone.utc).isoformat()
        row = {
            "id": user_id,
            "name": full_name,
            "full_name": full_name,
            "username": username,
            "date_of_birth": date_of_birth,
            "updated_at": now_iso,
        }
        if email:
            row["email"] = email
        if preferred_industries is not None:
            row["preferred_industries"] = list(preferred_industries)
        if default_industry is not None:
            row["default_industry"] = default_industry
        users_error = None
        try:
            self._call("POST", "users", params={"on_conflict": "id"},
                       rows=row,
                       prefer="resolution=merge-duplicates,return=minimal")
        except DatabaseError as err:
            if err.code == "23505" or not self.username_available(username, exclude_user_id=user_id):
                raise ValueError("That username is already taken.") from None
            users_error = err

        profile_row = {
            "id": user_id,
            "full_name": full_name,
            "username": username,
            "date_of_birth": date_of_birth,
            "updated_at": now_iso,
        }
        if avatar_url:
            profile_row["avatar_url"] = avatar_url
        if preferred_industries is not None:
            profile_row["preferred_industries"] = list(preferred_industries)
        if default_industry is not None:
            profile_row["default_industry"] = default_industry
        profiles_error = None
        try:
            self._call("POST", "profiles", params={"on_conflict": "id"},
                       rows=profile_row,
                       prefer="resolution=merge-duplicates,return=minimal")
        except DatabaseError as err:
            if err.code == "23505" or not self.username_available(username, exclude_user_id=user_id):
                raise ValueError("That username is already taken.") from None
            profiles_error = err

        if users_error is not None and profiles_error is not None:
            raise profiles_error
        return self.get_profile(user_id)

    def save_preferences(self, user_id, preferred_industries=None, default_industry=None, avatar_url=None):
        """Update the caller's preferred industries, default industry, and/or avatar."""
        now_iso = datetime.now(timezone.utc).isoformat()
        update = {"updated_at": now_iso}
        if preferred_industries is not None:
            update["preferred_industries"] = list(preferred_industries)
        if default_industry is not None:
            update["default_industry"] = default_industry
        self._call("PATCH", "users", {"id": f"eq.{user_id}"}, update, "return=minimal")
        profile_update = {"id": user_id, **update}
        if avatar_url:
            profile_update["avatar_url"] = avatar_url
        try:
            self._call("POST", "profiles", {"on_conflict": "id"}, profile_update, "resolution=merge-duplicates,return=minimal")
        except RuntimeError:
            try:
                self._call("PATCH", "profiles", {"id": f"eq.{user_id}"}, update, "return=minimal")
            except RuntimeError:
                pass
        return self.get_profile(user_id)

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
        now = datetime.now(timezone.utc).isoformat()
        try:
            rows = self._call("GET", "omdb_cache", {
                "imdb_id": f"eq.{imdb_id}",
                "expires_at": f"gte.{now}",
                "select": "*",
            })
        except RuntimeError:
            return None
        return rows[0] if rows else None

    def omdb_put(self, imdb_id, data, status="found", ttl_days=7):
        row = {k: data.get(k) for k in ("imdb_rating", "imdb_votes", "rotten_tomatoes", "metascore", "awards")}
        expires = datetime.now(timezone.utc) + timedelta(days=ttl_days)
        try:
            self._call("POST", "omdb_cache", {"on_conflict": "imdb_id"},
                       {**row, "imdb_id": imdb_id,
                        "lookup_key": f"imdb:{imdb_id}",
                        "rating_available": row.get("imdb_rating") is not None,
                        "response_status": status,
                        "checked_at": datetime.now(timezone.utc).isoformat(),
                        "expires_at": expires.isoformat()},
                       "resolution=merge-duplicates,return=minimal")
        except RuntimeError:
            pass

    # ---------- search cache and semantic search ----------
    def search_cache_get(self, query_hash, industry, mode):
        now = datetime.now(timezone.utc).isoformat()
        try:
            rows = self._call("GET", "search_cache", {
                "query_hash": f"eq.{query_hash}",
                "industry": f"eq.{industry}",
                "search_mode": f"eq.{mode}",
                "expires_at": f"gte.{now}",
                "select": "result_json",
            })
            if rows:
                return rows[0].get("result_json")
        except RuntimeError:
            return None
        return None

    def search_cache_put(self, query_hash, industry, mode, result, ttl_seconds=3600):
        expires = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
        try:
            self._call("POST", "search_cache", {"on_conflict": "query_hash,industry,search_mode"},
                       {"query_hash": query_hash, "industry": industry, "search_mode": mode,
                        "result_json": result, "expires_at": expires.isoformat(),
                        "updated_at": datetime.now(timezone.utc).isoformat()},
                       "resolution=merge-duplicates,return=minimal")
        except RuntimeError:
            pass

    def semantic_matches(self, embedding, limit=20):
        try:
            return self._call("POST", "rpc/match_movie_embeddings",
                              rows={"p_query_embedding": embedding, "p_match_count": int(limit)})
        except RuntimeError:
            return []

    def search_event(self, event):
        try:
            self._call("POST", "search_events", rows={"normalized_query_hash": event.get("query_hash"),
                                                       "industry": event.get("industry"),
                                                       "search_mode": event["mode"],
                                                       "cache_hit": event.get("cache_hit", False),
                                                       "success": event.get("success", True),
                                                       "response_ms": max(0, int(event.get("response_ms", 0))),
                                                       "result_count": max(0, int(event.get("result_count", 0))),
                                                       "gemini_requests": max(0, int(event.get("gemini_requests", 0))),
                                                       "tmdb_requests": max(0, int(event.get("tmdb_requests", 0))),
                                                       "omdb_requests": max(0, int(event.get("omdb_requests", 0))),
                                                       "failed_request_count": max(0, int(event.get("failed_requests", 0))),
                                                       "error_code": event.get("error_code")})
        except RuntimeError:
            pass

    def api_usage_event(self, provider, operation, response_ms, success=True,
                        cache_hit=False, failed_count=0, error_code=None):
        try:
            self._call("POST", "api_usage_events", rows={
                "provider": provider,
                "operation": operation,
                "response_ms": max(0, int(response_ms)),
                "success": success,
                "cache_hit": cache_hit,
                "failed_count": max(0, int(failed_count)),
                "error_code": error_code,
            })
        except RuntimeError:
            pass

    def claim_movie_index_job(self, owner, lease_seconds=300):
        try:
            return self._call("POST", "rpc/claim_movie_index_job",
                              rows={"p_lease_owner": owner,
                                    "p_lease_seconds": int(lease_seconds)})
        except RuntimeError:
            return []

    def enqueue_due_lces_jobs(self, limit=250):
        rows = self._call("POST", "rpc/enqueue_due_lces_jobs",
                          rows={"p_limit": max(1, min(int(limit), 1000))})
        if isinstance(rows, int):
            return rows
        if not rows:
            return 0
        value = rows[0]
        if isinstance(value, dict):
            return int(next(iter(value.values())))
        return int(value)

    def claim_lces_job(self, owner, lease_seconds=7200):
        return self._call("POST", "rpc/claim_lces_job",
                          rows={"p_lease_owner": owner,
                                "p_lease_seconds": int(lease_seconds)})

    def finish_lces_job(self, job_id, owner, error=None):
        self._call("POST", "rpc/finish_lces_job",
                   rows={"p_job_id": int(job_id), "p_lease_owner": owner, "p_error": error})

    def lces_movie(self, movie_id):
        rows = self._call("GET", "cinematic_scores", {
            "movie_id": f"eq.{int(movie_id)}",
            "is_published": "eq.true",
            "select": "movie_id,story,direction,cinematography,acting,originality,audience,impact,updated_at,"
                      "movies(tmdb_id,app_id,title)",
            "limit": "1",
        })
        return rows[0] if rows else None

    def lces_state(self, movie_id):
        rows = self._call("GET", "lces_movie_state", {
            "movie_id": f"eq.{int(movie_id)}",
            "select": "last_rating_refresh_at,last_reviews_refresh_at,last_score_updated_at,review_page_cursor",
            "limit": "1",
        })
        return rows[0] if rows else {}

    def update_lces_state(self, movie_id, **fields):
        allowed = {
            "last_rating_refresh_at",
            "last_reviews_refresh_at",
            "last_score_updated_at",
            "review_page_cursor",
        }
        update = {key: value for key, value in fields.items() if key in allowed}
        if not update:
            return
        update["updated_at"] = datetime.now(timezone.utc).isoformat()
        self._call("POST", "lces_movie_state", {"on_conflict": "movie_id"},
                   {"movie_id": int(movie_id), **update},
                   "resolution=merge-duplicates,return=minimal")

    def save_lces_rating_snapshot(self, movie_id, captured_on, rating, vote_count):
        self._call("POST", "movie_rating_snapshots", {"on_conflict": "movie_id,captured_on"},
                   {"movie_id": int(movie_id), "captured_on": captured_on,
                    "vote_average": rating, "vote_count": int(vote_count)},
                   "resolution=merge-duplicates,return=minimal")

    def save_lces_reviews(self, movie_id, reviews):
        if not reviews:
            return
        rows = [{
            "movie_id": int(movie_id),
            "tmdb_review_id": review["id"],
            "author_name": review.get("author"),
            "review_url": review.get("url"),
            "review_text": review["content"],
            "author_rating": review.get("rating"),
            "review_created_at": review.get("created_at"),
        } for review in reviews]
        self._call("POST", "movie_audience_reviews", {"on_conflict": "movie_id,tmdb_review_id"},
                   rows, "resolution=ignore-duplicates,return=minimal")

    def lces_unanalyzed_reviews(self, movie_id, limit=100):
        return self._call("GET", "movie_audience_reviews", {
            "movie_id": f"eq.{int(movie_id)}",
            "sentiment": "is.null",
            "select": "tmdb_review_id,review_text,author_rating",
            "order": "collected_at.asc",
            "limit": str(max(1, min(int(limit), 500))),
        })

    def save_lces_sentiments(self, movie_id, rows):
        if not rows:
            return
        updates = [{
            "tmdb_review_id": row["tmdb_review_id"],
            "sentiment": row["sentiment"],
        } for row in rows]
        result = self._call("POST", "rpc/set_lces_review_sentiments", rows={
            "p_movie_id": int(movie_id),
            "p_review_rows": updates,
            "p_model": rows[0]["model"],
            "p_prompt_version": rows[0]["prompt_version"],
        })
        if isinstance(result, int):
            updated_count = result
        elif isinstance(result, list) and result:
            value = result[0]
            updated_count = int(next(iter(value.values()))) if isinstance(value, dict) else int(value)
        else:
            updated_count = 0
        if updated_count != len(rows):
            raise RuntimeError("Not every pending review received a sentiment classification.")

    def lces_reviews(self, movie_id, offset=0, limit=1000):
        return self._call("GET", "movie_audience_reviews", {
            "movie_id": f"eq.{int(movie_id)}",
            "sentiment": "not.is.null",
            "select": "sentiment,author_rating",
            "order": "collected_at.asc",
            "offset": str(max(0, int(offset))),
            "limit": str(max(1, min(int(limit), 1000))),
        })

    def lces_rating_snapshots(self, movie_id, since):
        return self._call("GET", "movie_rating_snapshots", {
            "movie_id": f"eq.{int(movie_id)}",
            "captured_on": f"gte.{since}",
            "select": "captured_on,vote_average,vote_count",
            "order": "captured_on.asc",
            "limit": "1000",
        })

    def save_lces_audience_score(self, movie_id, audience, result):
        confidence = result["confidence"]
        self._call("PATCH", "cinematic_scores", {
            "movie_id": f"eq.{int(movie_id)}",
            "is_published": "eq.true",
        }, {
            "audience": round(float(audience), 1),
            "audience_provisional": confidence["provisional"],
            "audience_confidence_status": confidence["status"],
            "audience_confidence_details": {
                **confidence,
                "components": result["components"],
                "agreement": result["agreement"],
            },
            "audience_updated_at": datetime.now(timezone.utc).isoformat(),
        })

    def mark_lces_audience_provisional(self, movie_id, details):
        self._call("PATCH", "cinematic_scores", {
            "movie_id": f"eq.{int(movie_id)}",
            "is_published": "eq.true",
        }, {
            "audience_provisional": True,
            "audience_confidence_status": "provisional",
            "audience_confidence_details": details,
        })

    def save_provisional_leep(self, movie_id, payload):
        """Persist an automatic Provisional LEEP score without overwriting Verified rows."""
        params = payload.get("parameters") or {}
        now_iso = datetime.now(timezone.utc).isoformat()
        body = {
            "movie_id": int(movie_id),
            "story": params.get("story"),
            "direction": params.get("direction"),
            "cinematography": params.get("cinematography"),
            "acting": params.get("acting"),
            "originality": params.get("originality"),
            "audience": params.get("audience"),
            "impact": params.get("impact"),
            "final_score": payload.get("final_score"),
            "explanation": payload.get("explanation") or "",
            "audience_provisional": True,
            "audience_confidence_status": "provisional",
            "method_version": payload.get("method_version"),
            "score_status": "Provisional",
            "inputs_used": payload.get("inputs_used") or {},
            "critic_estimate": payload.get("critic_estimate"),
            "confidence_label": payload.get("confidence") or "Unavailable",
            "is_published": payload.get("final_score") is not None,
            "updated_at": now_iso,
        }
        existing = self.select("cinematic_scores", {
            "select": "movie_id,score_status",
            "movie_id": f"eq.{int(movie_id)}",
            "limit": "1",
        })
        if existing:
            if existing[0].get("score_status") == "Verified":
                return
            self._call("PATCH", "cinematic_scores", {
                "movie_id": f"eq.{int(movie_id)}",
            }, {k: v for k, v in body.items() if k != "movie_id"})
        else:
            self._call("POST", "cinematic_scores", body=body)

    def finish_movie_index_job(self, movie_id, status, error=None, embedding=None,
                               embedding_model=None, embedding_hash=None):
        if status not in ("indexed", "failed"):
            raise ValueError("Unknown index status")
        fields = {
            "status": status,
            "lease_owner": None,
            "lease_until": None,
            "last_error": error,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        self._call("PATCH", "movie_index_queue",
                   {"movie_id": f"eq.{movie_id}"}, fields)
        if embedding is not None:
            self._call("PATCH", "movies", {"id": f"eq.{movie_id}"}, {
                "embedding": embedding,
                "embedding_model": embedding_model,
                "embedding_dimension": len(embedding),
                "embedding_content_hash": embedding_hash,
                "embedding_updated_at": datetime.now(timezone.utc).isoformat(),
            })

    def enqueue_movies_for_indexing(self, limit=500):
        movies = self._call("GET", "movies", {
            "select": "id,details",
            "is_published": "eq.true",
            "limit": str(limit),
        })
        if not movies:
            return 0
        priority = {row["id"]: (100, "remaining_catalogue") for row in movies}
        popular = sorted(
            movies,
            key=lambda row: (
                ((row.get("details") or {}).get("rating") or 0)
                + ((row.get("details") or {}).get("popularity") or 0) / 100
            ),
            reverse=True,
        )[:50]
        for row in popular:
            priority[row["id"]] = (20, "popular")
        try:
            editors = self._call("GET", "editors_choice", {
                "select": "movie_id",
                "is_published": "eq.true",
            })
            for row in editors:
                priority[row["movie_id"]] = (10, "editors_choice")
            gems = self._call("GET", "hidden_gems", {
                "select": "movie_id",
                "is_published": "eq.true",
                "status": "neq.excluded",
            })
            for row in gems:
                priority[row["movie_id"]] = (30, "hidden_gem")
            collections = self._call("GET", "collection_items", {
                "select": "movie_id",
                "action": "eq.add",
            })
            for row in collections:
                priority[row["movie_id"]] = (40, "cinematic_vault")
        except RuntimeError:
            pass
        rows = [{
            "movie_id": movie_id,
            "source": source,
            "priority": movie_priority,
            "status": "pending",
        } for movie_id, (movie_priority, source) in priority.items()]
        self._call("POST", "movie_index_queue",
                   {"on_conflict": "movie_id"},
                   rows,
                   "resolution=ignore-duplicates,return=minimal")
        return len(rows)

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

    # ---- Central public homepage snapshot ----
    def get_homepage_snapshot(self, snapshot_id="public_home"):
        try:
            rows = self._call(
                "GET",
                "homepage_snapshots",
                {"id": f"eq.{snapshot_id}", "select": "id,version,hero,sections,section_updated_at,generated_at,updated_at"},
            )
            if rows:
                return rows[0]
        except RuntimeError:
            pass
        return self.setting_get(f"homepage_snapshot:{snapshot_id}")

    def save_homepage_snapshot(self, snapshot_id, snapshot):
        row = {
            "id": snapshot_id,
            "version": int(snapshot["version"]),
            "hero": snapshot.get("hero") or {},
            "sections": snapshot.get("sections") or {},
            "section_updated_at": snapshot.get("section_updated_at") or {},
            "generated_at": snapshot.get("generated_at") or datetime.now(timezone.utc).isoformat(),
            "updated_at": snapshot.get("updated_at") or datetime.now(timezone.utc).isoformat(),
        }
        try:
            self._call(
                "POST",
                "homepage_snapshots",
                {"on_conflict": "id"},
                row,
                "resolution=merge-duplicates,return=minimal",
            )
            return
        except RuntimeError:
            pass
        self.setting_put(f"homepage_snapshot:{snapshot_id}", row)

    def get_homepage_cache(self, cache_key):
        try:
            rows = self._call(
                "GET",
                "homepage_cache",
                {"cache_key": f"eq.{cache_key}", "select": "cache_key,payload,updated_at"},
            )
            if rows:
                return rows[0]
        except RuntimeError:
            pass
        val = self.setting_get(f"homepage_cache:{cache_key}")
        if isinstance(val, dict):
            return val
        return None

    def save_homepage_cache(self, cache_key, payload):
        now_iso = datetime.now(timezone.utc).isoformat()
        row = {
            "cache_key": cache_key,
            "payload": payload,
            "updated_at": now_iso,
        }
        try:
            self._call(
                "POST",
                "homepage_cache",
                {"on_conflict": "cache_key"},
                row,
                "resolution=merge-duplicates,return=minimal",
            )
            return
        except RuntimeError:
            pass
        self.setting_put(f"homepage_cache:{cache_key}", {"cache_key": cache_key, "payload": payload, "updated_at": now_iso})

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
        movies = self._call("GET", "movies", {
            "select": "id,embedding_model",
            "limit": "10000",
        })
        search_events = self._call("GET", "search_events", {
            "select": "response_ms,cache_hit,success,failed_request_count,gemini_requests,tmdb_requests,omdb_requests",
            "order": "created_at.desc",
            "limit": "1000",
        })
        api_events = self._call("GET", "api_usage_events", {
            "select": "provider,success,cache_hit,failed_count",
            "order": "created_at.desc",
            "limit": "1000",
        })
        jobs = self._call("GET", "background_jobs", {"select": "status"})
        index_queue = self._call("GET", "movie_index_queue", {"select": "status"})
        cache_hits = sum(1 for event in search_events if event.get("cache_hit"))
        search_count = len(search_events)
        response_times = sorted(event["response_ms"] for event in search_events if event.get("response_ms") is not None)
        median_ms = response_times[len(response_times) // 2] if response_times else 0
        average_ms = round(sum(response_times) / len(response_times), 1) if response_times else 0
        api_usage = {}
        for provider in ("gemini", "tmdb", "omdb", "supabase"):
            rows = [event for event in api_events if event.get("provider") == provider]
            api_usage[provider] = {
                "requests": len(rows),
                "failed": sum(int(event.get("failed_count") or 0) for event in rows),
                "cache_hits": sum(1 for event in rows if event.get("cache_hit")),
            }
        return {"users": len(users), "admins": sum(1 for u in users if u["role"] == "admin"), "likes": len(liked),
                "watched": sum(1 for r in lists if r["watched"]), "reminders": sum(1 for r in lists if r["reminder"]),
                "gems": {s: sum(1 for g in gems if g["status"] == s) for s in ("auto", "featured", "excluded")},
                "picks": len(self._call("GET", "editors_choice", {"select": "id"})),
                "indexed_movies": sum(1 for movie in movies if movie.get("embedding_model") == "gemini-embedding-001"),
                "pending_jobs": sum(1 for job in jobs if job["status"] in ("queued", "running")),
                "failed_jobs": sum(1 for job in jobs if job["status"] == "failed"),
                "index_pending": sum(1 for row in index_queue if row["status"] in ("pending", "running")),
                "index_failed": sum(1 for row in index_queue if row["status"] == "failed"),
                "search_count": search_count,
                "search_average_ms": average_ms,
                "search_median_ms": median_ms,
                "search_cache_hit_rate": round(cache_hits * 100 / search_count, 1) if search_count else 0,
                "search_failed_requests": sum(int(event.get("failed_request_count") or 0) for event in search_events),
                "api_usage": api_usage,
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

    def save_bug_report(self, report):
        rows = self._call("POST", "bug_reports", rows=report, prefer="return=representation")
        return rows[0] if rows else report

    def list_bug_reports(self, user_id):
        self._admin(user_id)
        try:
            return self._call("GET", "bug_reports", {
                "select": "id,user_id,title,description,category,page_url,screen_size,status,created_at",
                "order": "created_at.desc",
                "limit": "100",
            })
        except RuntimeError:
            return []

    def update_bug_report_status(self, user_id, report_id, status):
        self._admin(user_id)
        if status not in ("new", "seen", "fixed"):
            raise ValueError("Invalid bug report status.")
        self._call("PATCH", "bug_reports", {"id": f"eq.{int(report_id)}"}, {"status": status})


def _in(values):
    return "in.(" + ",".join(str(v) for v in values) + ")"