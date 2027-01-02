"""Personal Leep Wrapped statistics built strictly from the signed-in user's saved library."""
from __future__ import annotations

import os
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import requests

from catalog import INDUSTRIES
from series import compute_series_watch_time_minutes

TMDB_BASE = "https://api.themoviedb.org/3"
TMDB_PROFILE_IMG = "https://image.tmdb.org/t/p/w185"
CREDITS_CACHE_TTL = 24 * 3600  # 24 hours
WRAPPED_MIN_MOVIES = 3
MAX_WRAPPED_MOVIES = 50
ACTOR_SPOTLIGHT_THRESHOLD = 4
MAX_ACTOR_SPOTLIGHTS = 2
SPOTLIGHT_CACHE_TTL = 1800

_CREDITS_LOCK = threading.Lock()
_CREDITS_CACHE: dict[int, tuple[float, dict[str, Any]]] = {}
_SPOTLIGHT_LOCK = threading.Lock()
_SPOTLIGHT_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_WRAPPED_USER_LOCK = threading.Lock()
_WRAPPED_USER_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}

LANG_TO_INDUSTRY: dict[str, str] = {}
for _ind_name, _langs in INDUSTRIES.items():
    for _code in _langs:
        LANG_TO_INDUSTRY.setdefault(_code, _ind_name)

EXTRA_LANGUAGE_NAMES = {
    "fr": "French",
    "es": "Spanish",
    "it": "Italian",
    "de": "German",
    "zh": "Chinese",
    "fa": "Persian",
    "sv": "Swedish",
    "pt": "Portuguese",
    "tr": "Turkish",
    "pl": "Polish",
    "da": "Danish",
}

PERSONALITY_BY_GENRE: dict[str, str] = {
    "Thriller": "The Edge-of-Seat Watcher",
    "Drama": "The Soulful Storyteller",
    "Action": "The Adrenaline Seeker",
    "Comedy": "The Joy Chaser",
    "Sci-Fi": "The Future Dreamer",
    "Science Fiction": "The Future Dreamer",
    "Romance": "The Hopeless Romantic",
    "Horror": "The Midnight Daredevil",
    "Mystery": "The Clue Hunter",
    "Animation": "The Wonder Seeker",
    "Crime": "The Noir Detective",
    "Adventure": "The Horizon Explorer",
    "Fantasy": "The Realm Wanderer",
    "Documentary": "The Truth Seeker",
    "History": "The Time Traveler",
    "Biography": "The Life Chronicler",
    "War": "The Epic Strategist",
    "Family": "The Warm-Hearted Viewer",
}


def _is_ignored_cast_entry(character: str | None) -> bool:
    char_lower = str(character or "").strip().lower()
    if not char_lower:
        return False
    if char_lower in ("self", "himself", "herself"):
        return True
    if "uncredited" in char_lower or "archive footage" in char_lower:
        return True
    return False


def _tmdb_id_from_movie(movie: dict[str, Any]) -> int | None:
    raw = str(movie.get("id") or "")
    if raw.startswith("t") and raw[1:].isdigit():
        return int(raw[1:])
    if isinstance(movie.get("tmdb_id"), int):
        return movie["tmdb_id"]
    return None


def _fetch_tmdb_movie_credits(tmdb_id: int, tmdb_key: str) -> dict[str, Any] | None:
    now = time.time()
    with _CREDITS_LOCK:
        cached = _CREDITS_CACHE.get(tmdb_id)
        if cached and cached[0] > now:
            return cached[1]

    if not tmdb_key:
        return None

    try:
        resp = requests.get(
            f"{TMDB_BASE}/movie/{tmdb_id}",
            params={"api_key": tmdb_key, "append_to_response": "credits"},
            timeout=(3, 7),
        )
        if not resp.ok:
            return None
        data = resp.json()
    except (requests.RequestException, ValueError):
        return None

    credits_data = data.get("credits") or {}
    cast_raw = credits_data.get("cast") or []
    crew_raw = credits_data.get("crew") or []

    full_cast = []
    for idx, person in enumerate(cast_raw):
        if _is_ignored_cast_entry(person.get("character")):
            continue
        pid = person.get("id")
        name = str(person.get("name") or "").strip()
        if not pid or not name:
            continue
        profile_path = person.get("profile_path")
        full_cast.append({
            "id": int(pid),
            "name": name,
            "order": int(person.get("order") if isinstance(person.get("order"), int) else idx),
            "photo": f"{TMDB_PROFILE_IMG}{profile_path}" if profile_path else None,
        })

    directors = []
    for person in crew_raw:
        if person.get("job") == "Director":
            pid = person.get("id")
            name = str(person.get("name") or "").strip()
            if pid and name:
                profile_path = person.get("profile_path")
                directors.append({
                    "id": int(pid),
                    "name": name,
                    "photo": f"{TMDB_PROFILE_IMG}{profile_path}" if profile_path else None,
                })

    genres = [str(g.get("name") or "").strip() for g in (data.get("genres") or []) if g.get("name")]
    runtime = data.get("runtime")
    parsed_runtime = int(runtime) if isinstance(runtime, (int, float)) and runtime > 0 else None

    result = {
        "runtime": parsed_runtime,
        "genres": genres,
        "lang": str(data.get("original_language") or "").strip().lower() or None,
        "cast": full_cast,
        "directors": directors,
    }
    with _CREDITS_LOCK:
        _CREDITS_CACHE[tmdb_id] = (now + CREDITS_CACHE_TTL, result)
    return result


def _movie_rating(movie: dict[str, Any]) -> float:
    for key in ("rating", "imdb_rating", "vote_average"):
        val = movie.get(key)
        if isinstance(val, (int, float)) and val > 0:
            return float(val)
    return 0.0


def _pick_top_person(
    stats_map: dict[int, dict[str, Any]],
    *,
    is_actor: bool,
) -> dict[str, Any] | None:
    if not stats_map:
        return None
    max_count = max(item["count"] for item in stats_map.values())
    best = max(
        stats_map.values(),
        key=lambda item: (
            item["count"],
            (sum(item["ratings"]) / len(item["ratings"])) if item["ratings"] else 0.0,
            item.get("appearances", item["count"]),
            -(sum(item["orders"]) / len(item["orders"])) if item["orders"] else 0.0,
        ),
    )
    if max_count > 1:
        subtitle = (
            f"in {best['count']} of your movies"
            if is_actor
            else f"{best['count']} of your movies"
        )
    else:
        subtitle = "No repeat favourite yet"
    return {
        "id": best["id"],
        "name": best["name"],
        "photo": best["photo"],
        "count": best["count"],
        "subtitle": subtitle,
    }


def compute_genre_breakdown(genre_counts: Counter[str]) -> list[dict[str, Any]]:
    """Return top 4 genres + Other with integer percentages guaranteed to sum to 100."""
    total = sum(genre_counts.values())
    if total <= 0:
        return []
    ordered = sorted(genre_counts.items(), key=lambda item: (-item[1], item[0]))
    top_four = ordered[:4]
    other_count = sum(count for _, count in ordered[4:])
    buckets = list(top_four)
    if other_count > 0:
        buckets.append(("Other", other_count))

    rows: list[dict[str, Any]] = []
    for idx, (name, count) in enumerate(buckets):
        pct = int(round((count / total) * 100))
        rows.append({"name": name, "pct": pct, "is_top": idx == 0})

    diff = 100 - sum(r["pct"] for r in rows)
    if rows and diff != 0:
        # Give rounding remainder to the largest genre (index 0).
        rows[0]["pct"] += diff
    return rows


def build_wrapped(
    library: dict[str, dict[str, dict[str, Any]]],
    preferred_industries: list[str] | None = None,
    tmdb_key: str | None = None,
) -> dict[str, Any]:
    liked_map = library.get("liked") or {}
    watched_map = library.get("watched") or {}
    wishlist_map = library.get("reminders") or {}

    totals = {
        "liked": len(liked_map),
        "watched": len(watched_map),
        "wishlist": len(wishlist_map),
    }

    unique_movies: dict[str, dict[str, Any]] = {}
    for source in (wishlist_map, liked_map, watched_map):
        for movie_id, movie in source.items():
            if isinstance(movie, dict) and movie.get("title"):
                unique_movies[movie_id] = movie

    watched_or_liked_ids = set(liked_map.keys()) | set(watched_map.keys())
    unique_count = len(unique_movies)
    if unique_count < WRAPPED_MIN_MOVIES:
        return {
            "unlocked": False,
            "unique_count": unique_count,
            "totals": totals,
            "message": "Like or watch a few movies to unlock your Wrapped.",
        }

    key = (tmdb_key if tmdb_key is not None else os.environ.get("TMDB_KEY", "")).strip()
    tmdb_ids = [(mid, m, _tmdb_id_from_movie(m)) for mid, m in list(unique_movies.items())[:MAX_WRAPPED_MOVIES]]
    to_fetch = [tid for _, _, tid in tmdb_ids if tid is not None]
    credits_by_id: dict[int, dict[str, Any]] = {}
    if to_fetch and key:
        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = {tid: pool.submit(_fetch_tmdb_movie_credits, tid, key) for tid in set(to_fetch)}
            for tid, fut in futures.items():
                res = fut.result()
                if res:
                    credits_by_id[tid] = res

    genre_counts: Counter[str] = Counter()
    industry_counts: Counter[str] = Counter()
    actor_stats: dict[int, dict[str, Any]] = {}
    director_stats: dict[int, dict[str, Any]] = {}
    total_runtime_minutes = 0
    runtime_movie_count = 0

    for mid, movie, tid in tmdb_ids:
        extra = credits_by_id.get(tid) if tid is not None else None
        rating = _movie_rating(movie)

        genres = movie.get("genres") or (extra or {}).get("genres") or []
        seen_genres_in_movie: set[str] = set()
        for g in genres:
            cleaned_g = str(g or "").strip()
            if cleaned_g and cleaned_g not in seen_genres_in_movie:
                seen_genres_in_movie.add(cleaned_g)
                genre_counts[cleaned_g] += 1

        lang = (str(movie.get("lang") or (extra or {}).get("lang") or "").strip().lower()) or None
        if lang:
            ind_label = LANG_TO_INDUSTRY.get(lang) or EXTRA_LANGUAGE_NAMES.get(lang) or lang.upper()
            industry_counts[ind_label] += 1

        if str(movie.get("media_type") or "").lower() == "tv":
            series_minutes = compute_series_watch_time_minutes(movie) if mid in watched_or_liked_ids else None
            if series_minutes is not None:
                total_runtime_minutes += series_minutes
                runtime_movie_count += 1
        else:
            runtime = movie.get("runtime") or (extra or {}).get("runtime")
            if mid in watched_or_liked_ids and isinstance(runtime, (int, float)) and runtime > 0:
                total_runtime_minutes += int(runtime)
                runtime_movie_count += 1

        if extra:
            seen_actors_in_movie: set[int] = set()
            for person in extra.get("cast", []):
                pid = person["id"]
                entry = actor_stats.setdefault(pid, {
                    "id": pid,
                    "name": person["name"],
                    "photo": person.get("photo"),
                    "count": 0,
                    "appearances": 0,
                    "ratings": [],
                    "orders": [],
                })
                entry["appearances"] += 1
                entry["orders"].append(person.get("order", 0))
                if not entry["photo"] and person.get("photo"):
                    entry["photo"] = person["photo"]
                if pid not in seen_actors_in_movie:
                    seen_actors_in_movie.add(pid)
                    entry["count"] += 1
                    if rating > 0:
                        entry["ratings"].append(rating)

            seen_directors_in_movie: set[int] = set()
            for person in extra.get("directors", []):
                pid = person["id"]
                entry = director_stats.setdefault(pid, {
                    "id": pid,
                    "name": person["name"],
                    "photo": person.get("photo"),
                    "count": 0,
                    "appearances": 0,
                    "ratings": [],
                    "orders": [0],
                })
                entry["appearances"] += 1
                if not entry["photo"] and person.get("photo"):
                    entry["photo"] = person["photo"]
                if pid not in seen_directors_in_movie:
                    seen_directors_in_movie.add(pid)
                    entry["count"] += 1
                    if rating > 0:
                        entry["ratings"].append(rating)
        else:
            seen_names: set[str] = set()
            for idx, actor_name in enumerate(movie.get("cast") or []):
                cleaned = str(actor_name or "").strip()
                if not cleaned or cleaned.lower() in seen_names:
                    continue
                seen_names.add(cleaned.lower())
                pid = abs(hash(cleaned.lower())) % 10_000_000 + 1
                entry = actor_stats.setdefault(pid, {
                    "id": pid,
                    "name": cleaned,
                    "photo": None,
                    "count": 0,
                    "appearances": 0,
                    "ratings": [],
                    "orders": [],
                })
                entry["count"] += 1
                entry["appearances"] += 1
                entry["orders"].append(idx)
                if rating > 0:
                    entry["ratings"].append(rating)
            director_name = str(movie.get("director") or "").strip()
            if director_name:
                pid = abs(hash(director_name.lower())) % 10_000_000 + 1
                entry = director_stats.setdefault(pid, {
                    "id": pid,
                    "name": director_name,
                    "photo": None,
                    "count": 0,
                    "appearances": 0,
                    "ratings": [],
                    "orders": [0],
                })
                entry["count"] += 1
                entry["appearances"] += 1
                if rating > 0:
                    entry["ratings"].append(rating)

    genre_breakdown = compute_genre_breakdown(genre_counts)
    top_genre = (
        {"name": genre_breakdown[0]["name"], "pct": genre_breakdown[0]["pct"]}
        if genre_breakdown
        else None
    )

    if industry_counts:
        ind_name, ind_count = industry_counts.most_common(1)[0]
        top_industry = {"name": ind_name, "count": ind_count}
    elif preferred_industries:
        top_industry = {"name": preferred_industries[0], "count": unique_count}
    else:
        top_industry = None

    favourite_actor = _pick_top_person(actor_stats, is_actor=True)
    favourite_director = _pick_top_person(director_stats, is_actor=False)

    total_watch_time = None
    watched_or_liked_total = len(watched_or_liked_ids)
    if total_runtime_minutes > 0:
        hours, mins = divmod(total_runtime_minutes, 60)
        days = round(total_runtime_minutes / 1440.0, 1)
        based_on_text = (
            f"based on {runtime_movie_count} of {watched_or_liked_total} movies"
            if runtime_movie_count < watched_or_liked_total
            else f"based on {runtime_movie_count} movie{'s' if runtime_movie_count != 1 else ''}"
        )
        total_watch_time = {
            "minutes": total_runtime_minutes,
            "hours": hours,
            "remaining_minutes": mins,
            "days": days,
            "movies_with_runtime": runtime_movie_count,
            "total_watched_liked": watched_or_liked_total,
            "formatted": f"{hours} h {mins} min" if hours > 0 else f"{mins} min",
            "days_text": f"that is {days} days of cinema",
            "based_on_text": based_on_text,
        }

    top_genre_name = top_genre["name"] if top_genre else ""
    personality_label = PERSONALITY_BY_GENRE.get(top_genre_name, "The Eclectic Cinephile")

    return {
        "unlocked": True,
        "unique_count": unique_count,
        "totals": totals,
        "top_genre": top_genre,
        "genre_breakdown": genre_breakdown,
        "top_industry": top_industry,
        "favourite_actor": favourite_actor,
        "favourite_director": favourite_director,
        "total_watch_time": total_watch_time,
        "personality": {
            "label": personality_label,
            "based_on": top_genre_name or "Your diverse taste",
        },
    }


def _fetch_person_movies(person_id: int, tmdb_key: str) -> list[dict[str, Any]]:
    if not tmdb_key:
        return []
    try:
        resp = requests.get(
            f"{TMDB_BASE}/person/{person_id}/movie_credits",
            params={"api_key": tmdb_key},
            timeout=(3, 7),
        )
        if not resp.ok:
            return []
        data = resp.json()
        return list(data.get("cast") or [])
    except (requests.RequestException, ValueError):
        return []


def build_actor_spotlights(
    library: dict[str, dict[str, dict[str, Any]]],
    *,
    allowed_languages: set[str] | None = None,
    tmdb_key: str | None = None,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Return up to 2 actor spotlight sections when >= ACTOR_SPOTLIGHT_THRESHOLD saved movies feature an actor (full cast)."""
    unique_movies: dict[str, dict[str, Any]] = {}
    for source in (library.get("reminders") or {}, library.get("liked") or {}, library.get("watched") or {}):
        for movie_id, movie in source.items():
            if isinstance(movie, dict) and movie.get("title"):
                unique_movies[movie_id] = movie

    if len(unique_movies) < ACTOR_SPOTLIGHT_THRESHOLD:
        return []

    key = (tmdb_key if tmdb_key is not None else os.environ.get("TMDB_KEY", "")).strip()
    if not key:
        return []

    saved_ids = set(unique_movies.keys())
    tmdb_pairs = [(m, _tmdb_id_from_movie(m)) for m in list(unique_movies.values())[:MAX_WRAPPED_MOVIES]]
    to_fetch = [tid for _, tid in tmdb_pairs if tid is not None]
    if not to_fetch:
        return []

    credits_by_id: dict[int, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {tid: pool.submit(_fetch_tmdb_movie_credits, tid, key) for tid in set(to_fetch)}
        for tid, fut in futures.items():
            res = fut.result()
            if res:
                credits_by_id[tid] = res

    actor_counts: dict[int, dict[str, Any]] = {}
    for _, tid in tmdb_pairs:
        extra = credits_by_id.get(tid) if tid is not None else None
        if not extra:
            continue
        seen_in_movie: set[int] = set()
        for person in extra.get("cast", []):
            pid = person["id"]
            if pid in seen_in_movie:
                continue
            seen_in_movie.add(pid)
            entry = actor_stats_entry = actor_counts.setdefault(pid, {
                "id": pid,
                "name": person["name"],
                "photo": person.get("photo"),
                "count": 0,
            })
            entry["count"] += 1
            if not entry["photo"] and person.get("photo"):
                entry["photo"] = person.get("photo")

    qualifying = [
        item for item in actor_counts.values()
        if item["count"] >= ACTOR_SPOTLIGHT_THRESHOLD
    ]
    if not qualifying:
        return []

    qualifying.sort(key=lambda item: item["count"], reverse=True)
    top_actors = qualifying[:MAX_ACTOR_SPOTLIGHTS]

    spotlights: list[dict[str, Any]] = []
    for actor in top_actors:
        raw_cast_movies = _fetch_person_movies(actor["id"], key)
        seen_movie_ids: set[str] = set()
        candidates: list[dict[str, Any]] = []
        for m in raw_cast_movies:
            tid = m.get("id")
            if not tid:
                continue
            app_id = f"t{tid}"
            if app_id in saved_ids or app_id in seen_movie_ids:
                continue
            lang = str(m.get("original_language") or "").strip().lower()
            if allowed_languages and lang not in allowed_languages:
                continue
            if 99 in (m.get("genre_ids") or []):
                continue
            seen_movie_ids.add(app_id)
            poster_path = m.get("poster_path")
            release_date = str(m.get("release_date") or "")
            candidates.append({
                "id": app_id,
                "title": m.get("title") or m.get("original_title") or "",
                "year": int(release_date[:4]) if len(release_date) >= 4 and release_date[:4].isdigit() else None,
                "rating": round(float(m.get("vote_average") or 0), 1) or None,
                "lang": lang or None,
                "story": m.get("overview") or "",
                "poster": f"https://image.tmdb.org/t/p/w342{poster_path}" if poster_path else None,
                "popularity": float(m.get("popularity") or 0),
            })
        candidates.sort(key=lambda m: m.get("popularity", 0), reverse=True)
        if candidates:
            spotlights.append({
                "actor": {
                    "id": str(actor["id"]),
                    "name": actor["name"],
                    "photo": actor.get("photo"),
                    "count": actor["count"],
                },
                "items": [{"movie": m, "reason": ""} for m in candidates[:limit]],
            })
    return spotlights
