"""Hidden Gems: finds well-loved but less-known films from real TMDB and IMDb (OMDb) data.

Nothing is invented. A film is added only when TMDB lists it and OMDb confirms its IMDb figures.
Admin choices (featured / excluded) are never overwritten by a refresh."""
import threading
import time
from datetime import datetime, timedelta, timezone

import catalog as tmdb
import omdb

DEFAULTS = {"tmdb_rating": 7.2, "tmdb_votes": 300, "tmdb_max_votes": 15000, "imdb_rating": 7.0, "imdb_votes": 5000,
            "candidates": 60}
SETTINGS_KEY = "gems_thresholds"
STATE_KEY = "gems_refresh"
REFRESH_AFTER = timedelta(hours=24)

# How each category is found. The genre / keyword / language / date rules are TMDB filters, not opinions.
CATEGORIES = {
    "Underrated Psychological Films": {"genres": "18,53", "keyword": "psychological"},
    "Forgotten Masterpieces": {"before": "2000-12-31"},
    "World Cinema Gems": {"languages": tmdb.WORLD_LANGUAGES},
    "Independent Cinema": {"keyword": "independent film"},
    "Regional Indian Gems": {"languages": tmdb.INDIAN_LANGUAGES},
    "Experimental Cinema": {"keyword": "experimental film"},
    "Underrated Sci-Fi": {"genres": "878"},
    "Crime Thrillers": {"genres": "80,53"},
    "Philosophical Films": {"genres": "18", "keyword": "philosophy"},
}
LANGUAGES = {"en": "English", "hi": "Hindi", "ta": "Tamil", "te": "Telugu", "kn": "Kannada", "ml": "Malayalam",
             "bn": "Bengali", "mr": "Marathi", "pa": "Punjabi", "fr": "French", "es": "Spanish", "it": "Italian",
             "de": "German", "ja": "Japanese", "ko": "Korean", "ru": "Russian", "zh": "Chinese", "fa": "Persian",
             "sv": "Swedish", "pt": "Portuguese", "tr": "Turkish", "pl": "Polish", "da": "Danish"}

_lock = threading.Lock()
_last_check = [0.0]


def language_name(code):
    return LANGUAGES.get(code, (code or "").upper() or "Unknown")


def thresholds(db):
    """Admin-edited limits, with the defaults for anything not set."""
    saved = {}
    try:
        saved = db.setting_get(SETTINGS_KEY) or {} if db else {}
    except RuntimeError:
        pass
    return {k: type(v)(saved[k]) if saved.get(k) is not None else v for k, v in DEFAULTS.items()}


def _keyword(key, name):
    try:
        for found in tmdb._get(key, "/search/keyword", query=name)["results"]:
            if str(found.get("name", "")).lower() == name:
                return found["id"]
    except (RuntimeError, KeyError):
        pass
    return None


def _find(key, limits, name, rule, first_page):
    params = {"sort_by": "vote_average.desc", "vote_average.gte": limits["tmdb_rating"],
              "vote_count.gte": limits["tmdb_votes"], "vote_count.lte": limits["tmdb_max_votes"]}
    if rule.get("genres"):
        params["with_genres"] = rule["genres"]
    if rule.get("before"):
        params["primary_release_date.lte"] = rule["before"]
    if rule.get("languages"):
        params["with_original_language"] = "|".join(rule["languages"])
    if rule.get("keyword"):
        keyword = _keyword(key, rule["keyword"])
        if keyword is None:
            return []
        params["with_keywords"] = keyword
    found = []
    for page in (first_page, first_page + 1):
        try:
            found += tmdb._get(key, "/discover/movie", page=page, **params)["results"]
        except RuntimeError:
            break
    return found


def _details(key, movie):
    """Director, country and running time from TMDB, or nothing when it cannot be read."""
    try:
        data = tmdb._get(key, f"/movie/{movie['id'][1:]}", append_to_response="credits")
    except RuntimeError:
        return {}
    directors = [c["name"] for c in data.get("credits", {}).get("crew", []) if c.get("job") == "Director"]
    return {"director": ", ".join(directors[:2]), "country": ", ".join(c["name"] for c in data.get("production_countries", [])[:2]),
            "runtime": data.get("runtime") or None}


def refresh(db, tmdb_key, omdb_key):
    """Look for new gems. Returns (number added, message). Safe to run more than once at a time."""
    if not omdb_key:
        return 0, "OMDb key missing, so IMDb figures cannot be checked. Nothing was added."
    if not tmdb_key:
        return 0, "TMDB key missing."
    if not _lock.acquire(blocking=False):
        return 0, "A refresh is already running."
    try:
        limits = thresholds(db)
        state = db.setting_get(STATE_KEY) or {}
        cycle = int(state.get("cycle", 0)) % 8
        db.setting_put(STATE_KEY, {**state, "at": datetime.now(timezone.utc).isoformat(), "running": True})
        known = db.gem_ids()
        catalog = tmdb.Catalog(tmdb_key)
        pool = {}
        for name, rule in CATEGORIES.items():
            for result in _find(tmdb_key, limits, name, rule, cycle * 2 + 1):
                pool.setdefault(result["id"], [result, []])[1].append(name)
        movies = catalog._convert([r for r, _ in pool.values()])
        categories = {f"t{i}": cats for i, (_, cats) in pool.items()}
        fresh = [m for m in movies if m["id"] not in known][: limits["candidates"]]
        added, message, started = 0, "", time.time()
        for movie in fresh:
            if time.time() - started > 150:
                message = "Stopped early to stay within the time limit. The next refresh continues."
                break
            try:
                found = omdb.for_movie(catalog, db, omdb_key, movie)
            except RuntimeError as error:
                message = str(error)
                break
            if not found or found.get("imdb_rating") is None or found.get("imdb_votes") is None:
                continue
            if found["imdb_rating"] < limits["imdb_rating"] or found["imdb_votes"] < limits["imdb_votes"]:
                continue
            extra = _details(tmdb_key, movie)
            movie = {**movie, **{k: v for k, v in extra.items() if v},
                     "gem": {"imdb_rating": found["imdb_rating"], "imdb_votes": found["imdb_votes"],
                             "checked": datetime.now(timezone.utc).date().isoformat()}}
            tmdb_rating = movie.get("rating") or 0
            eligibility = round((found["imdb_rating"] + tmdb_rating) / 2 * 10, 1)
            top = categories[movie["id"]]
            db.gem_save(movie, top, eligibility, f"💎 IMDb {found['imdb_rating']:g} · {top[0]}")
            added += 1
        db.setting_put(STATE_KEY, {"at": datetime.now(timezone.utc).isoformat(), "running": False, "cycle": cycle + 1,
                                   "added": added, "checked": len(fresh), "message": message})
        return added, message or f"Checked {len(fresh)} films, added {added}."
    except RuntimeError:
        return 0, "The database could not be reached."
    finally:
        _lock.release()


def maybe_refresh(db, tmdb_key, omdb_key):
    """Start a background refresh when the last one is over 24 hours old. Checks at most every 10 minutes."""
    if not db or not omdb_key or not tmdb_key or time.time() - _last_check[0] < 600:
        return
    _last_check[0] = time.time()
    try:
        state = db.setting_get(STATE_KEY) or {}
        last = datetime.fromisoformat(state["at"]) if state.get("at") else None
    except (RuntimeError, ValueError):
        return
    now = datetime.now(timezone.utc)
    wait = timedelta(hours=1) if state.get("running") else REFRESH_AFTER
    if last and now - last < wait:
        return
    threading.Thread(target=refresh, args=(db, tmdb_key, omdb_key), daemon=True).start()