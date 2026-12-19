"""HTTP API used by the React frontend. All provider credentials stay server-side."""
from __future__ import annotations

import hashlib
import logging
import os
import threading
import time
from functools import lru_cache
from typing import Any

import requests
from authlib.jose import JsonWebKey, JsonWebToken
from authlib.jose.errors import JoseError
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import catalog as catalog_module
import gems
import search as movie_search
import omdb
import ratings
import scores as scoring
import store
from catalog import INDUSTRIES, Catalog, mixed_picks
from db import NAMES, Database
from discovery import personal_picks, search_people, series_of
from sample_data import MOVIES, UPCOMING


logger = logging.getLogger(__name__)


def _env(name: str) -> str:
    return os.environ.get(name, "").strip()


def _auth_domain() -> str:
    return _env("AUTH0_DOMAIN").removeprefix("https://").removeprefix("http://").rstrip("/")


def _issuer() -> str:
    return _env("AUTH0_ISSUER") or (f"https://{_auth_domain()}/" if _auth_domain() else "")


_jwks_lock = threading.Lock()
_jwks_value = None
_jwks_expires = 0.0
_auth0_jwt = JsonWebToken(["RS256"])


def _jwks(refresh: bool = False):
    global _jwks_value, _jwks_expires
    with _jwks_lock:
        if not refresh and _jwks_value is not None and time.time() < _jwks_expires:
            return _jwks_value
        domain = _auth_domain()
        if not domain:
            raise HTTPException(status_code=503, detail="Auth0 is not configured on the API.")
        try:
            response = requests.get(f"https://{domain}/.well-known/jwks.json", timeout=(3, 8))
            response.raise_for_status()
            _jwks_value = JsonWebKey.import_key_set(response.json())
            _jwks_expires = time.time() + 600
            return _jwks_value
        except (requests.RequestException, ValueError, JoseError):
            raise HTTPException(status_code=503, detail="Auth0 signing keys are unavailable.") from None


@lru_cache(maxsize=1)
def _database() -> Database | None:
    url, key = _env("SUPABASE_URL"), _env("SUPABASE_KEY")
    return Database(url, key) if url and key else None


@lru_cache(maxsize=16)
def _catalog(industry: str) -> Catalog:
    if industry not in ("All", *INDUSTRIES.keys()):
        raise HTTPException(status_code=400, detail="Unknown film industry.")
    tmdb_key = _env("TMDB_KEY")
    backup_key = _env("TMDB_KEY_2")
    catalog_module.set_backup_key(tmdb_key, backup_key)
    return Catalog(tmdb_key, industry, _env("GEMINI_API_KEY"), _env("XAI_API_KEY"))


class Identity(BaseModel):
    subject: str
    user_id: str
    email: str | None = None
    name: str | None = None


class LibraryUpdate(BaseModel):
    liked: dict[str, dict[str, Any]] = Field(default_factory=dict)
    watched: dict[str, dict[str, Any]] = Field(default_factory=dict)
    reminders: dict[str, dict[str, Any]] = Field(default_factory=dict)


class DescriptionSearch(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    industry: str = "All"


class FilterMetadataRequest(BaseModel):
    movie_ids: list[str] = Field(default_factory=list, max_length=100)


class AdminAction(BaseModel):
    action: str
    payload: dict[str, Any] = Field(default_factory=dict)


app = FastAPI(title="LEEP API", version="1.0.0")
origins = [origin.strip() for origin in _env("CORS_ORIGINS").split(",") if origin.strip()]
if not origins:
    origins = ["http://localhost:5173"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
_password_reset_lock = threading.Lock()
_password_reset_times: dict[str, float] = {}


def current_identity(authorization: str | None = Header(default=None)) -> Identity:
    audience = _env("AUTH0_AUDIENCE")
    issuer = _issuer()
    if not audience or not issuer or not _env("AUTH0_CLIENT_ID"):
        raise HTTPException(status_code=503, detail="Auth0 API settings are incomplete.")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    token = authorization[7:].strip()
    try:
        claims = _auth0_jwt.decode(token, _jwks())
    except JoseError:
        try:
            claims = _auth0_jwt.decode(token, _jwks(refresh=True))
        except JoseError:
            raise HTTPException(status_code=401, detail="Your session is invalid or expired.") from None
    try:
        claims.validate(leeway=30)
        claim_values = dict(claims)
    except (JoseError, ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Your session is invalid or expired.") from None
    token_audience = claim_values.get("aud", [])
    if isinstance(token_audience, str):
        token_audience = [token_audience]
    audience_matches = audience in token_audience
    issuer_matches = claim_values.get("iss") == issuer
    if not audience_matches or not issuer_matches:
        logger.warning(
            "Auth0 token rejected: audience_match=%s, issuer_match=%s",
            audience_matches,
            issuer_matches,
        )
        raise HTTPException(status_code=401, detail="Your session is not valid for this application.")
    client_id = _env("AUTH0_CLIENT_ID")
    authorized_party = claim_values.get("azp")
    if authorized_party and authorized_party != client_id:
        logger.warning("Auth0 token rejected: authorized_party_mismatch")
        raise HTTPException(status_code=401, detail="Your session is not valid for this application.")
    subject = claim_values.get("sub")
    if not subject or claim_values.get("email_verified") is False:
        raise HTTPException(status_code=401, detail="A verified account is required.")
    return Identity(
        subject=subject,
        user_id=hashlib.sha256(subject.encode()).hexdigest()[:16],
        email=claim_values.get("email"),
        name=claim_values.get("name"),
    )


def _require_admin(identity: Identity, db: Database | None) -> Database:
    if not db:
        raise HTTPException(status_code=503, detail="Supabase is required for administrator features.")
    try:
        db.sign_in(identity.user_id, identity.email, identity.name)
        if not db.is_admin(identity.user_id):
            raise HTTPException(status_code=403, detail="Only administrators can do this.")
    except PermissionError:
        raise HTTPException(status_code=403, detail="Only administrators can do this.") from None
    except RuntimeError:
        raise HTTPException(status_code=503, detail="The database is temporarily unavailable.") from None
    return db


def _register_user(identity: Identity, db: Database | None) -> str:
    if not db:
        return "user"
    try:
        return db.sign_in(identity.user_id, identity.email, identity.name)
    except RuntimeError:
        return "user"


def _saved_library(identity: Identity, db: Database | None) -> dict[str, dict[str, dict[str, Any]]]:
    empty = {name: {} for name in NAMES}
    if not db:
        return empty
    try:
        return db.load(identity.user_id)
    except RuntimeError:
        return empty


def _movie_id(movie_id: str) -> str:
    if not movie_id or len(movie_id) > 40 or not all(c.isalnum() or c in "_-" for c in movie_id):
        raise HTTPException(status_code=400, detail="Invalid movie ID.")
    return movie_id


def _public_movies(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [row for row in rows if isinstance(row, dict) and row.get("id") and row.get("title")]


def _record_search(db: Database | None, query: str, industry: str, mode: str, started: float,
                   cache_hit: bool, result_count: int, gemini_requests: int = 0,
                   tmdb_requests: int = 0, failed_requests: int = 0) -> None:
    if db:
        db.search_event({
            "query_hash": movie_search.query_hash(query, industry),
            "industry": industry,
            "mode": mode,
            "cache_hit": cache_hit,
            "success": True,
            "response_ms": int((time.perf_counter() - started) * 1000),
            "result_count": result_count,
            "gemini_requests": gemini_requests,
            "tmdb_requests": tmdb_requests,
            "failed_requests": failed_requests,
        })


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/me")
def me(identity: Identity = Depends(current_identity)):
    db = _database()
    role = "user"
    library = {name: {} for name in NAMES}
    storage_warning = None
    if db:
        try:
            role = db.sign_in(identity.user_id, identity.email, identity.name)
            library = db.load(identity.user_id)
        except RuntimeError:
            storage_warning = "Supabase is unavailable. Saved lists may not be current."
    return {
        "id": identity.user_id,
        "name": identity.name,
        "email": identity.email,
        "role": role,
        "storage_enabled": db is not None,
        "can_change_password": identity.subject.startswith("auth0|"),
        "storage_warning": storage_warning,
        "library": library,
        "industries": ["All", *INDUSTRIES.keys()],
    }


class PasswordResetRequest(BaseModel):
    id_token: str = Field(min_length=20, max_length=10000)


@app.post("/api/account/password-reset")
def password_reset(body: PasswordResetRequest, identity: Identity = Depends(current_identity)):
    audience = _env("AUTH0_CLIENT_ID")
    issuer = _issuer()
    try:
        claims = _auth0_jwt.decode(body.id_token, _jwks())
        claims.validate(leeway=30)
        values = dict(claims)
    except (JoseError, ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Your account profile could not be verified.") from None
    email = values.get("email")
    token_audience = values.get("aud", [])
    if isinstance(token_audience, str):
        token_audience = [token_audience]
    if (values.get("sub") != identity.subject or audience not in token_audience
            or values.get("iss") != issuer or values.get("email_verified") is not True
            or not email or not identity.subject.startswith("auth0|")):
        raise HTTPException(status_code=403, detail="Password reset is available only for verified email accounts.")
    now = time.time()
    with _password_reset_lock:
        last_sent = _password_reset_times.get(identity.user_id, 0)
        if now - last_sent < 60:
            raise HTTPException(status_code=429, detail="Wait a minute before requesting another password link.")
        _password_reset_times[identity.user_id] = now
    try:
        response = requests.post(
            f"https://{_auth_domain()}/dbconnections/change_password",
            json={
                "client_id": audience,
                "email": email,
                "connection": "Username-Password-Authentication",
            },
            timeout=(5, 10),
        )
        response.raise_for_status()
    except requests.RequestException:
        with _password_reset_lock:
            _password_reset_times.pop(identity.user_id, None)
        raise HTTPException(status_code=502, detail="The password reset email could not be sent.") from None
    return {"message": "Check your email for a link to change your password."}


@app.put("/api/me/library")
def update_library(body: LibraryUpdate, identity: Identity = Depends(current_identity)):
    db = _database()
    if not db:
        return {"saved": False, "library": body.model_dump()}
    _register_user(identity, db)
    try:
        before = db.load(identity.user_id)
        after = {name: dict(getattr(body, name)) for name in NAMES}
        for name in NAMES:
            if not isinstance(after[name], dict):
                raise HTTPException(status_code=422, detail="Invalid saved movie list.")
        merged = db.save(identity.user_id, before, after)
        return {"saved": True, "library": merged}
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Your saved movies could not be synchronized.") from None


@app.get("/api/home/{section}")
def home_section(
    section: str,
    industry: str = "All",
    genre: str = "All",
    collection: str = "World Cinema",
    limit: int = Query(default=30, ge=1, le=100),
    identity: Identity = Depends(current_identity),
):
    catalog = _catalog(industry)
    db = _database()
    try:
        if section == "trending":
            movies = catalog.trending(genre, limit // 20 + 2)[:limit]
        elif section == "upcoming":
            movies = catalog.upcoming(limit // 20 + 2)[:limit]
        elif section == "for-you":
            library = _saved_library(identity, db)
            liked, watched = list(library["liked"].values()), list(library["watched"].values())
            if not liked and not watched:
                movies = [{"movie": movie, "reason": ""} for movie in catalog.trending(pages=limit // 20 + 2)[:limit]]
            elif catalog.live:
                rows, note = personal_picks(catalog, liked or watched, limit, lambda _: None)
                seen = set(library["watched"])
                movies = [{"movie": movie, "reason": reason} for movie, reason in rows
                          if movie["id"] not in seen][:limit]
            else:
                movies = [{"movie": movie, "reason": reason}
                          for movie, reason in mixed_picks(catalog, liked, watched, limit)]
        elif section == "editors-choice":
            movies = store.editors_choice(db)
        elif section == "hidden-gems":
            movies = store.hidden_gems(db)
        elif section == "collection":
            if collection not in ("World Cinema", "Indian Cinema"):
                raise HTTPException(status_code=400, detail="Unknown collection.")
            if db:
                added, hidden = store.collection_changes(db, collection)
            else:
                added, hidden = [], set()
            merged = {movie["id"]: movie for movie in added}
            for movie in catalog.vault_list(collection, limit // 20 + 1):
                if movie["id"] not in hidden:
                    merged.setdefault(movie["id"], movie)
            movies = list(merged.values())[:limit]
        else:
            raise HTTPException(status_code=404, detail="Unknown homepage section.")
        if section in ("editors-choice", "hidden-gems"):
            result = []
            for row in movies[:limit]:
                reason = row.get("note", "")
                if section == "hidden-gems":
                    movie = row["movie"]
                    facts = movie.get("gem") or {}
                    details = []
                    if facts.get("imdb_rating") is not None:
                        votes = facts.get("imdb_votes")
                        details.append(
                            f"IMDb {facts['imdb_rating']:g}"
                            + (f" ({votes:,} votes)" if votes else "")
                        )
                    details.extend(value for value in (
                        movie.get("director"),
                        movie.get("country"),
                        gems.language_name(movie.get("lang")) if movie.get("lang") else None,
                    ) if value)
                    reason = " · ".join(details) or reason or "💎 Hidden Gem"
                result.append({
                    "movie": row["movie"],
                    "reason": reason,
                    "category": row.get("category"),
                    "categories": row.get("categories", []),
                })
        elif section == "for-you":
            result = movies
        else:
            result = [{"movie": movie, "reason": ""} for movie in movies]
        flat = _public_movies([row["movie"] for row in result])
        ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), flat, wait_for=0.25, db=db)
        rating_map = {movie["id"]: ratings.get(movie) for movie in flat}
        return {
            "items": [
                {**row, "rating": rating_map.get(row["movie"]["id"])}
                for row in result if row["movie"] in flat
            ],
            "industry": industry,
        }
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Movie data is temporarily unavailable.") from None


@app.get("/api/genres")
def genres(industry: str = "All", identity: Identity = Depends(current_identity)):
    try:
        return {"items": _catalog(industry).genres()}
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Genres are temporarily unavailable.") from None


@app.get("/api/search/title")
def title_search(
    q: str = Query(min_length=1, max_length=200),
    industry: str = "All",
    identity: Identity = Depends(current_identity),
):
    query = q.strip()
    if not query:
        return {"items": []}
    catalog, db = _catalog(industry), _database()
    started = time.perf_counter()
    hashed = movie_search.query_hash(query, industry)
    cached = db.search_cache_get(hashed, industry, "exact") if db else None
    try:
        rows = cached if cached is not None else catalog.search(query)
        if cached is None and db:
            db.search_cache_put(hashed, industry, "exact", rows)
        _record_search(db, query, industry, "exact", started, cached is not None, len(rows), tmdb_requests=0 if cached is not None else 1)
        ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), rows, wait_for=0.25, db=db)
        return {"items": rows}
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Title search is temporarily unavailable.") from None


@app.post("/api/search/description")
def description_search(body: DescriptionSearch, identity: Identity = Depends(current_identity)):
    query, industry = body.query.strip(), body.industry
    if not query:
        raise HTTPException(status_code=422, detail="Enter a description to search.")
    catalog, db = _catalog(industry), _database()
    started = time.perf_counter()
    hashed = movie_search.query_hash(query, industry)
    exact_cache = db.search_cache_get(hashed, industry, "exact") if db else None
    results = exact_cache
    cache_hit = exact_cache is not None
    mode, gemini_requests, tmdb_requests, failed_requests = "exact", 0, 0, 0
    reasons: dict[str, str] = {}
    caption = ""
    try:
        if results is None:
            titles = catalog.search(query)
            exact = [movie for movie in titles if movie["title"].casefold() == query.casefold()
                     or movie["title"].casefold().startswith(query.casefold())]
            if exact:
                results = exact[:40]
                if db:
                    db.search_cache_put(hashed, industry, "exact", results)
                caption = "Exact title and title-prefix matches."
                tmdb_requests += 1
        if results is None:
            try:
                people = search_people(catalog, query, lambda _: None)
            except RuntimeError:
                people = None
                failed_requests += 1
            if people and people[0]:
                results, reasons, note = people
                caption = f"Matched by name against cast and director credits. {note}".strip()
                tmdb_requests += 1
        if results is None:
            semantic_cache = db.search_cache_get(hashed, industry, "semantic") if db else None
            if semantic_cache is not None:
                semantic_rows, cache_hit = semantic_cache, True
            else:
                semantic_rows = []
                if db and catalog.gemini_key:
                    try:
                        semantic_rows, cache_hit = movie_search.semantic_search(
                            db, catalog.gemini_key, query, industry, 40
                        )
                        gemini_requests = 0 if cache_hit else 1
                    except RuntimeError:
                        failed_requests += 1
            app_ids = [row["app_id"] for row in semantic_rows]
            if app_ids:
                results = catalog.movies_from_app_ids(app_ids)
                caption = "Gemini semantic matches, ranked by stored movie embeddings."
                mode = "semantic"
                tmdb_requests += len(app_ids)
            if results is None:
                results = catalog.describe(query, lambda _: None)
                caption = ("Simple word matching over popular TMDB movies." if catalog.live
                           else "Simple word matching over sample movies.")
                mode = "fallback"

        matches = list(results[:6])
        selected = {movie["id"]: movie for movie in matches}
        if len(selected) < 6:
            try:
                for movie in catalog.describe(query, lambda _: None):
                    selected.setdefault(movie["id"], movie)
                    if len(selected) >= 6:
                        break
            except RuntimeError:
                pass
        if len(selected) < 6:
            try:
                for movie in catalog.trending():
                    selected.setdefault(movie["id"], movie)
                    if len(selected) >= 6:
                        break
            except RuntimeError:
                pass
        selected_movies = list(selected.values())[:6]
        for movie in selected_movies[len(matches):]:
            reasons[movie["id"]] = "Extra pick: not a close match"
        series = series_of(catalog, matches, {movie["id"] for movie in selected_movies}) if matches else []
        _record_search(db, query, industry, mode, started, cache_hit, len(selected_movies),
                       gemini_requests, tmdb_requests, failed_requests)
        ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), selected_movies, wait_for=0.25, db=db)
        return {
            "items": [{"movie": movie, "reason": reasons.get(movie["id"], "")} for movie in selected_movies],
            "caption": caption,
            "series": [{"movie": movie, "reason": note} for movie, note in series],
        }
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Description search is temporarily unavailable.") from None


@app.get("/api/actors")
def actors(
    q: str = Query(default="", max_length=200),
    industry: str = "All",
    identity: Identity = Depends(current_identity),
):
    try:
        return {"items": _catalog(industry).actors(q.strip())}
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Actor search is temporarily unavailable.") from None


@app.get("/api/actors/{actor_id}/movies")
def actor_movies(
    actor_id: str,
    name: str,
    image: str = "",
    industry: str = "All",
    limit: int = Query(default=30, ge=1, le=100),
    identity: Identity = Depends(current_identity),
):
    actor = {"id": _movie_id(actor_id), "name": name[:200], "image": image[:1000]}
    try:
        return {"items": _catalog(industry).movies_of(actor, limit // 20 + 2)[:limit]}
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Actor movies are temporarily unavailable.") from None


class RecommendationRequest(BaseModel):
    industry: str = "All"
    liked: dict[str, dict[str, Any]] | None = None
    watched: dict[str, dict[str, Any]] | None = None
    limit: int = Field(default=30, ge=1, le=60)


@app.post("/api/recommendations")
def recommendations(body: RecommendationRequest, identity: Identity = Depends(current_identity)):
    catalog = _catalog(body.industry)
    db = _database()
    library = ({name: {} for name in NAMES} if body.liked is not None and body.watched is not None
               else _saved_library(identity, db))
    liked = list(body.liked.values()) if body.liked is not None else list(library["liked"].values())
    watched = list(body.watched.values()) if body.watched is not None else list(library["watched"].values())
    try:
        if not liked and not watched:
            items = [{"movie": movie, "reason": ""} for movie in catalog.trending(pages=body.limit // 20 + 2)[:body.limit]]
            return {"items": items, "note": "Popular movies until you save a few favourites."}
        if catalog.live:
            rows, note = personal_picks(catalog, liked or watched, body.limit, lambda _: None)
        else:
            rows, note = mixed_picks(catalog, liked, watched, body.limit), ""
        seen = {movie["id"] for movie in watched}
        return {"items": [{"movie": movie, "reason": reason} for movie, reason in rows
                          if movie["id"] not in seen][:body.limit], "note": note}
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Recommendations are temporarily unavailable.") from None


@app.get("/api/movies/{movie_id}/details")
def movie_details(movie_id: str, industry: str = "All", identity: Identity = Depends(current_identity)):
    movie_id = _movie_id(movie_id)
    catalog = _catalog(industry)
    db = _database()
    movie: dict[str, Any] | None = None
    if db:
        for collection in ("liked", "watched", "reminders"):
            saved = _saved_library(identity, db)[collection].get(movie_id)
            if saved:
                movie = saved
                break
    if not movie:
        matches = catalog.movies_from_app_ids([movie_id])
        if matches:
            movie = matches[0]
    if not movie:
        movie = next((item for item in MOVIES + UPCOMING if item["id"] == movie_id), None)
    if not movie and movie_id.startswith("t") and movie_id[1:].isdigit():
        try:
            movie = catalog.movies_from_app_ids([movie_id])[0]
        except (IndexError, RuntimeError):
            movie = None
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    try:
        extras = catalog.extras(movie)
    except RuntimeError:
        extras = None
    try:
        trailer = catalog.trailer(movie) if catalog.live and movie_id.startswith("t") else None
    except RuntimeError:
        trailer = None
    try:
        similar = catalog.similar(movie)
    except RuntimeError:
        similar = []
    rating = None
    try:
        rating = omdb.for_movie(catalog, db, _env("OMDB_API_KEY"), movie)
    except RuntimeError:
        pass
    try:
        editor_ids = {row["movie"]["id"] for row in store.editors_choice(db)}
        gem_ids = {row["movie"]["id"] for row in store.hidden_gems(db)}
        movie["badges"] = {
            "editors_choice": movie_id in editor_ids,
            "hidden_gem": movie_id in gem_ids,
        }
    except (RuntimeError, KeyError, TypeError):
        movie["badges"] = {"editors_choice": False, "hidden_gem": False}
    return {"movie": movie, "extras": extras, "trailer": trailer, "similar": similar, "ratings": rating}


@app.get("/api/movies/{movie_id}/score")
def movie_score(movie_id: str, identity: Identity = Depends(current_identity)):
    """Return one precomputed score row; never fetch reviews or run scoring here."""
    movie_id = _movie_id(movie_id)
    db = _database()
    if not db:
        return {"score": None}
    try:
        result = store.score_for_movie(db, movie_id)
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Stored movie scores are temporarily unavailable.") from None
    return {"score": result}


@app.post("/api/movies/filter-metadata")
def movie_filter_metadata(
    body: FilterMetadataRequest,
    identity: Identity = Depends(current_identity),
):
    """Fetch optional stored filter data once for a bounded set of loaded movies."""
    db = _database()
    if not db:
        return {"items": {}}
    movie_ids = list(dict.fromkeys(_movie_id(movie_id) for movie_id in body.movie_ids))
    if not movie_ids:
        return {"items": {}}
    try:
        return {"items": store.discovery_filter_metadata(db, movie_ids)}
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Movie filter data is temporarily unavailable.") from None


@app.get("/api/admin/{section}")
def admin_read(
    section: str,
    q: str = "",
    collection: str = "World Cinema",
    identity: Identity = Depends(current_identity),
):
    db = _require_admin(identity, _database())
    try:
        if section == "statistics":
            return db.stats(identity.user_id)
        if section == "editors-choice":
            return {"items": db.picks_list(identity.user_id), "categories": [
                "Editor's Pick", "Movie of the Week", "Underrated Recommendation", "Must-Watch Cinema",
                "World Cinema Spotlight", "Indian Cinema Spotlight", "Director's Recommendation", "Personal Favourite",
            ]}
        if section == "hidden-gems":
            return {
                "items": db.gems_list(identity.user_id),
                "thresholds": gems.thresholds(db),
                "refresh": db.setting_get(gems.STATE_KEY) or {},
                "categories": list(gems.CATEGORIES),
            }
        if section == "collections":
            if collection not in ("World Cinema", "Indian Cinema"):
                raise HTTPException(status_code=400, detail="Unknown collection.")
            return {"items": db.collection_list(identity.user_id, collection),
                    "automatic": _catalog("All").vault_list(collection, 2)}
        if section == "movies":
            return {"items": db.movies_list(identity.user_id, q)}
        if section == "scores":
            return {
                "items": db.scores_list(identity.user_id),
                "parameters": [
                    {"name": name, "label": label, "weight": weight}
                    for name, label, weight in scoring.PARAMETERS
                ],
                "bands": [
                    {"min": minimum, "label": label}
                    for minimum, label in scoring.BANDS
                ],
            }
        raise HTTPException(status_code=404, detail="Unknown admin section.")
    except PermissionError:
        raise HTTPException(status_code=403, detail="Only administrators can do this.") from None
    except RuntimeError:
        raise HTTPException(status_code=503, detail="The administrator data could not be loaded.") from None


@app.get("/api/admin-access")
def admin_access(identity: Identity = Depends(current_identity)):
    _require_admin(identity, _database())
    return {"role": "admin"}


@app.post("/api/admin/actions")
def admin_action(body: AdminAction, identity: Identity = Depends(current_identity)):
    db = _require_admin(identity, _database())
    payload = body.payload
    try:
        action = body.action
        if action == "save-editor-choice":
            db.save_pick(identity.user_id, payload["movie"], payload["fields"])
        elif action == "update-editor-choice":
            db.update_pick(identity.user_id, int(payload["id"]), **payload["fields"])
        elif action == "delete-editor-choice":
            db.delete_pick(identity.user_id, int(payload["id"]))
        elif action == "update-gem":
            db.gem_update(identity.user_id, int(payload["movie_id"]), **payload["fields"])
        elif action == "save-gem-thresholds":
            values = payload["thresholds"]
            if set(values) != set(gems.DEFAULTS):
                raise ValueError("Invalid Hidden Gems thresholds.")
            for key in gems.DEFAULTS:
                value = values[key]
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise ValueError("Hidden Gems thresholds must be numbers.")
                if key.endswith("rating") and not 0 <= value <= 10:
                    raise ValueError("Ratings must be between 0 and 10.")
                if key.endswith("votes") and (value < 0 or int(value) != value):
                    raise ValueError("Vote thresholds must be non-negative whole numbers.")
                if key == "candidates" and (value < 5 or value > 200 or int(value) != value):
                    raise ValueError("Candidate count must be between 5 and 200.")
            db.admin_setting(identity.user_id, gems.SETTINGS_KEY, values)
        elif action == "refresh-gems":
            added, message = gems.refresh(db, _env("TMDB_KEY"), _env("OMDB_API_KEY"))
            store.clear()
            return {"added": added, "message": message}
        elif action == "set-collection":
            db.collection_set(identity.user_id, payload["collection"], payload["movie"],
                              payload["action"], int(payload.get("position", 0)))
        elif action == "move-collection-item":
            db.collection_move(identity.user_id, int(payload["id"]), int(payload["position"]))
        elif action == "remove-collection-item":
            db.collection_remove(identity.user_id, int(payload["id"]))
        elif action == "publish-movie":
            if not isinstance(payload["published"], bool):
                raise ValueError("Published must be true or false.")
            db.movie_publish(identity.user_id, int(payload["id"]), payload["published"])
        elif action == "save-score":
            movie = payload["movie"]
            if not isinstance(movie, dict) or not movie.get("id") or not movie.get("title"):
                raise ValueError("Valid movie details are required.")
            values = scoring.validate(payload["values"])
            explanation = str(payload.get("explanation") or "").strip()[:2000]
            provisional = payload.get("audience_provisional", False)
            published = payload.get("is_published", False)
            if not isinstance(provisional, bool) or not isinstance(published, bool):
                raise ValueError("Provisional and published flags must be booleans.")
            db.save_score(identity.user_id, movie, values, explanation, provisional, published)
        elif action == "delete-score":
            db.delete_score(identity.user_id, int(payload["movie_id"]))
        else:
            raise HTTPException(status_code=400, detail="Unknown administrator action.")
        store.clear()
        return {"ok": True}
    except HTTPException:
        raise
    except PermissionError:
        raise HTTPException(status_code=403, detail="Only administrators can do this.") from None
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Invalid administrator action data.") from None
    except RuntimeError:
        raise HTTPException(status_code=503, detail="The administrator action could not be completed.") from None
