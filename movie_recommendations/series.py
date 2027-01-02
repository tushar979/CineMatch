"""Web Series (TV shows) support via TMDB TV endpoints with TTL + stale-while-revalidate caching.

All TMDB calls go through the shared http_client with safe upstream logging (no keys or URLs logged).
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any

import requests

import catalog as catalog_module
from catalog import INDUSTRIES, WORLD_LANGUAGES, normalize_industry
from http_client import DEFAULT_TIMEOUT, request_with_retry

logger = logging.getLogger("leep.series")

IMAGE_BASE = "https://image.tmdb.org/t/p/"

# Shared TV genre ID -> canonical Leep genre name (matching movie genres where applicable, keeping TV-only ones).
TV_GENRE_ID_TO_NAME: dict[int, str] = {
    10759: "Action & Adventure",
    16: "Animation",
    35: "Comedy",
    80: "Crime",
    99: "Documentary",
    18: "Drama",
    10751: "Family",
    10762: "Kids",
    9648: "Mystery",
    10763: "News",
    10764: "Reality",
    10765: "Sci-Fi & Fantasy",
    10766: "Soap",
    10767: "Talk",
    10768: "War & Politics",
    37: "Western",
}

# Friendly query aliases -> TMDB TV genre IDs
TV_GENRE_NAME_TO_ID: dict[str, int] = {
    name.lower(): gid for gid, name in TV_GENRE_ID_TO_NAME.items()
}
TV_GENRE_NAME_TO_ID.update({
    "action": 10759,
    "adventure": 10759,
    "sci-fi": 10765,
    "science fiction": 10765,
    "fantasy": 10765,
    "thriller": 9648,
    "war": 10768,
})

# Language -> Industry mapping (with origin_country tie-breaker for English)
_LANG_TO_INDUSTRY: dict[str, str] = {}
for _ind, _langs in INDUSTRIES.items():
    for _code in _langs:
        _LANG_TO_INDUSTRY.setdefault(_code, _ind)

_CACHE_LOCK = threading.Lock()
_CACHE: dict[tuple[Any, ...], tuple[float, Any]] = {}
SERIES_CACHE_TTL = 900  # 15 minutes
SERIES_DETAILS_TTL = 3600  # 1 hour
SEASON_TTL = 3600  # 1 hour


def _tmdb_get(tmdb_key: str, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    if not tmdb_key:
        raise RuntimeError("TMDB_KEY is not configured.")
    req_params = dict(params or {})
    headers: dict[str, str] = {}
    if tmdb_key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {tmdb_key}"
    else:
        req_params["api_key"] = tmdb_key
    url = catalog_module.TMDB_BASE_URL + path
    try:
        resp = request_with_retry(
            "TMDB",
            "GET",
            url,
            endpoint=path,
            params=req_params,
            headers=headers,
            timeout=DEFAULT_TIMEOUT,
            retries=2,
        )
    except requests.Timeout as exc:
        raise RuntimeError(f"TMDB timed out on {path} ({type(exc).__name__}).") from None
    except requests.RequestException as exc:
        raise RuntimeError(f"TMDB is unreachable on {path} ({type(exc).__name__}).") from None
    if not resp.ok:
        raise RuntimeError(f"TMDB returned error {resp.status_code} on {path}.")
    return resp.json()


def _img(path: str | None, size: str = "w342") -> str | None:
    return f"{IMAGE_BASE}{size}{path}" if path else None


def item_identity(item: dict[str, Any]) -> tuple[str, str]:
    """Return canonical (media_type, id) identity pair so movie #123 and tv #123 never collide."""
    media_type = "tv" if str(item.get("media_type") or "").lower() == "tv" else "movie"
    return (media_type, str(item.get("id") or ""))


def tag_movie_media_type(movie: dict[str, Any]) -> dict[str, Any]:
    """Ensure movie items include media_type='movie' without mutating existing fields."""
    if "media_type" in movie:
        return movie
    return {**movie, "media_type": "movie"}


def infer_series_industry(original_language: str | None, origin_country: list[str] | None = None) -> str:
    lang = str(original_language or "").lower()
    countries = {str(c).upper() for c in (origin_country or [])}
    if lang == "en":
        if "US" in countries or "GB" in countries or not countries:
            return "Hollywood"
        return "World Cinema"
    if lang in _LANG_TO_INDUSTRY:
        return _LANG_TO_INDUSTRY[lang]
    if lang in WORLD_LANGUAGES:
        return "World Cinema"
    return "World Cinema"


def resolve_tv_genre_ids(genre: str) -> list[int]:
    if not genre or genre.strip().lower() == "all":
        return []
    ids: list[int] = []
    for part in genre.split(","):
        cleaned = part.strip().lower()
        if not cleaned:
            continue
        if cleaned.isdigit():
            ids.append(int(cleaned))
        elif cleaned in TV_GENRE_NAME_TO_ID:
            ids.append(TV_GENRE_NAME_TO_ID[cleaned])
    return ids


def _format_series_card(raw: dict[str, Any], genre_map: dict[int, str] | None = None) -> dict[str, Any]:
    tid = raw.get("id")
    first_air = str(raw.get("first_air_date") or "")
    year = int(first_air[:4]) if len(first_air) >= 4 and first_air[:4].isdigit() else None
    gmap = genre_map or TV_GENRE_ID_TO_NAME
    genres = [gmap.get(gid, TV_GENRE_ID_TO_NAME.get(gid, "")) for gid in (raw.get("genre_ids") or [])]
    genres = [g for g in genres if g]
    origin_country = [str(c).upper() for c in (raw.get("origin_country") or [])]
    lang = str(raw.get("original_language") or "")
    vote_avg = raw.get("vote_average")
    vote_count = raw.get("vote_count")
    return {
        "id": f"tv{tid}",
        "tmdb_id": tid,
        "media_type": "tv",
        "title": str(raw.get("name") or raw.get("original_name") or "").strip(),
        "overview": str(raw.get("overview") or "").strip(),
        "story": str(raw.get("overview") or "").strip(),
        "first_air_date": first_air or None,
        "date": first_air or None,
        "year": year,
        "genres": genres,
        "lang": lang or None,
        "origin_country": origin_country,
        "country": origin_country[0] if origin_country else None,
        "industry": infer_series_industry(lang, origin_country),
        "poster": _img(raw.get("poster_path"), "w342"),
        "backdrop": _img(raw.get("backdrop_path"), "w780"),
        "rating": round(float(vote_avg), 1) if isinstance(vote_avg, (int, float)) and vote_avg > 0 else None,
        "votes": int(vote_count) if isinstance(vote_count, int) else None,
        "popularity": float(raw.get("popularity") or 0),
    }


def _cache_get(key: tuple[Any, ...]) -> tuple[bool, Any]:
    now = time.time()
    with _CACHE_LOCK:
        entry = _CACHE.get(key)
        if not entry:
            return False, None
        return (entry[0] > now), entry[1]


def _cache_set(key: tuple[Any, ...], value: Any, ttl: int) -> None:
    with _CACHE_LOCK:
        _CACHE[key] = (time.time() + ttl, value)


def _db_cache_get(db: Any, cache_key: str) -> Any | None:
    if not db:
        return None
    try:
        rows = db.select("homepage_cache", {"cache_key": f"eq.{cache_key}", "select": "payload", "limit": 1})
        if rows and isinstance(rows[0].get("payload"), dict):
            return rows[0]["payload"]
    except Exception:
        return None
    return None


def _normalize_series_industry(industry: str) -> str:
    cleaned = str(industry or "").strip()
    if cleaned.lower() in ("hindi", "bollywood"):
        return "Hindi (Bollywood)"
    return normalize_industry(cleaned)


def _db_cache_set(db: Any, cache_key: str, payload: dict[str, Any]) -> None:
    if not db:
        return
    try:
        db._call(
            "POST",
            "homepage_cache",
            params={"on_conflict": "cache_key"},
            rows={"cache_key": cache_key, "payload": payload},
            prefer="resolution=merge-duplicates",
        )
    except Exception:
        pass


def get_tv_genres(tmdb_key: str) -> dict[int, str]:
    key = ("tv_genres",)
    is_fresh, cached = _cache_get(key)
    if is_fresh and cached:
        return cached
    try:
        data = _tmdb_get(tmdb_key, "/genre/tv/list")
        result = dict(TV_GENRE_ID_TO_NAME)
        for item in data.get("genres") or []:
            gid, name = item.get("id"), item.get("name")
            if isinstance(gid, int) and name:
                result[gid] = str(name)
        _cache_set(key, result, 24 * 3600)
        return result
    except RuntimeError:
        return cached if cached else dict(TV_GENRE_ID_TO_NAME)


def _industry_discover_params(industry: str, language: str = "") -> dict[str, Any]:
    params: dict[str, Any] = {}
    if language.strip():
        params["with_original_language"] = language.strip().lower()
        return params
    norm = _normalize_series_industry(industry)
    if norm == "All":
        return params
    if norm == "Hollywood":
        params["with_original_language"] = "en"
        params["with_origin_country"] = "US|GB"
    elif norm == "World Cinema":
        params["with_original_language"] = "|".join(WORLD_LANGUAGES)
    elif norm in INDUSTRIES:
        params["with_original_language"] = "|".join(INDUSTRIES[norm])
    return params


def trending_series(
    tmdb_key: str,
    industry: str = "All",
    genre: str = "",
    page: int = 1,
    db: Any = None,
) -> dict[str, Any]:
    norm_ind = _normalize_series_industry(industry)
    clean_genre = genre.strip()
    cache_key = ("series_trending", norm_ind, clean_genre.lower(), page)
    db_key = f"series:trending:{norm_ind}:{clean_genre.lower()}:{page}"

    is_fresh, cached = _cache_get(cache_key)
    if is_fresh and cached is not None:
        return cached

    try:
        gmap = get_tv_genres(tmdb_key)
        genre_ids = resolve_tv_genre_ids(clean_genre)
        if norm_ind == "All" and not genre_ids:
            data = _tmdb_get(tmdb_key, "/trending/tv/week", {"page": page})
        else:
            params: dict[str, Any] = {
                "page": page,
                "sort_by": "popularity.desc",
                "vote_count.gte": 1,
                **_industry_discover_params(norm_ind),
            }
            if genre_ids:
                params["with_genres"] = ",".join(str(g) for g in genre_ids)
            data = _tmdb_get(tmdb_key, "/discover/tv", params)
        raw_items = data.get("results") or []
        items = [_format_series_card(raw, gmap) for raw in raw_items if raw.get("id")]
        payload = {
            "items": items,
            "media_type": "tv",
            "industry": norm_ind,
            "genre": clean_genre or "All",
            "page": int(data.get("page") or page),
            "total_pages": int(data.get("total_pages") or 1),
            "total_results": int(data.get("total_results") or len(items)),
        }
        _cache_set(cache_key, payload, SERIES_CACHE_TTL)
        _db_cache_set(db, db_key, payload)
        return payload
    except RuntimeError as exc:
        if cached is not None:
            logger.warning("trending_series upstream failed (%s); serving stale memory cache.", exc)
            return cached
        db_cached = _db_cache_get(db, db_key)
        if db_cached is not None:
            logger.warning("trending_series upstream failed (%s); serving Supabase homepage_cache.", exc)
            return db_cached
        raise


def discover_series(
    tmdb_key: str,
    *,
    genre: str = "",
    industry: str = "All",
    language: str = "",
    year: int | None = None,
    era: str = "all",
    min_imdb: float | None = None,
    sort: str = "popularity",
    page: int = 1,
    db: Any = None,
) -> dict[str, Any]:
    norm_ind = _normalize_series_industry(industry)
    clean_genre = genre.strip()
    clean_lang = language.strip().lower()
    clean_sort = "first_air_date.desc" if sort.strip().lower() in ("newest", "date", "latest") else "popularity.desc"
    cache_key = ("series_discover", norm_ind, clean_genre.lower(), clean_lang, year, era, min_imdb, clean_sort, page)
    db_key = f"series:discover:{norm_ind}:{clean_genre.lower()}:{clean_lang}:{year}:{era}:{min_imdb}:{clean_sort}:{page}"

    is_fresh, cached = _cache_get(cache_key)
    if is_fresh and cached is not None:
        return cached

    try:
        gmap = get_tv_genres(tmdb_key)
        params: dict[str, Any] = {
            "page": page,
            "sort_by": clean_sort,
            **_industry_discover_params(norm_ind, clean_lang),
        }
        genre_ids = resolve_tv_genre_ids(clean_genre)
        if genre_ids:
            params["with_genres"] = ",".join(str(g) for g in genre_ids)
        if year is not None:
            params["first_air_date_year"] = int(year)
        elif era == "recent":
            params["first_air_date.gte"] = f"{time.gmtime().tm_year - 5}-01-01"
        elif era == "2010s":
            params["first_air_date.gte"] = "2010-01-01"
            params["first_air_date.lte"] = "2019-12-31"
        elif era == "classic":
            params["first_air_date.lte"] = f"{time.gmtime().tm_year - 25}-12-31"
        if min_imdb is not None:
            params["vote_average.gte"] = float(min_imdb)
            params["vote_count.gte"] = 10

        data = _tmdb_get(tmdb_key, "/discover/tv", params)
        raw_items = data.get("results") or []
        items = [_format_series_card(raw, gmap) for raw in raw_items if raw.get("id")]
        payload = {
            "items": items,
            "media_type": "tv",
            "industry": norm_ind,
            "page": int(data.get("page") or page),
            "total_pages": int(data.get("total_pages") or 1),
            "total_results": int(data.get("total_results") or len(items)),
        }
        _cache_set(cache_key, payload, SERIES_CACHE_TTL)
        _db_cache_set(db, db_key, payload)
        return payload
    except RuntimeError as exc:
        if cached is not None:
            logger.warning("discover_series upstream failed (%s); serving stale memory cache.", exc)
            return cached
        db_cached = _db_cache_get(db, db_key)
        if db_cached is not None:
            logger.warning("discover_series upstream failed (%s); serving Supabase homepage_cache.", exc)
            return db_cached
        raise


def _parse_series_id(raw_id: str) -> int:
    cleaned = str(raw_id or "").strip()
    if cleaned.lower().startswith("tv"):
        cleaned = cleaned[2:]
    if not cleaned.isdigit():
        raise ValueError("Invalid series id.")
    return int(cleaned)


def _extract_content_rating(content_ratings: dict[str, Any] | None, origin_country: list[str]) -> str | None:
    results = (content_ratings or {}).get("results") or []
    preferred = ["IN", *origin_country, "US", "GB"]
    by_iso = {str(r.get("iso_3166_1") or "").upper(): str(r.get("rating") or "").strip() for r in results}
    for iso in preferred:
        if by_iso.get(iso):
            return by_iso[iso]
    for rating in by_iso.values():
        if rating:
            return rating
    return None


def series_details(tmdb_key: str, raw_id: str, db: Any = None) -> dict[str, Any]:
    tid = _parse_series_id(raw_id)
    cache_key = ("series_details", tid)
    db_key = f"series:details:{tid}"

    is_fresh, cached = _cache_get(cache_key)
    if is_fresh and cached is not None:
        return cached

    try:
        data = _tmdb_get(
            tmdb_key,
            f"/tv/{tid}",
            {"append_to_response": "credits,keywords,similar,videos,content_ratings"},
        )
        origin_country = [str(c).upper() for c in (data.get("origin_country") or [])]
        lang = str(data.get("original_language") or "")
        runtimes = [int(r) for r in (data.get("episode_run_time") or []) if isinstance(r, int) and r > 0]
        episode_runtime = runtimes[0] if runtimes else None
        genres = [str(g.get("name")) for g in (data.get("genres") or []) if g.get("name")]
        networks = [str(n.get("name")) for n in (data.get("networks") or []) if n.get("name")]
        creators = [str(c.get("name")) for c in (data.get("created_by") or []) if c.get("name")]

        cast_raw = (data.get("credits") or {}).get("cast") or []
        cast = [
            {
                "id": p.get("id"),
                "name": str(p.get("name") or ""),
                "character": str(p.get("character") or ""),
                "photo": _img(p.get("profile_path"), "w185"),
            }
            for p in cast_raw
            if p.get("name")
        ]

        gmap = get_tv_genres(tmdb_key)
        similar_raw = (data.get("similar") or {}).get("results") or []
        similar = [_format_series_card(s, gmap) for s in similar_raw[:20] if s.get("id")]

        videos = (data.get("videos") or {}).get("results") or []
        trailer_key = None
        for v in videos:
            if v.get("site") == "YouTube" and v.get("type") == "Trailer" and v.get("key"):
                trailer_key = str(v["key"])
                break
        if not trailer_key:
            for v in videos:
                if v.get("site") == "YouTube" and v.get("key"):
                    trailer_key = str(v["key"])
                    break

        seasons = [
            {
                "season_number": int(s.get("season_number") or 0),
                "name": str(s.get("name") or f"Season {s.get('season_number')}"),
                "episode_count": int(s.get("episode_count") or 0),
                "air_date": s.get("air_date") or None,
                "poster": _img(s.get("poster_path"), "w342"),
            }
            for s in (data.get("seasons") or [])
        ]

        first_air = str(data.get("first_air_date") or "")
        vote_avg = data.get("vote_average")
        payload = {
            "id": f"tv{tid}",
            "tmdb_id": tid,
            "media_type": "tv",
            "title": str(data.get("name") or data.get("original_name") or "").strip(),
            "overview": str(data.get("overview") or "").strip(),
            "first_air_date": first_air or None,
            "last_air_date": data.get("last_air_date") or None,
            "year": int(first_air[:4]) if len(first_air) >= 4 and first_air[:4].isdigit() else None,
            "status": str(data.get("status") or ""),
            "number_of_seasons": int(data.get("number_of_seasons") or 0),
            "number_of_episodes": int(data.get("number_of_episodes") or 0),
            "episode_runtime": episode_runtime,
            "networks": networks,
            "creators": creators,
            "genres": genres,
            "cast": cast,
            "similar": similar,
            "trailer_key": trailer_key,
            "content_rating": _extract_content_rating(data.get("content_ratings"), origin_country),
            "poster": _img(data.get("poster_path"), "w342"),
            "backdrop": _img(data.get("backdrop_path"), "w780"),
            "lang": lang or None,
            "origin_country": origin_country,
            "industry": infer_series_industry(lang, origin_country),
            "rating": round(float(vote_avg), 1) if isinstance(vote_avg, (int, float)) and vote_avg > 0 else None,
            "votes": int(data.get("vote_count") or 0) if data.get("vote_count") is not None else None,
            "seasons": seasons,
        }
        _cache_set(cache_key, payload, SERIES_DETAILS_TTL)
        _db_cache_set(db, db_key, payload)
        return payload
    except RuntimeError as exc:
        if cached is not None:
            logger.warning("series_details %s upstream failed (%s); serving stale cache.", tid, exc)
            return cached
        db_cached = _db_cache_get(db, db_key)
        if db_cached is not None:
            logger.warning("series_details %s upstream failed (%s); serving Supabase homepage_cache.", tid, exc)
            return db_cached
        raise


def series_season_details(tmdb_key: str, raw_id: str, season_number: int) -> dict[str, Any]:
    tid = _parse_series_id(raw_id)
    cache_key = ("series_season", tid, season_number)
    is_fresh, cached = _cache_get(cache_key)
    if is_fresh and cached is not None:
        return cached
    try:
        data = _tmdb_get(tmdb_key, f"/tv/{tid}/season/{season_number}")
        episodes = [
            {
                "episode_number": int(ep.get("episode_number") or 0),
                "title": str(ep.get("name") or f"Episode {ep.get('episode_number')}").strip(),
                "overview": str(ep.get("overview") or "").strip(),
                "air_date": ep.get("air_date") or None,
                "runtime": int(ep["runtime"]) if isinstance(ep.get("runtime"), int) and ep["runtime"] > 0 else None,
                "still_image": _img(ep.get("still_path"), "w500"),
            }
            for ep in (data.get("episodes") or [])
        ]
        payload = {
            "id": f"tv{tid}",
            "media_type": "tv",
            "season_number": int(data.get("season_number") if data.get("season_number") is not None else season_number),
            "name": str(data.get("name") or f"Season {season_number}"),
            "air_date": data.get("air_date") or None,
            "episodes": episodes,
        }
        _cache_set(cache_key, payload, SEASON_TTL)
        return payload
    except RuntimeError as exc:
        if cached is not None:
            logger.warning("series_season %s/%s upstream failed (%s); serving stale cache.", tid, season_number, exc)
            return cached
        raise


def search_series(tmdb_key: str, query: str, page: int = 1) -> list[dict[str, Any]]:
    trimmed = query.strip()
    if not trimmed:
        return []
    gmap = get_tv_genres(tmdb_key)
    data = _tmdb_get(tmdb_key, "/search/tv", {"query": trimmed, "page": page})
    return [_format_series_card(raw, gmap) for raw in (data.get("results") or []) if raw.get("id")]


def actor_tv_credits(tmdb_key: str, actor_id: str) -> list[dict[str, Any]]:
    """Fetch TV credits for an actor via TMDB /person/{id}/combined_credits."""
    cleaned = str(actor_id or "").strip()
    if not cleaned.isdigit():
        return []
    cache_key = ("actor_tv_credits", int(cleaned))
    is_fresh, cached = _cache_get(cache_key)
    if is_fresh and cached is not None:
        return cached
    try:
        data = _tmdb_get(tmdb_key, f"/person/{cleaned}/combined_credits")
        gmap = get_tv_genres(tmdb_key)
        tv_rows = [
            raw for raw in (data.get("cast") or [])
            if raw.get("media_type") == "tv" and raw.get("id")
        ]
        seen: set[int] = set()
        formatted: list[dict[str, Any]] = []
        for raw in tv_rows:
            tid = int(raw["id"])
            if tid in seen:
                continue
            seen.add(tid)
            formatted.append(_format_series_card(raw, gmap))
        formatted.sort(key=lambda s: s.get("popularity") or 0, reverse=True)
        _cache_set(cache_key, formatted, SERIES_DETAILS_TTL)
        return formatted
    except RuntimeError:
        return cached if cached is not None else []


def compute_series_watch_time_minutes(item: dict[str, Any]) -> int | None:
    """Calculate total watch time in minutes for a watched TV series.

    Uses episode_runtime * number_of_episodes only when both values are known positive numbers.
    Kept as a separate helper so the formula is easy to adjust later.
    """
    if str(item.get("media_type") or "").lower() != "tv":
        return None
    runtime = item.get("episode_runtime")
    episodes = item.get("number_of_episodes")
    if isinstance(runtime, (int, float)) and runtime > 0 and isinstance(episodes, (int, float)) and episodes > 0:
        return int(round(runtime * episodes))
    return None
