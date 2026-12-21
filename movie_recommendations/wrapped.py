"""Personal Leep Wrapped statistics built strictly from the signed-in user's saved library."""
from __future__ import annotations

import os
import threading
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import requests

from catalog import INDUSTRIES

TMDB_BASE = "https://api.themoviedb.org/3"
TMDB_PROFILE_IMG = "https://image.tmdb.org/t/p/w185"
CREDITS_CACHE_TTL = 24 * 3600  # 24 hours
WRAPPED_MIN_MOVIES = 3
MAX_WRAPPED_MOVIES = 50

_CREDITS_LOCK = threading.Lock()
_CREDITS_CACHE: dict[int, tuple[float, dict[str, Any]]] = {}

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

    top_cast = []
    for idx, person in enumerate(cast_raw[:5]):
        pid = person.get("id")
        name = str(person.get("name") or "").strip()
        if not pid or not name:
            continue
        profile_path = person.get("profile_path")
        top_cast.append({
            "id": int(pid),
            "name": name,
            "order": idx,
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
        "cast": top_cast,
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
    if max_count > 1:
        best = max(
            stats_map.values(),
            key=lambda item: (
                item["count"],
                (sum(item["ratings"]) / len(item["ratings"])) if item["ratings"] else 0.0,
                -min(item["orders"]) if item["orders"] else 0,
            ),
        )
        subtitle = (
            f"appears in {best['count']} of your movies"
            if is_actor
            else f"{best['count']} of your movies"
        )
    else:
        best = max(
            stats_map.values(),
            key=lambda item: (
                -(sum(item["orders"]) / len(item["orders"])) if item["orders"] else -99,
                (sum(item["ratings"]) / len(item["ratings"])) if item["ratings"] else 0.0,
            ),
        )
        subtitle = "Your most-watched face" if is_actor else "1 of your movies"
    return {
        "id": best["id"],
        "name": best["name"],
        "photo": best["photo"],
        "count": best["count"],
        "subtitle": subtitle,
    }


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

    unique_count = len(unique_movies)
    if unique_count < WRAPPED_MIN_MOVIES:
        return {
            "unlocked": False,
            "unique_count": unique_count,
            "totals": totals,
            "message": "Like or watch a few movies to unlock your Wrapped.",
        }

    key = (tmdb_key if tmdb_key is not None else os.environ.get("TMDB_KEY", "")).strip()
    movies_slice = list(unique_movies.values())[:MAX_WRAPPED_MOVIES]

    tmdb_ids = [(m, _tmdb_id_from_movie(m)) for m in movies_slice]
    to_fetch = [tid for _, tid in tmdb_ids if tid is not None]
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

    for movie, tid in tmdb_ids:
        extra = credits_by_id.get(tid) if tid is not None else None
        rating = _movie_rating(movie)

        genres = movie.get("genres") or (extra or {}).get("genres") or []
        for g in genres:
            if isinstance(g, str) and g.strip():
                genre_counts[g.strip()] += 1

        lang = (str(movie.get("lang") or (extra or {}).get("lang") or "").strip().lower()) or None
        if lang:
            ind_label = LANG_TO_INDUSTRY.get(lang) or EXTRA_LANGUAGE_NAMES.get(lang) or lang.upper()
            industry_counts[ind_label] += 1

        runtime = movie.get("runtime") or (extra or {}).get("runtime")
        if isinstance(runtime, (int, float)) and runtime > 0:
            total_runtime_minutes += int(runtime)
            runtime_movie_count += 1

        if extra:
            for person in extra.get("cast", [])[:5]:
                pid = person["id"]
                entry = actor_stats.setdefault(pid, {
                    "id": pid,
                    "name": person["name"],
                    "photo": person.get("photo"),
                    "count": 0,
                    "ratings": [],
                    "orders": [],
                })
                entry["count"] += 1
                entry["orders"].append(person.get("order", 0))
                if rating > 0:
                    entry["ratings"].append(rating)
                if not entry["photo"] and person.get("photo"):
                    entry["photo"] = person["photo"]

            for person in extra.get("directors", []):
                pid = person["id"]
                entry = director_stats.setdefault(pid, {
                    "id": pid,
                    "name": person["name"],
                    "photo": person.get("photo"),
                    "count": 0,
                    "ratings": [],
                    "orders": [0],
                })
                entry["count"] += 1
                if rating > 0:
                    entry["ratings"].append(rating)
                if not entry["photo"] and person.get("photo"):
                    entry["photo"] = person["photo"]
        else:
            for idx, actor_name in enumerate((movie.get("cast") or [])[:5]):
                cleaned = str(actor_name or "").strip()
                if not cleaned:
                    continue
                pid = abs(hash(cleaned.lower())) % 10_000_000 + 1
                entry = actor_stats.setdefault(pid, {
                    "id": pid,
                    "name": cleaned,
                    "photo": None,
                    "count": 0,
                    "ratings": [],
                    "orders": [],
                })
                entry["count"] += 1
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
                    "ratings": [],
                    "orders": [0],
                })
                entry["count"] += 1
                if rating > 0:
                    entry["ratings"].append(rating)

    top_genres = [{"name": name, "count": count} for name, count in genre_counts.most_common(3)]
    top_genre = top_genres[0] if top_genres else None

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
    if total_runtime_minutes > 0:
        hours, mins = divmod(total_runtime_minutes, 60)
        total_watch_time = {
            "minutes": total_runtime_minutes,
            "hours": hours,
            "remaining_minutes": mins,
            "movies_with_runtime": runtime_movie_count,
            "formatted": f"{hours}h {mins}m" if hours > 0 else f"{mins}m",
        }

    top_genre_name = top_genre["name"] if top_genre else ""
    personality_label = PERSONALITY_BY_GENRE.get(top_genre_name, "The Eclectic Cinephile")

    return {
        "unlocked": True,
        "unique_count": unique_count,
        "totals": totals,
        "top_genre": top_genre,
        "top_genres": top_genres,
        "top_industry": top_industry,
        "favourite_actor": favourite_actor,
        "favourite_director": favourite_director,
        "total_watch_time": total_watch_time,
        "personality": {
            "label": personality_label,
            "based_on": top_genre_name or "Your diverse taste",
        },
    }
