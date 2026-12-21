"""Central pre-generated public homepage snapshot builder and background refresher."""
from __future__ import annotations

import copy
import logging
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any, Callable

import gems
import ratings
import store

logger = logging.getLogger(__name__)

SNAPSHOT_ID = "public_home"
SNAPSHOT_TTL_SECONDS = 30 * 60

SECTION_TTLS: dict[str, int] = {
    "trending": 30 * 60,        # 30 minutes
    "for-you": 30 * 60,         # 30 minutes (default For You from popular/trending)
    "family": 6 * 3600,         # 6 hours
    "upcoming": 6 * 3600,       # 6 hours
    "editors-choice": 6 * 3600, # 6 hours or manual admin update
    "hidden-gems": 6 * 3600,    # 6 hours or manual admin update
    "collection": 6 * 3600,     # 6 hours or manual admin update
}

DEFAULT_HERO = {
    "eyebrow": "A WORLD OF STORIES",
    "title": "Find your next favourite film",
    "subtitle": "Search by title, or explore by actor, story or mood.",
    "search_scope_note": "Search covers all industries",
}

_state_lock = threading.Lock()
_refresh_lock = threading.Lock()
_refresh_in_progress = False
_memory_snapshot: dict[str, Any] | None = None
_scheduler_started = False


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso(ts: str | None) -> float:
    if not ts or not isinstance(ts, str):
        return 0.0
    try:
        normalized = ts.replace("Z", "+00:00")
        return datetime.fromisoformat(normalized).timestamp()
    except ValueError:
        return 0.0


def _is_section_due(snapshot: dict[str, Any] | None, section: str, now_ts: float) -> bool:
    if not snapshot:
        return True
    sections = snapshot.get("sections") or {}
    if section not in sections:
        return True
    updated_map = snapshot.get("section_updated_at") or {}
    last_ts = _parse_iso(updated_map.get(section))
    if last_ts <= 0:
        return True
    ttl = SECTION_TTLS.get(section, 6 * 3600)
    return (now_ts - last_ts) >= ttl


def _attach_ratings(
    db,
    rows: list[dict[str, Any]],
    public_movies_fn: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
    tmdb_key: str,
    omdb_key: str,
) -> list[dict[str, Any]]:
    flat = public_movies_fn([row["movie"] for row in rows if isinstance(row.get("movie"), dict)])
    if flat:
        ratings.prefetch(tmdb_key, omdb_key, flat, wait_for=0.25, db=db)
    rating_map = {movie["id"]: ratings.get(movie) for movie in flat}
    flat_ids = {movie["id"] for movie in flat}
    return [
        {**row, "rating": rating_map.get(row["movie"]["id"])}
        for row in rows
        if isinstance(row.get("movie"), dict) and row["movie"]["id"] in flat_ids
    ]


def _build_section_payload(
    section: str,
    db,
    catalog_factory: Callable[[str], Any],
    public_movies_fn: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
    tmdb_key: str,
    omdb_key: str,
    limit: int = 30,
) -> dict[str, Any]:
    catalog = catalog_factory("All")
    if section == "trending":
        movies = catalog.trending("All", limit // 20 + 2)[:limit]
        rows = [{"movie": movie, "reason": ""} for movie in movies]
        return {"items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key)}

    if section == "for-you":
        movies = catalog.trending("All", limit // 20 + 2)[:limit]
        rows = [{"movie": movie, "reason": ""} for movie in movies]
        return {
            "items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key),
            "note": "Popular movies until you like a few favourites.",
        }

    if section == "family":
        collected: list[dict[str, Any]] = []
        seen: set[str] = set()
        for page_num in range(1, 6):
            batch_rows = catalog.family_page(page_num)
            if not batch_rows:
                break
            for row in batch_rows:
                if row["id"] not in seen:
                    seen.add(row["id"])
                    collected.append(row)
            if len(collected) >= limit:
                break
        rows = [{"movie": movie, "reason": ""} for movie in collected[:limit]]
        return {"items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key)}

    if section == "upcoming":
        movies = catalog.upcoming(limit // 20 + 2)[:limit]
        rows = [{"movie": movie, "reason": ""} for movie in movies]
        return {"items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key)}

    if section == "editors-choice":
        picks = store.editors_choice(db)[:limit]
        rows = [
            {
                "movie": row["movie"],
                "reason": row.get("note", ""),
                "category": row.get("category"),
                "categories": row.get("categories", []),
            }
            for row in picks
        ]
        return {"items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key)}

    if section == "hidden-gems":
        gem_rows = store.hidden_gems(db)[:limit]
        rows = []
        for row in gem_rows:
            movie = row["movie"]
            facts = movie.get("gem") or {}
            details = []
            if facts.get("imdb_rating") is not None:
                votes = facts.get("imdb_votes")
                details.append(
                    f"IMDb {facts['imdb_rating']:g}" + (f" ({votes:,} votes)" if votes else "")
                )
            details.extend(
                value
                for value in (
                    movie.get("director"),
                    movie.get("country"),
                    gems.language_name(movie.get("lang")) if movie.get("lang") else None,
                )
                if value
            )
            reason = " · ".join(details) or row.get("note", "") or "💎 Hidden Gem"
            rows.append(
                {
                    "movie": movie,
                    "reason": reason,
                    "category": row.get("category"),
                    "categories": row.get("categories", []),
                }
            )
        return {"items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key)}

    if section == "collection":
        collections_payload: dict[str, Any] = {}
        for col_name in ("World Cinema", "Indian Cinema"):
            added, hidden = store.collection_changes(db, col_name) if db else ([], set())
            merged = {movie["id"]: movie for movie in added}
            for movie in catalog.vault_list(col_name, limit // 20 + 1):
                if movie["id"] not in hidden:
                    merged.setdefault(movie["id"], movie)
            rows = [{"movie": movie, "reason": ""} for movie in list(merged.values())[:limit]]
            collections_payload[col_name] = {
                "items": _attach_ratings(db, rows, public_movies_fn, tmdb_key, omdb_key)
            }
        return collections_payload

    raise ValueError(f"Unknown homepage section: {section}")


def _load_from_store(db) -> dict[str, Any] | None:
    if not db:
        return None
    try:
        snap = db.get_homepage_snapshot(SNAPSHOT_ID)
        if isinstance(snap, dict) and isinstance(snap.get("sections"), dict) and snap.get("version"):
            return snap
    except Exception:
        logger.warning("Could not load homepage snapshot from Supabase", exc_info=True)
    return None


def _save_to_store(db, snapshot: dict[str, Any]) -> None:
    if not db:
        return
    try:
        db.save_homepage_snapshot(SNAPSHOT_ID, snapshot)
    except Exception:
        logger.warning("Could not persist homepage snapshot to Supabase", exc_info=True)


def get_cached_snapshot(db) -> dict[str, Any] | None:
    global _memory_snapshot
    with _state_lock:
        if _memory_snapshot is not None:
            return copy.deepcopy(_memory_snapshot)
    remote = _load_from_store(db)
    if remote is not None:
        with _state_lock:
            _memory_snapshot = copy.deepcopy(remote)
        return remote
    return None


def refresh_due_sections(
    db,
    catalog_factory: Callable[[str], Any],
    public_movies_fn: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
    force_sections: set[str] | None = None,
) -> dict[str, Any] | None:
    """Refresh only due (or forced) sections atomically, preserving the last valid snapshot on failure."""
    global _memory_snapshot, _refresh_in_progress
    with _refresh_lock:
        _refresh_in_progress = True
        try:
            current = get_cached_snapshot(db)
            now_ts = time.time()
            due_sections = [
                section
                for section in SECTION_TTLS
                if (force_sections and section in force_sections) or _is_section_due(current, section, now_ts)
            ]
            if not due_sections and current is not None:
                return current

            tmdb_key = os.environ.get("TMDB_KEY", "").strip()
            omdb_key = os.environ.get("OMDB_API_KEY", "").strip()

            next_sections = copy.deepcopy(current.get("sections", {})) if current else {}
            next_updated = copy.deepcopy(current.get("section_updated_at", {})) if current else {}
            updated_count = 0

            for section in due_sections:
                try:
                    section_data = _build_section_payload(
                        section,
                        db,
                        catalog_factory,
                        public_movies_fn,
                        tmdb_key,
                        omdb_key,
                    )
                    next_sections[section] = section_data
                    next_updated[section] = _now_iso()
                    updated_count += 1
                except Exception:
                    logger.warning("Failed refreshing homepage section %s; keeping previous data", section, exc_info=True)

            if updated_count == 0:
                return current

            next_version = int(current.get("version", 0)) + 1 if current else 1
            now_iso = _now_iso()
            new_snapshot = {
                "id": SNAPSHOT_ID,
                "version": next_version,
                "hero": copy.deepcopy(DEFAULT_HERO),
                "sections": next_sections,
                "section_updated_at": next_updated,
                "generated_at": now_iso,
                "updated_at": now_iso,
            }
            _save_to_store(db, new_snapshot)
            with _state_lock:
                _memory_snapshot = copy.deepcopy(new_snapshot)
            return new_snapshot
        finally:
            _refresh_in_progress = False


def get_or_create_snapshot(
    db,
    catalog_factory: Callable[[str], Any],
    public_movies_fn: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
) -> dict[str, Any]:
    existing = get_cached_snapshot(db)
    if existing is not None:
        now_ts = time.time()
        if any(_is_section_due(existing, section, now_ts) for section in SECTION_TTLS):
            trigger_background_refresh(db, catalog_factory, public_movies_fn)
        return existing
    generated = refresh_due_sections(db, catalog_factory, public_movies_fn, force_sections=set(SECTION_TTLS))
    if generated is None:
        raise RuntimeError("Homepage snapshot could not be generated.")
    return generated


def get_version_info(db) -> dict[str, Any]:
    snap = get_cached_snapshot(db)
    if not snap:
        return {
            "version": 0,
            "generated_at": None,
            "section_updated_at": {},
        }
    return {
        "version": int(snap.get("version", 1)),
        "generated_at": snap.get("generated_at"),
        "section_updated_at": snap.get("section_updated_at") or {},
    }


def trigger_background_refresh(
    db,
    catalog_factory: Callable[[str], Any],
    public_movies_fn: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
    force_sections: set[str] | None = None,
) -> bool:
    if _refresh_in_progress:
        return False

    def _worker():
        try:
            refresh_due_sections(db, catalog_factory, public_movies_fn, force_sections=force_sections)
        except Exception:
            logger.warning("Background homepage refresh failed", exc_info=True)

    thread = threading.Thread(target=_worker, name="homepage-snapshot-refresh", daemon=True)
    thread.start()
    return True


def start_scheduler(
    db_factory: Callable[[], Any],
    catalog_factory: Callable[[str], Any],
    public_movies_fn: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
    interval_seconds: int = 300,
) -> None:
    global _scheduler_started
    with _state_lock:
        if _scheduler_started:
            return
        _scheduler_started = True

    def _loop():
        while True:
            try:
                db = db_factory()
                refresh_due_sections(db, catalog_factory, public_movies_fn)
            except Exception:
                logger.warning("Scheduled homepage refresh iteration failed", exc_info=True)
            time.sleep(interval_seconds)

    thread = threading.Thread(target=_loop, name="homepage-snapshot-scheduler", daemon=True)
    thread.start()
