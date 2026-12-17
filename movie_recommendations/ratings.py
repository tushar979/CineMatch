"""IMDb ratings for movie cards, kept in memory for a week and fetched in the background.

Only real IMDb figures from OMDb are used. A film with no IMDb rating shows none: nothing is estimated,
and TMDB ratings are never used instead. The ratings are not saved in the database."""
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait

import catalog as tmdb
import omdb

FRESH_FOR = 7 * 24 * 3600     # refresh a film's rating about once a week
RETRY_AFTER = 300             # after a failed lookup, wait before asking again
BATCH = 40                    # films looked up per section

_cache = {}                   # movie id -> (time, {"rating", "votes"} or {} when OMDb has no rating)
_failed = {}                  # movie id -> time of the last failed lookup
_pending = set()
_paused_until = [0.0]         # set when OMDb says the daily limit is used up
_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=6)


def get(movie):
    """The cached rating {"rating", "votes"} (empty when OMDb has none), or None when not known yet."""
    entry = _cache.get(movie["id"])
    if entry and time.time() - entry[0] < FRESH_FOR:
        return entry[1]
    return None


def _look_up(tmdb_key, omdb_key, movie, db=None):
    try:
        data = tmdb._request(tmdb_key, f"/movie/{movie['id'][1:]}/external_ids", {}, attempts=1, timeout=8)
        imdb_id = data.get("imdb_id")
        if db and imdb_id:
            cached = db.omdb_get(imdb_id)
            if cached:
                result = {
                    "rating": float(cached["imdb_rating"]),
                    "votes": cached.get("imdb_votes"),
                } if cached.get("imdb_rating") is not None else {}
                _cache[movie["id"]] = (time.time(), result)
                db.api_usage_event("omdb", "rating_lookup", 0, success=True, cache_hit=True)
                return
        lookup_started = time.time()
        found = omdb.lookup(omdb_key, imdb_id, movie["title"], movie.get("year"),
                            fetch=lambda k, p: omdb._call(k, p, attempts=1, timeout=(5, 10)))
        if db:
            db.api_usage_event("omdb", "rating_lookup",
                               int((time.time() - lookup_started) * 1000),
                               success=True)
    except RuntimeError as error:
        if "limit" in str(error).lower():
            _paused_until[0] = time.time() + 3600
        _failed[movie["id"]] = time.time()
        if db:
            db.api_usage_event("omdb", "rating_lookup", 0, success=False,
                               failed_count=1, error_code=type(error).__name__)
        return
    finally:
        with _lock:
            _pending.discard(movie["id"])
    result = {"rating": found["imdb_rating"], "votes": found["imdb_votes"]} if found and found.get("imdb_rating") is not None else {}
    if db and imdb_id:
        db.omdb_put(
            imdb_id,
            found or {},
            status="found" if found and found.get("imdb_rating") is not None else "missing",
            ttl_days=7,
        )
    _cache[movie["id"]] = (time.time(), result)


def prefetch(tmdb_key, omdb_key, movies, wait_for=2.5, db=None):
    """Start looking up ratings that are not known yet and wait a little for them. Returns the seconds spent."""
    if not (tmdb_key and omdb_key) or time.time() < _paused_until[0]:
        return 0.0
    now, jobs = time.time(), []
    with _lock:
        for movie in movies[:BATCH]:
            if (not movie["id"].startswith("t") or get(movie) is not None or movie["id"] in _pending
                    or now - _failed.get(movie["id"], 0) < RETRY_AFTER):
                continue
            _pending.add(movie["id"])
            jobs.append(_pool.submit(_look_up, tmdb_key, omdb_key, movie, db))
    if not jobs or wait_for <= 0:
        return 0.0
    wait(jobs, timeout=wait_for)
    return time.time() - now