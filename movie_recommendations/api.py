"""HTTP API used by the React frontend. All provider credentials stay server-side."""
from __future__ import annotations

import hashlib
import hmac
import html
import logging
import os
import smtplib
import threading
import time
from datetime import date, datetime
from email.message import EmailMessage
from functools import lru_cache
import re
from typing import Any
from urllib.parse import urlparse

import requests
from authlib.jose import JsonWebKey, JsonWebToken
from authlib.jose.errors import JoseError
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import catalog as catalog_module
import gems
import homepage_snapshot
import search as movie_search
import series as series_module
import omdb
import ratings
import scores as scoring
import store
import wrapped as wrapped_module
from catalog import ALL_INDUSTRIES, INDUSTRIES, Catalog, mixed_picks, normalize_industry
from db import NAMES, Database, DatabaseError
from discovery import personal_picks, search_people, series_of
from http_client import DEFAULT_TIMEOUT, request_with_retry
from sample_data import MOVIES, UPCOMING


logger = logging.getLogger(__name__)


def _env(name: str) -> str:
    return os.environ.get(name, "").strip()


def _supabase_url() -> str:
    return _env("SUPABASE_URL").rstrip("/")


def _supabase_issuer() -> str:
    base = _supabase_url()
    return f"{base}/auth/v1" if base else ""


_jwks_lock = threading.Lock()
_jwks_value = None
_jwks_expires = 0.0
_supabase_jwt = JsonWebToken(["HS256", "RS256", "ES256"])


def _supabase_jwks(refresh: bool = False):
    global _jwks_value, _jwks_expires
    with _jwks_lock:
        if not refresh and _jwks_value is not None and time.time() < _jwks_expires:
            return _jwks_value
        base = _supabase_url()
        if not base:
            raise HTTPException(status_code=503, detail="Supabase Auth is not configured on the API.")
        try:
            response = requests.get(f"{base}/auth/v1/.well-known/jwks.json", timeout=(3, 8))
            response.raise_for_status()
            _jwks_value = JsonWebKey.import_key_set(response.json())
            _jwks_expires = time.time() + 600
            return _jwks_value
        except (requests.RequestException, ValueError, JoseError):
            raise HTTPException(status_code=503, detail="Supabase signing keys are unavailable.") from None


def _sanitize_avatar_url(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        parsed = urlparse(raw.strip())
        if parsed.scheme != "https":
            return None
        host = (parsed.hostname or "").lower()
        if host == "lh3.googleusercontent.com":
            return parsed.geturl()
        supa = _supabase_url()
        if supa and host == (urlparse(supa).hostname or "").lower():
            return parsed.geturl()
    except ValueError:
        return None
    return None


@lru_cache(maxsize=1)
def _database() -> Database | None:
    url, key = _env("SUPABASE_URL"), _env("SUPABASE_KEY")
    return Database(url, key) if url and key else None


def _catalog(industry: str, preferred_industries: tuple[str, ...] | list[str] | None = None) -> Catalog:
    norm = normalize_industry(industry)
    if norm not in ("All", *ALL_INDUSTRIES):
        raise HTTPException(status_code=400, detail="Unknown film industry.")
    tmdb_key = _env("TMDB_KEY")
    backup_key = _env("TMDB_KEY_2")
    catalog_module.set_backup_key(tmdb_key, backup_key)
    return Catalog(
        tmdb_key,
        norm,
        _env("GEMINI_API_KEY"),
        _env("XAI_API_KEY"),
        preferred_industries=preferred_industries,
    )


def _catalog_for_identity(industry: str, identity: Identity | None = None, db: Database | None = None) -> Catalog:
    norm = normalize_industry(industry)
    preferred: list[str] | None = None
    if norm == "All" and identity and db:
        try:
            prof = db.get_profile(identity.user_id)
            if prof and prof.get("preferred_industries"):
                preferred = [normalize_industry(i) for i in prof["preferred_industries"] if normalize_industry(i) in ALL_INDUSTRIES]
        except RuntimeError:
            preferred = None
    return _catalog(norm, preferred_industries=preferred)


_USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,20}$")
_USERNAME_RATE_LOCK = threading.Lock()
_USERNAME_RATE_WINDOWS: dict[str, list[float]] = {}
_DESC_RATE_LOCK = threading.Lock()
_DESC_RATE_WINDOWS: dict[str, list[float]] = {}
_BUG_RATE_LOCK = threading.Lock()
_BUG_USER_WINDOWS: dict[str, list[float]] = {}
_BUG_GLOBAL_DAY: list[float] = []
_FILTER_CACHE_LOCK = threading.Lock()
_FILTER_CACHE: dict[tuple[Any, ...], tuple[float, dict[str, Any]]] = {}
FILTER_CACHE_TTL = 900
MAX_FILTER_PAGES = 5


def _validate_full_name(value: str) -> str:
    cleaned = " ".join(str(value or "").split())
    if not 2 <= len(cleaned) <= 60:
        raise HTTPException(status_code=422, detail="Full name must be between 2 and 60 characters.")
    return cleaned


def _validate_username(value: str) -> str:
    cleaned = str(value or "").strip()
    if not _USERNAME_RE.match(cleaned):
        raise HTTPException(
            status_code=422,
            detail="Username must be 3–20 characters using only letters, numbers, and underscores.",
        )
    return cleaned


def _validate_dob(value: str) -> str:
    raw = str(value or "").strip()
    try:
        parsed = date.fromisoformat(raw)
    except ValueError:
        raise HTTPException(status_code=422, detail="Enter a valid date of birth.") from None
    today = date.today()
    if parsed >= today or parsed < date(1900, 1, 1):
        raise HTTPException(status_code=422, detail="Date of birth must be a valid past date.")
    age = today.year - parsed.year - ((today.month, today.day) < (parsed.month, parsed.day))
    if age < 13:
        raise HTTPException(status_code=422, detail="You must be at least 13 years old to use LEEP.")
    return parsed.isoformat()


def _validate_industries(values: list[str], allow_empty: bool = False) -> list[str]:
    unique = []
    for item in values:
        norm = normalize_industry(item)
        if norm not in ALL_INDUSTRIES:
            raise HTTPException(status_code=422, detail="One or more selected movie industries are not valid.")
        if norm not in unique:
            unique.append(norm)
    if not unique and not allow_empty:
        raise HTTPException(status_code=422, detail="Select at least one preferred movie industry.")
    return unique


def _validate_default_industry(value: str, preferred: list[str] | None = None) -> str:
    cleaned = normalize_industry(value)
    if cleaned != "All" and cleaned not in ALL_INDUSTRIES:
        raise HTTPException(status_code=422, detail="Default industry is not valid.")
    if preferred and cleaned != "All" and cleaned not in preferred:
        raise HTTPException(status_code=422, detail="Default industry must be All or one of your preferred industries.")
    return cleaned


def _normalized_genre(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def _matches_filters(
    movie: dict[str, Any],
    rating_info: dict[str, Any] | None,
    metadata: dict[str, Any],
    selected_genres: list[str],
    era: str,
    year: int | None,
    language: str,
    country: str,
    release_month: str,
    min_imdb: float | None,
    min_leep: float | None,
    hidden_gems_only: bool,
    sort_by: str,
    skip_biography_genre_check: bool = False,
) -> bool:
    if selected_genres:
        movie_genres = [_normalized_genre(g) for g in (movie.get("genres") or [])]
        genres_to_check = [
            g for g in selected_genres
            if not (skip_biography_genre_check and g in ("biography", "biographical"))
        ]
        if genres_to_check and not all(
            g in movie_genres
            or (g == "scifi" and "sciencefiction" in movie_genres)
            or (g in ("biography", "biographical") and ("biography" in movie_genres or "biographical" in movie_genres))
            for g in genres_to_check
        ):
            return False
    if country and movie.get("country") != country:
        return False
    if language and movie.get("lang") != language:
        return False
    if year is not None and movie.get("year") != year:
        return False
    imdb = (rating_info or {}).get("rating") or movie.get("imdb_rating") or (movie.get("gem") or {}).get("imdb_rating")
    if min_imdb is not None and (imdb is None or float(imdb) < min_imdb):
        return False
    leep = metadata.get("leep_score")
    if min_leep is not None and (leep is None or float(leep) < min_leep):
        return False
    if hidden_gems_only and not metadata.get("hidden_gem"):
        return False
    current_year = date.today().year
    if era == "recent" and (not movie.get("year") or movie["year"] < current_year - 5):
        return False
    if era == "classic" and (not movie.get("year") or movie["year"] > current_year - 25):
        return False
    if era == "2010s" and (not movie.get("year") or not (2010 <= movie["year"] <= 2019)):
        return False
    if sort_by == "masterpieces" and (
        leep is None
        or float(leep) < 95
        or metadata.get("leep_status", "Verified") != "Verified"
    ):
        return False
    if sort_by in ("leep-high", "leep-low") and leep is None:
        return False
    if release_month and release_month != "All months":
        raw_date = movie.get("date")
        if raw_date:
            try:
                month_label = datetime.strptime(raw_date[:10], "%Y-%m-%d").strftime("%B %Y")
            except ValueError:
                month_label = "Unconfirmed"
        else:
            month_label = "Unconfirmed"
        if month_label != release_month:
            return False
    return True


def _sort_movie_items(items: list[dict[str, Any]], metadata_map: dict[str, dict[str, Any]], sort_by: str) -> list[dict[str, Any]]:
    if sort_by in ("default", "masterpieces", ""):
        return items
    descending = sort_by in ("newest", "reviews-high", "imdb-high", "leep-high")

    def key_fn(item: dict[str, Any]):
        movie = item["movie"]
        meta = metadata_map.get(movie["id"], {})
        if sort_by in ("newest", "oldest"):
            raw_date = movie.get("date")
            if raw_date:
                value = raw_date
            elif movie.get("year"):
                value = f"{movie['year']:04d}-01-01"
            else:
                value = None
        elif sort_by in ("reviews-high", "reviews-low"):
            rc = meta.get("review_count")
            value = rc if rc is not None else movie.get("votes")
        elif sort_by in ("imdb-high", "imdb-low"):
            value = (item.get("rating") or {}).get("rating") or movie.get("imdb_rating") or (movie.get("gem") or {}).get("imdb_rating")
        elif sort_by in ("leep-high", "leep-low"):
            value = meta.get("leep_score")
        else:
            value = None
        return (value is None, value)

    # Sort missing values last regardless of sort direction.
    present = [item for item in items if key_fn(item)[0] is False]
    missing = [item for item in items if key_fn(item)[0] is True]
    present.sort(key=lambda item: key_fn(item)[1], reverse=descending)
    return present + missing


class Identity(BaseModel):
    subject: str
    user_id: str
    email: str | None = None
    name: str | None = None
    avatar_url: str | None = None
    provider: str = "email"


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


class ProfileRequest(BaseModel):
    full_name: str
    username: str
    date_of_birth: str
    preferred_industries: list[str] | None = None
    default_industry: str | None = None
    avatar_url: str | None = None


class PreferencesRequest(BaseModel):
    preferred_industries: list[str] | None = None
    default_industry: str = "All"
    avatar_url: str | None = None


class BugReportRequest(BaseModel):
    title: str = Field(min_length=5, max_length=100)
    description: str = Field(min_length=20, max_length=2000)
    category: str = "Other"
    page_url: str = ""
    user_agent: str = ""
    screen_size: str = ""
    screenshot_data: str | None = None


app = FastAPI(title="LEEP API", version="1.0.0")
origins = [origin.strip() for origin in _env("CORS_ORIGINS").split(",") if origin.strip()]
if not origins:
    origins = ["http://localhost:5173"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.api_route("/api/health", methods=["GET", "HEAD"])
@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {"status": "ok"}


def _is_deep_health_authorized(authorization: str | None, health_secret: str | None) -> bool:
    expected_secret = _env("HEALTH_CHECK_SECRET")
    if expected_secret and health_secret and hmac.compare_digest(health_secret.strip(), expected_secret):
        return True
    if not authorization or not authorization.startswith("Bearer "):
        return False
    try:
        identity = current_identity(authorization)
    except HTTPException:
        return False
    owner_emails = {
        e.strip().lower()
        for e in (_env("OWNER_EMAIL") + "," + _env("ADMIN_EMAILS")).split(",")
        if e.strip()
    }
    if identity.email and identity.email.lower() in owner_emails:
        return True
    db = _database()
    if db:
        try:
            role = db.sign_in(identity.user_id, identity.email, identity.name)
            return role == "admin"
        except RuntimeError:
            return False
    return False


@app.get("/api/health/deep")
def health_deep(
    authorization: str | None = Header(default=None),
    x_health_secret: str | None = Header(default=None, alias="X-Health-Secret"),
):
    if not _is_deep_health_authorized(authorization, x_health_secret):
        raise HTTPException(status_code=403, detail="Forbidden.")

    checks: dict[str, dict[str, Any]] = {}

    tmdb_key = _env("TMDB_KEY")
    if not tmdb_key:
        checks["tmdb"] = {"status": "unconfigured", "reachable": False}
    else:
        headers = {"Authorization": f"Bearer {tmdb_key}"} if tmdb_key.startswith("eyJ") else {}
        params = {} if tmdb_key.startswith("eyJ") else {"api_key": tmdb_key}
        started = time.monotonic()
        try:
            resp = request_with_retry(
                "TMDB",
                "GET",
                catalog_module.TMDB_BASE_URL + "/configuration",
                endpoint="/configuration",
                params=params,
                headers=headers,
                timeout=DEFAULT_TIMEOUT,
                retries=0,
            )
            checks["tmdb"] = {
                "status": "ok" if resp.ok else "error",
                "reachable": resp.ok,
                "http_status": resp.status_code,
                "duration_ms": int((time.monotonic() - started) * 1000),
            }
        except requests.RequestException as exc:
            checks["tmdb"] = {
                "status": "unreachable",
                "reachable": False,
                "error_type": type(exc).__name__,
                "duration_ms": int((time.monotonic() - started) * 1000),
            }

    supabase_url = _env("SUPABASE_URL").rstrip("/").removesuffix("/rest/v1")
    supabase_key = _env("SUPABASE_KEY")
    if not supabase_url or not supabase_key:
        checks["supabase"] = {"status": "unconfigured", "reachable": False}
    else:
        headers = {"apikey": supabase_key}
        if supabase_key.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {supabase_key}"
        started = time.monotonic()
        try:
            resp = request_with_retry(
                "Supabase",
                "GET",
                f"{supabase_url}/rest/v1/",
                endpoint="GET /rest/v1/",
                headers=headers,
                timeout=DEFAULT_TIMEOUT,
                retries=0,
            )
            checks["supabase"] = {
                "status": "ok" if resp.ok else "error",
                "reachable": resp.ok,
                "http_status": resp.status_code,
                "duration_ms": int((time.monotonic() - started) * 1000),
            }
        except requests.RequestException as exc:
            checks["supabase"] = {
                "status": "unreachable",
                "reachable": False,
                "error_type": type(exc).__name__,
                "duration_ms": int((time.monotonic() - started) * 1000),
            }

    all_ok = all(item.get("status") == "ok" for item in checks.values())
    return {"status": "ok" if all_ok else "degraded", "checks": checks}


@app.get("/api/homepage/version")
def homepage_version():
    return homepage_snapshot.get_version_info(_database())


@app.get("/api/homepage/snapshot")
def homepage_snapshot_endpoint():
    try:
        return homepage_snapshot.get_or_create_snapshot(_database(), _catalog, _public_movies)
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Homepage snapshot is temporarily unavailable.") from None


@app.on_event("startup")
def _start_homepage_scheduler():
    homepage_snapshot.start_scheduler(_database, _catalog, _public_movies)


def current_identity(authorization: str | None = Header(default=None)) -> Identity:
    issuer = _supabase_issuer()
    if not issuer:
        raise HTTPException(status_code=503, detail="Supabase Auth is not configured on the API.")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    token = authorization[7:].strip()
    jwt_secret = _env("SUPABASE_JWT_SECRET")

    def _decode_token(refresh_jwks: bool = False):
        if jwt_secret:
            try:
                return _supabase_jwt.decode(token, jwt_secret)
            except JoseError:
                pass
        return _supabase_jwt.decode(token, _supabase_jwks(refresh=refresh_jwks))

    try:
        claims = _decode_token(refresh_jwks=False)
    except JoseError:
        try:
            claims = _decode_token(refresh_jwks=True)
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
    if "authenticated" not in token_audience or claim_values.get("iss") != issuer:
        logger.warning("Supabase token rejected: aud/iss mismatch")
        raise HTTPException(status_code=401, detail="Your session is not valid for this application.")

    subject = str(claim_values.get("sub") or "").strip()
    if not subject:
        raise HTTPException(status_code=401, detail="A verified account is required.")
    user_meta = claim_values.get("user_metadata") or {}
    if not isinstance(user_meta, dict):
        user_meta = {}
    app_meta = claim_values.get("app_metadata") or {}
    if not isinstance(app_meta, dict):
        app_meta = {}
    provider = str(app_meta.get("provider") or "email").strip().lower() or "email"
    name = user_meta.get("full_name") or user_meta.get("name") or claim_values.get("name")
    avatar = _sanitize_avatar_url(user_meta.get("avatar_url") or user_meta.get("picture"))
    return Identity(
        subject=subject,
        user_id=subject,
        email=claim_values.get("email"),
        name=name,
        avatar_url=avatar,
        provider=provider,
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
    return [
        series_module.tag_movie_media_type(row)
        for row in rows
        if isinstance(row, dict) and row.get("id") and row.get("title")
    ]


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


@app.get("/api/me")
def me(identity: Identity = Depends(current_identity)):
    db = _database()
    role = "user"
    library = {name: {} for name in NAMES}
    profile = None
    profile_schema_ready = True
    storage_warning = None
    if db:
        try:
            role = db.sign_in(identity.user_id, identity.email, identity.name)
            library = db.load(identity.user_id)
            try:
                profile = db.get_profile(identity.user_id)
            except RuntimeError:
                profile_schema_ready = False
        except RuntimeError:
            storage_warning = "Supabase is unavailable. Saved lists may not be current."
    preferred_list = [i for i in (profile or {}).get("preferred_industries", []) if normalize_industry(i) in ALL_INDUSTRIES]
    return {
        "id": identity.user_id,
        "name": identity.name,
        "email": identity.email,
        "avatar_url": _sanitize_avatar_url(profile.get("avatar_url") if profile else None) or identity.avatar_url,
        "role": role,
        "storage_enabled": db is not None,
        "can_change_password": identity.provider != "google",
        "storage_warning": storage_warning,
        "profile": profile,
        "profile_schema_ready": profile_schema_ready,
        "library": library,
        "industries": ["All", *preferred_list] if preferred_list else ["All", *ALL_INDUSTRIES],
    }


@app.get("/api/username-available")
def username_available(request: Request = None, u: str = Query(default="", max_length=40), identity: Identity | None = None):
    rate_key = (
        identity.user_id
        if identity is not None
        else (request.client.host if request and request.client else "anonymous")
    )
    now = time.time()
    with _USERNAME_RATE_LOCK:
        recent = [ts for ts in _USERNAME_RATE_WINDOWS.get(rate_key, []) if now - ts < 60]
        if len(recent) >= 30:
            raise HTTPException(status_code=429, detail="Too many username checks. Please wait a moment.")
        recent.append(now)
        _USERNAME_RATE_WINDOWS[rate_key] = recent

    cleaned = u.strip()
    if not _USERNAME_RE.match(cleaned):
        return {
            "available": False,
            "valid": False,
            "reason": "Use 3–20 characters: letters, numbers, and underscores only.",
        }
    db = _database()
    if not db:
        return {"available": True, "valid": True}
    try:
        available = db.username_available(cleaned)
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Unable to check username availability right now.") from None
    return {
        "available": available,
        "valid": True,
        **({} if available else {"reason": "That username is already taken."}),
    }


@app.post("/api/profile")
def upsert_profile(body: ProfileRequest, identity: Identity = Depends(current_identity)):
    full_name = _validate_full_name(body.full_name)
    username = _validate_username(body.username)
    dob = _validate_dob(body.date_of_birth)
    preferred = _validate_industries(body.preferred_industries, allow_empty=True) if body.preferred_industries is not None else None
    default_ind = _validate_default_industry(body.default_industry, preferred) if body.default_industry is not None else None
    avatar_url = _sanitize_avatar_url(body.avatar_url) or identity.avatar_url
    db = _database()
    if not db:
        raise HTTPException(status_code=503, detail="Profile storage is not configured.")
    try:
        profile = db.save_profile(
            identity.user_id,
            identity.email,
            full_name,
            username,
            dob,
            preferred_industries=preferred,
            default_industry=default_ind,
            avatar_url=avatar_url,
        )
        return {"profile": profile}
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from None
    except DatabaseError as error:
        logger.error(
            "POST /api/profile failed: %s: %s (status=%s code=%s details=%s hint=%s)",
            type(error).__name__, error, error.status_code, error.code, error.details, error.hint,
        )
        if error.status_code == 404 or error.code in ("42P01", "PGRST205", "42703", "PGRST204"):
            raise HTTPException(
                status_code=503,
                detail="Profile database schema is missing. Run migration_profiles_preferences.sql (and migration_profiles.sql) in Supabase SQL Editor.",
            ) from None
        if error.code == "23514":
            raise HTTPException(status_code=422, detail=f"Profile validation failed: {error.details or error}") from None
        raise HTTPException(
            status_code=503,
            detail=f"Your profile could not be saved: {error} ({error.code or error.status_code or 'database error'}).",
        ) from None
    except RuntimeError as error:
        logger.error("POST /api/profile failed: %s: %s", type(error).__name__, error)
        raise HTTPException(status_code=503, detail="Your profile could not be saved right now.") from None


@app.put("/api/preferences")
def update_preferences(body: PreferencesRequest, identity: Identity = Depends(current_identity)):
    db = _database()
    if not db:
        return {"profile": None}
    try:
        existing = db.get_profile(identity.user_id)
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Your preferences could not be saved right now.") from None
    preferred = (
        _validate_industries(body.preferred_industries)
        if body.preferred_industries is not None
        else None
    )
    allowed_for_default = preferred if preferred is not None else (existing.get("preferred_industries") if existing else None)
    default_ind = _validate_default_industry(body.default_industry, allowed_for_default if body.preferred_industries is not None else None)
    avatar_url = _sanitize_avatar_url(body.avatar_url)
    try:
        profile = db.save_preferences(
            identity.user_id,
            preferred_industries=preferred,
            default_industry=default_ind,
            avatar_url=avatar_url,
        )
        return {"profile": profile}
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Your preferences could not be saved right now.") from None


def _send_bug_report_email(report: dict[str, Any]) -> bool:
    to_addr = _env("BUG_REPORT_TO")
    resend_key = _env("RESEND_API_KEY")
    if not to_addr or not resend_key:
        return False
    from_addr = _env("BUG_REPORT_FROM") or "onboarding@resend.dev"
    subject = f"[LEEP bug] {report['title']}"
    display_name = str(report.get("display_name") or "LEEP member")
    username = str(report.get("username") or "unknown")
    reported_at = str(report.get("reported_at") or report.get("created_at") or datetime.utcnow().isoformat() + "Z")
    body_html = (
        f"<h2>LEEP Bug Report #{html.escape(str(report.get('id', '')))}</h2>"
        f"<p><strong>Category:</strong> {html.escape(str(report.get('category') or 'Other'))}</p>"
        f"<p><strong>Title:</strong> {html.escape(str(report.get('title') or ''))}</p>"
        f"<p><strong>Description:</strong><br/>{html.escape(str(report.get('description') or '')).replace(chr(10), '<br/>')}</p>"
        f"<p><strong>User:</strong> {html.escape(display_name)} (@{html.escape(username)})<br/>"
        f"<strong>Time:</strong> {html.escape(reported_at)}<br/>"
        f"<strong>Page:</strong> {html.escape(str(report.get('page_url') or ''))}<br/>"
        f"<strong>Screen:</strong> {html.escape(str(report.get('screen_size') or ''))}<br/>"
        f"<strong>Browser:</strong> {html.escape(str(report.get('user_agent') or ''))}</p>"
    )
    try:
        resp = requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json={"from": from_addr, "to": [to_addr], "subject": subject, "html": body_html},
            timeout=(4, 10),
        )
        return resp.ok
    except requests.RequestException:
        return False


@app.post("/api/bug-report")
def submit_bug_report(body: BugReportRequest, identity: Identity = Depends(current_identity)):
    title = " ".join(body.title.split())
    description = body.description.strip()
    if not 5 <= len(title) <= 100:
        raise HTTPException(status_code=422, detail="Title must be between 5 and 100 characters.")
    if not 20 <= len(description) <= 2000:
        raise HTTPException(status_code=422, detail="Description must be between 20 and 2000 characters.")
    category = body.category if body.category in ("UI", "Search", "Login", "Movies", "Other") else "Other"
    screenshot_ref = None
    if body.screenshot_data:
        if not body.screenshot_data.startswith(("data:image/png;base64,", "data:image/jpeg;base64,")):
            raise HTTPException(status_code=422, detail="Screenshot must be a PNG or JPG image.")
        if len(body.screenshot_data) > 2_800_000:
            raise HTTPException(status_code=422, detail="Screenshot must be 2 MB or smaller.")
        screenshot_ref = "attached-inline-image"

    now = time.time()
    with _BUG_RATE_LOCK:
        user_times = [ts for ts in _BUG_USER_WINDOWS.get(identity.user_id, []) if now - ts < 3600]
        if len(user_times) >= 3:
            raise HTTPException(status_code=429, detail="You can submit up to 3 bug reports per hour.")
        day_times = [ts for ts in _BUG_GLOBAL_DAY if now - ts < 86400]
        if len(day_times) >= 20:
            raise HTTPException(status_code=429, detail="Daily bug report limit reached. Please try again tomorrow.")
        user_times.append(now)
        day_times.append(now)
        _BUG_USER_WINDOWS[identity.user_id] = user_times
        _BUG_GLOBAL_DAY[:] = day_times

    db = _database()
    report_row = {
        "user_id": identity.user_id,
        "title": title,
        "description": description,
        "category": category,
        "page_url": body.page_url[:300],
        "user_agent": body.user_agent[:240],
        "screen_size": body.screen_size[:40],
        "screenshot_ref": screenshot_ref,
    }
    saved = report_row
    prof = None
    if db:
        try:
            saved = db.save_bug_report(report_row)
            prof = db.get_profile(identity.user_id)
        except RuntimeError:
            raise HTTPException(status_code=503, detail="Unable to save bug report right now.") from None
    email_payload = {
        **saved,
        "display_name": (prof or {}).get("full_name") or identity.name or "LEEP member",
        "username": (prof or {}).get("username") or "unknown",
        "reported_at": saved.get("created_at") or datetime.utcnow().isoformat() + "Z",
    }
    _send_bug_report_email(email_payload)
    return {"ok": True, "message": "Thanks, your report was received."}


@app.get("/api/me/wrapped")
def me_wrapped(identity: Identity = Depends(current_identity)):
    db = _database()
    library = _saved_library(identity, db)
    preferred: list[str] = []
    if db:
        try:
            prof = db.get_profile(identity.user_id)
            if prof and prof.get("preferred_industries"):
                preferred = list(prof["preferred_industries"])
        except RuntimeError:
            preferred = []
    sig_parts = [
        ",".join(sorted(library.get("liked", {}).keys())),
        ",".join(sorted(library.get("watched", {}).keys())),
        ",".join(sorted(library.get("reminders", {}).keys())),
        ",".join(preferred),
    ]
    cache_key = f"{identity.user_id}:{hashlib.sha256('|'.join(sig_parts).encode()).hexdigest()[:16]}"
    now = time.time()
    with wrapped_module._WRAPPED_USER_LOCK:
        cached = wrapped_module._WRAPPED_USER_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]
    result = wrapped_module.build_wrapped(library, preferred_industries=preferred, tmdb_key=_env("TMDB_KEY"))
    with wrapped_module._WRAPPED_USER_LOCK:
        wrapped_module._WRAPPED_USER_CACHE[cache_key] = (now + wrapped_module.SPOTLIGHT_CACHE_TTL, result)
    return result


@app.get("/api/wrapped/image")
def wrapped_image_proxy(url: str = Query(default="", max_length=300)):
    cleaned = url.strip()
    if not cleaned.startswith("https://image.tmdb.org/t/p/"):
        raise HTTPException(status_code=400, detail="Invalid image URL.")
    try:
        resp = requests.get(cleaned, timeout=(3, 8))
        if not resp.ok:
            raise HTTPException(status_code=404, detail="Image unavailable.")
        from fastapi.responses import Response
        content_type = resp.headers.get("content-type", "image/jpeg")
        return Response(
            content=resp.content,
            media_type=content_type,
            headers={"Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*"},
        )
    except requests.RequestException:
        raise HTTPException(status_code=502, detail="Image proxy unavailable.") from None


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


def _parse_filter_params(
    genres: str = "",
    era: str = "all",
    year: int | None = None,
    language: str = "",
    country: str = "",
    release_month: str = "All months",
    min_imdb: float | None = None,
    min_leep: float | None = None,
    hidden_gems_only: bool = False,
    sort_by: str = "default",
) -> dict[str, Any]:
    selected_genres = [_normalized_genre(g) for g in genres.split(",") if g.strip()]
    return {
        "selected_genres": selected_genres,
        "era": era or "all",
        "year": year,
        "language": language.strip(),
        "country": country.strip(),
        "release_month": release_month or "All months",
        "min_imdb": min_imdb,
        "min_leep": min_leep,
        "hidden_gems_only": bool(hidden_gems_only),
        "sort_by": sort_by or "default",
    }


def _filters_active(filters: dict[str, Any]) -> bool:
    return bool(
        filters["selected_genres"]
        or filters["era"] != "all"
        or filters["year"] is not None
        or filters["language"]
        or filters["country"]
        or (filters["release_month"] and filters["release_month"] != "All months")
        or filters["min_imdb"] is not None
        or filters["min_leep"] is not None
        or filters["hidden_gems_only"]
        or (filters["sort_by"] and filters["sort_by"] != "default")
    )


def _enrich_and_filter_batch(
    db: Database | None,
    candidates: list[dict[str, Any]],
    filters: dict[str, Any],
    skip_biography_genre_check: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    flat = _public_movies([row["movie"] for row in candidates])
    if not flat:
        return [], {}

    # Pre-filter by fast TMDB metadata before doing OMDb or Supabase lookups.
    pre_filtered = []
    for row in candidates:
        movie = row["movie"]
        if movie not in flat:
            continue
        if _matches_filters(
            movie,
            None,
            {},
            filters["selected_genres"],
            filters["era"],
            filters["year"],
            filters["language"],
            filters["country"],
            filters["release_month"],
            None,
            None,
            False,
            "default",
            skip_biography_genre_check=skip_biography_genre_check,
        ):
            pre_filtered.append(row)
    if not pre_filtered:
        return [], {}

    pre_movies = [row["movie"] for row in pre_filtered]
    need_ratings = (
        filters["min_imdb"] is not None
        or filters["sort_by"] in ("imdb-high", "imdb-low")
    )
    if need_ratings:
        ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), pre_movies, wait_for=1.5, db=db)
    rating_map = {movie["id"]: ratings.get(movie) for movie in pre_movies}

    need_db_meta = (
        filters["min_leep"] is not None
        or filters["hidden_gems_only"]
        or filters["sort_by"] in ("leep-high", "leep-low", "masterpieces", "reviews-high", "reviews-low")
    )
    metadata_map: dict[str, dict[str, Any]] = {}
    if db and need_db_meta:
        try:
            for offset in range(0, len(pre_movies), 100):
                batch_ids = [movie["id"] for movie in pre_movies[offset:offset + 100]]
                metadata_map.update(store.discovery_filter_metadata(db, batch_ids))
        except RuntimeError:
            pass

    matched = []
    for row in pre_filtered:
        movie = row["movie"]
        rating_info = rating_map.get(movie["id"])
        meta = metadata_map.get(movie["id"], {})
        if _matches_filters(
            movie,
            rating_info,
            meta,
            filters["selected_genres"],
            filters["era"],
            filters["year"],
            filters["language"],
            filters["country"],
            filters["release_month"],
            filters["min_imdb"],
            filters["min_leep"],
            filters["hidden_gems_only"],
            filters["sort_by"],
            skip_biography_genre_check=skip_biography_genre_check,
        ):
            matched.append({**row, "rating": rating_info})
    return matched, metadata_map


@app.get("/api/trending")
def trending_by_genre(
    genres: str = "",
    industry: str = "All",
    page: int = Query(default=1, ge=1, le=500),
    limit: int = Query(default=20, ge=1, le=100),
    era: str = "all",
    year: int | None = None,
    language: str = "",
    country: str = "",
    min_imdb: float | None = None,
    min_leep: float | None = None,
    hidden_gems_only: bool = False,
    sort_by: str = "default",
    identity: Identity = Depends(current_identity),
):
    catalog = _catalog_for_identity(industry, identity, _database())
    db = _database()
    filters = _parse_filter_params(
        genres=genres, era=era, year=year, language=language, country=country,
        min_imdb=min_imdb, min_leep=min_leep, hidden_gems_only=hidden_gems_only,
        sort_by=sort_by,
    )
    cache_key = (
        "trending_v2", industry, page, limit,
        tuple(filters["selected_genres"]), filters["era"], filters["year"],
        filters["language"], filters["country"], filters["min_imdb"],
        filters["min_leep"], filters["hidden_gems_only"], filters["sort_by"],
        catalog.live,
    )
    now = time.time()
    with _FILTER_CACHE_LOCK:
        cached = _FILTER_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]
    try:
        target = max(15, min(limit, 20))
        collected: list[dict[str, Any]] = []
        metadata_map: dict[str, dict[str, Any]] = {}
        seen_ids: set[str] = set()
        exhausted = False
        pages_scanned = 0
        for page_num in range(page, page + MAX_FILTER_PAGES):
            raw_movies = catalog.trending_page(
                "All",
                page_num,
                genres=filters["selected_genres"],
                era=filters["era"],
                year=filters["year"],
                language=filters["language"],
            )
            pages_scanned += 1
            if not raw_movies:
                exhausted = True
                break
            page_rows = [
                {"movie": movie, "reason": ""}
                for movie in raw_movies if movie["id"] not in seen_ids
            ]
            for row in page_rows:
                seen_ids.add(row["movie"]["id"])
            matched, page_meta = _enrich_and_filter_batch(
                db, page_rows, filters, skip_biography_genre_check=catalog.live,
            )
            metadata_map.update(page_meta)
            collected.extend(matched)
            if len(collected) >= target:
                break
        sorted_items = _sort_movie_items(collected, metadata_map, filters["sort_by"])
        final_items = sorted_items[:limit]
        final_movies = [item["movie"] for item in final_items]
        if final_movies:
            ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), final_movies, wait_for=0.25, db=db)
            final_items = [{**item, "rating": ratings.get(item["movie"]) or item.get("rating")} for item in final_items]
        next_page = None if exhausted else page + pages_scanned
        has_more = next_page is not None and (len(sorted_items) > limit or len(collected) >= 15)
        payload = {
            "items": final_items,
            "industry": industry,
            "page": page,
            "next_page": next_page if has_more else None,
            "has_more": has_more,
            "exhausted": exhausted,
            "filter_metadata": {
                item["movie"]["id"]: metadata_map[item["movie"]["id"]]
                for item in final_items
                if item["movie"]["id"] in metadata_map
            },
        }
        with _FILTER_CACHE_LOCK:
            _FILTER_CACHE[cache_key] = (now + FILTER_CACHE_TTL, payload)
        return payload
    except RuntimeError as exc:
        with _FILTER_CACHE_LOCK:
            stale = _FILTER_CACHE.get(cache_key)
        if stale is not None:
            logger.warning("GET /api/trending upstream failed (%s); serving stale cached copy.", exc)
            return stale[1]
        logger.warning("GET /api/trending failed with no cached copy (returning 502): %s", exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


_GENRE_CACHE_LOCK = threading.Lock()
_GENRE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_GENRE_REFRESHING: set[str] = set()
GENRE_CACHE_TTL = 1800

_GENRE_SLUG_MAP = {
    "action": "Action",
    "comedy": "Comedy",
    "thriller": "Thriller",
    "drama": "Drama",
    "sci-fi": "Sci-Fi",
    "scifi": "Sci-Fi",
    "suspense": "Mystery",
}


def _build_genre_payload(
    slug: str,
    industry: str,
    page: int,
    limit: int,
    catalog: Catalog,
    db: Database | None,
) -> dict[str, Any]:
    mapped = _GENRE_SLUG_MAP.get(slug)
    if not mapped:
        raise HTTPException(status_code=404, detail="Unknown genre section.")

    collected: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    start_page = (page - 1) * 3 + 1
    max_pages = 4 if page == 1 else 3
    for page_num in range(start_page, start_page + max_pages):
        batch_rows = catalog.trending_page(mapped, page_num, genres=[mapped])
        if not batch_rows:
            break
        for movie in batch_rows:
            if movie["id"] not in seen_ids:
                seen_ids.add(movie["id"])
                collected.append(movie)
        if len(collected) >= max(30, limit):
            break

    if slug == "suspense" and collected:
        thriller_rows = catalog.trending_page("Thriller", start_page, genres=["Thriller"]) or []
        thriller_ids = {m["id"] for m in thriller_rows}
        non_thriller = [m for m in collected if m["id"] not in thriller_ids]
        if len(non_thriller) >= 6:
            collected = non_thriller
        collected.sort(
            key=lambda m: (
                0 if "suspense" in f"{m.get('title', '')} {m.get('story', '')}".lower() else 1,
            ),
        )

    flat = _public_movies(collected[: max(30, limit)])
    if flat:
        ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), flat, wait_for=0.25, db=db)
    rating_map = {m["id"]: ratings.get(m) for m in flat}
    items = [{"movie": m, "reason": "", "rating": rating_map.get(m["id"])} for m in flat[:limit]]
    return {
        "genre": slug,
        "industry": industry,
        "page": page,
        "items": items,
        "has_more": len(collected) >= limit,
    }


@app.get("/api/home/actor-spotlights")
def home_actor_spotlights(
    industry: str = "All",
    limit: int = Query(default=30, ge=1, le=60),
    identity: Identity = Depends(current_identity),
):
    db = _database()
    catalog = _catalog_for_identity(industry, identity, db)
    library = _saved_library(identity, db)

    target_inds = (
        [catalog.industry] if catalog.industry != "All"
        else list(catalog.preferred_industries or [])
    )
    allowed_langs: set[str] | None = None
    if target_inds:
        langs = {
            lang
            for ind in target_inds
            for lang in catalog_module.INDUSTRY_LANGUAGES.get(ind, [])
        }
        if langs:
            allowed_langs = langs

    saved_sig = ",".join(sorted(
        set(library.get("liked", {}).keys())
        | set(library.get("watched", {}).keys())
        | set(library.get("reminders", {}).keys())
    ))
    ind_sig = ",".join(sorted(target_inds))
    cache_key = f"spotlights:{identity.user_id}:{ind_sig}:{hashlib.sha256(saved_sig.encode()).hexdigest()[:16]}"
    now = time.time()
    with wrapped_module._SPOTLIGHT_LOCK:
        cached = wrapped_module._SPOTLIGHT_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return {"spotlights": cached[1]}

    spotlights = wrapped_module.build_actor_spotlights(
        library,
        allowed_languages=allowed_langs,
        tmdb_key=_env("TMDB_KEY"),
        limit=limit,
    )
    with wrapped_module._SPOTLIGHT_LOCK:
        wrapped_module._SPOTLIGHT_CACHE[cache_key] = (now + wrapped_module.SPOTLIGHT_CACHE_TTL, spotlights)
    return {"spotlights": spotlights}


@app.get("/api/home/genre")
def home_genre(
    genre: str = Query(default="action", max_length=40),
    industry: str = "All",
    page: int = Query(default=1, ge=1, le=20),
    limit: int = Query(default=30, ge=1, le=60),
    identity: Identity = Depends(current_identity),
):
    slug = genre.strip().lower()
    if slug not in _GENRE_SLUG_MAP:
        raise HTTPException(status_code=404, detail="Unknown genre section.")
    db = _database()
    catalog = _catalog_for_identity(industry, identity, db)
    pref_key = ",".join(catalog.preferred_industries or []) if catalog.industry == "All" else catalog.industry
    cache_key = f"genre:{slug}:{pref_key}:p{page}:l{limit}"
    now = time.time()

    with _GENRE_CACHE_LOCK:
        cached = _GENRE_CACHE.get(cache_key)
        if cached:
            expires_at, payload = cached
            if expires_at > now:
                return payload
            if cache_key not in _GENRE_REFRESHING:
                _GENRE_REFRESHING.add(cache_key)
                threading.Thread(
                    target=_refresh_genre_cache,
                    args=(cache_key, slug, industry, page, limit, catalog, db),
                    daemon=True,
                ).start()
            return payload

    if db:
        try:
            row = db.get_homepage_cache(cache_key)
            if isinstance(row, dict) and isinstance(row.get("payload"), dict) and row["payload"].get("items"):
                payload = row["payload"]
                updated_ts = homepage_snapshot._parse_iso(row.get("updated_at"))
                is_stale = (now - updated_ts) >= GENRE_CACHE_TTL if updated_ts > 0 else True
                with _GENRE_CACHE_LOCK:
                    _GENRE_CACHE[cache_key] = (now + (60 if is_stale else GENRE_CACHE_TTL), payload)
                if is_stale and cache_key not in _GENRE_REFRESHING:
                    with _GENRE_CACHE_LOCK:
                        _GENRE_REFRESHING.add(cache_key)
                    threading.Thread(
                        target=_refresh_genre_cache,
                        args=(cache_key, slug, industry, page, limit, catalog, db),
                        daemon=True,
                    ).start()
                return payload
        except RuntimeError:
            pass

    try:
        payload = _build_genre_payload(slug, industry, page, limit, catalog, db)
        with _GENRE_CACHE_LOCK:
            _GENRE_CACHE[cache_key] = (now + GENRE_CACHE_TTL, payload)
        if db and payload.get("items"):
            try:
                db.save_homepage_cache(cache_key, payload)
            except RuntimeError:
                pass
        return payload
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Genre movies are temporarily unavailable.") from None


def _refresh_genre_cache(
    cache_key: str,
    slug: str,
    industry: str,
    page: int,
    limit: int,
    catalog: Catalog,
    db: Database | None,
) -> None:
    try:
        payload = _build_genre_payload(slug, industry, page, limit, catalog, db)
        with _GENRE_CACHE_LOCK:
            _GENRE_CACHE[cache_key] = (time.time() + GENRE_CACHE_TTL, payload)
        if db and payload.get("items"):
            try:
                db.save_homepage_cache(cache_key, payload)
            except RuntimeError:
                pass
    except Exception:
        logger.warning("Background genre cache refresh failed for %s", cache_key, exc_info=True)
    finally:
        with _GENRE_CACHE_LOCK:
            _GENRE_REFRESHING.discard(cache_key)


@app.get("/api/home/{section}")
def home_section(
    section: str,
    industry: str = "All",
    genre: str = "All",
    collection: str = "World Cinema",
    limit: int = Query(default=30, ge=1, le=100),
    genres: str = "",
    era: str = "all",
    year: int | None = None,
    language: str = "",
    country: str = "",
    release_month: str = "All months",
    min_imdb: float | None = None,
    min_leep: float | None = None,
    hidden_gems_only: bool = False,
    sort_by: str = "default",
    batch: int = Query(default=0, ge=0, le=20),
    identity: Identity = Depends(current_identity),
):
    db = _database()
    catalog = _catalog_for_identity(industry, identity, db)
    filters = _parse_filter_params(
        genres=genres, era=era, year=year, language=language, country=country,
        release_month=release_month, min_imdb=min_imdb, min_leep=min_leep,
        hidden_gems_only=hidden_gems_only, sort_by=sort_by,
    )
    active_filters = _filters_active(filters) or batch > 0

    if active_filters and section in ("trending", "upcoming", "family"):
        cache_key = (
            "home", section, industry, tuple(catalog.preferred_industries) if isinstance(getattr(catalog, "preferred_industries", None), (list, tuple)) else (), genre, limit, batch,
            tuple(filters["selected_genres"]), filters["era"], filters["year"],
            filters["language"], filters["country"], filters["release_month"],
            filters["min_imdb"], filters["min_leep"], filters["hidden_gems_only"],
            filters["sort_by"], catalog.live,
        )
        now = time.time()
        with _FILTER_CACHE_LOCK:
            cached = _FILTER_CACHE.get(cache_key)
            if cached and cached[0] > now:
                return cached[1]
        try:
            target = max(12 if section == "family" else 15, limit)
            collected: list[dict[str, Any]] = []
            metadata_map: dict[str, dict[str, Any]] = {}
            seen_ids: set[str] = set()
            exhausted = False
            start_page = batch * MAX_FILTER_PAGES + 1
            for page_num in range(start_page, start_page + MAX_FILTER_PAGES):
                if section == "trending":
                    raw_movies = catalog.trending_page(
                        genre,
                        page_num,
                        genres=filters["selected_genres"],
                        era=filters["era"],
                        year=filters["year"],
                        language=filters["language"],
                    )
                elif section == "family":
                    raw_movies = catalog.family_page(page_num)
                else:
                    raw_movies = catalog.upcoming_page(page_num)
                if not raw_movies:
                    exhausted = True
                    break
                page_rows = [
                    {"movie": movie, "reason": ""}
                    for movie in raw_movies if movie["id"] not in seen_ids
                ]
                for row in page_rows:
                    seen_ids.add(row["movie"]["id"])
                matched, page_meta = _enrich_and_filter_batch(
                    db,
                    page_rows,
                    filters,
                    skip_biography_genre_check=False,
                )
                metadata_map.update(page_meta)
                collected.extend(matched)
                if len(collected) >= target:
                    break
            sorted_items = _sort_movie_items(collected, metadata_map, filters["sort_by"])
            final_items = sorted_items[:limit]
            # Prefetch ratings for the final displayed slice if not already prefetched.
            final_movies = [item["movie"] for item in final_items]
            if final_movies:
                ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), final_movies, wait_for=0.25, db=db)
                final_items = [{**item, "rating": ratings.get(item["movie"]) or item.get("rating")} for item in final_items]
            payload = {
                "items": final_items,
                "industry": industry,
                "has_more": not exhausted and (len(sorted_items) > limit or len(collected) >= target),
                "exhausted": exhausted,
                "filter_metadata": {
                    item["movie"]["id"]: metadata_map[item["movie"]["id"]]
                    for item in final_items
                    if item["movie"]["id"] in metadata_map
                },
            }
            with _FILTER_CACHE_LOCK:
                _FILTER_CACHE[cache_key] = (now + FILTER_CACHE_TTL, payload)
            return payload
        except RuntimeError as exc:
            with _FILTER_CACHE_LOCK:
                stale = _FILTER_CACHE.get(cache_key)
            if stale is not None:
                logger.warning("GET /api/home/%s (filtered) upstream failed (%s); serving stale cached copy.", section, exc)
                return stale[1]
            logger.warning("GET /api/home/%s (filtered) failed with no cached copy (returning 502): %s", section, exc)
            raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None

    section_cache_key = ("home_unfiltered", section, industry, genre, collection, limit, catalog.live)
    try:
        if section == "trending":
            movies = catalog.trending(genre, limit // 20 + 2)[:limit]
        elif section == "family":
            family_collected: list[dict[str, Any]] = []
            seen_family: set[str] = set()
            for page_num in range(1, MAX_FILTER_PAGES + 1):
                batch_rows = catalog.family_page(page_num)
                if not batch_rows:
                    break
                for row in batch_rows:
                    if row["id"] not in seen_family:
                        seen_family.add(row["id"])
                        family_collected.append(row)
                if len(family_collected) >= max(12, limit):
                    break
            movies = family_collected[:limit]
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
            target_inds = (
                [catalog.industry] if catalog.industry != "All"
                else list(catalog.preferred_industries or [])
            )
            if target_inds:
                allowed_langs = {
                    lang
                    for ind in target_inds
                    for lang in catalog_module.INDUSTRY_LANGUAGES.get(ind, [])
                }
                if allowed_langs:
                    filtered = [
                        row for row in movies
                        if (row.get("movie") or {}).get("lang") in allowed_langs
                    ]
                    if filtered:
                        movies = filtered
        elif section == "hidden-gems":
            movies = store.hidden_gems(db)
            target_inds = (
                [catalog.industry] if catalog.industry != "All"
                else list(catalog.preferred_industries or [])
            )
            if target_inds:
                allowed_langs = {
                    lang
                    for ind in target_inds
                    for lang in catalog_module.INDUSTRY_LANGUAGES.get(ind, [])
                }
                if allowed_langs:
                    filtered = [
                        row for row in movies
                        if (row.get("movie") or {}).get("lang") in allowed_langs
                    ]
                    if filtered:
                        movies = filtered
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
        payload = {
            "items": [
                {**row, "rating": rating_map.get(row["movie"]["id"])}
                for row in result if row["movie"] in flat
            ],
            "industry": industry,
        }
        with _FILTER_CACHE_LOCK:
            _FILTER_CACHE[section_cache_key] = (time.time() + FILTER_CACHE_TTL, payload)
        return payload
    except RuntimeError as exc:
        with _FILTER_CACHE_LOCK:
            stale = _FILTER_CACHE.get(section_cache_key)
        if stale is not None:
            logger.warning("GET /api/home/%s upstream failed (%s); serving stale cached copy.", section, exc)
            return stale[1]
        logger.warning("GET /api/home/%s failed with no cached copy (returning 502): %s", section, exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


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
    hashed = movie_search.query_hash(query, "All")
    cached = db.search_cache_get(hashed, "All", "exact") if db else None
    try:
        rows = cached if cached is not None else catalog.search(query)
        if cached is None and db:
            db.search_cache_put(hashed, "All", "exact", rows)
        _record_search(db, query, "All", "exact", started, cached is not None, len(rows), tmdb_requests=0 if cached is not None else 1)
        ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), rows, wait_for=0.25, db=db)
        return {"items": rows}
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Title search is temporarily unavailable.") from None


@app.post("/api/search/description")
def description_search(body: DescriptionSearch, identity: Identity = Depends(current_identity)):
    now = time.time()
    with _DESC_RATE_LOCK:
        recent = [ts for ts in _DESC_RATE_WINDOWS.get(identity.user_id, []) if now - ts < 60]
        if len(recent) >= 20:
            raise HTTPException(status_code=429, detail="Too many description searches. Please wait a moment.")
        recent.append(now)
        _DESC_RATE_WINDOWS[identity.user_id] = recent

    query = body.query.strip()
    if not query:
        raise HTTPException(status_code=422, detail="Enter a description to search.")
    db = _database()
    # Search across all industries and languages; never filter out results by selected industry.
    catalog = _catalog("All")
    started = time.perf_counter()
    hashed = movie_search.query_hash(query, "All")
    exact_cache = db.search_cache_get(hashed, "All", "exact") if db else None
    results = exact_cache
    cache_hit = exact_cache is not None
    mode, gemini_requests, tmdb_requests, failed_requests = "exact", 0, 0, 0
    reasons: dict[str, str] = {}
    caption = ""
    try:
        if results is None and len(query) <= 60:
            titles = catalog.search(query)
            exact = [movie for movie in titles if movie["title"].casefold() == query.casefold()
                     or movie["title"].casefold().startswith(query.casefold())]
            if exact:
                results = exact[:40]
                if db:
                    db.search_cache_put(hashed, "All", "exact", results)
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
        if results is None and (catalog.xai_key or catalog.gemini_key):
            try:
                ai_matches = catalog.describe_with_ai(query, lambda _: None)
                if ai_matches:
                    results = ai_matches
                    mode = "ai"
                    caption = "Matched by description using AI suggestions verified against TMDB."
                    tmdb_requests += len(ai_matches)
            except RuntimeError:
                failed_requests += 1
        if results is None:
            semantic_cache = db.search_cache_get(hashed, "All", "semantic") if db else None
            if semantic_cache is not None:
                semantic_rows, cache_hit = semantic_cache, True
            else:
                semantic_rows = []
                if db and catalog.gemini_key:
                    try:
                        semantic_rows, cache_hit = movie_search.semantic_search(
                            db, catalog.gemini_key, query, "All", 40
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
            mode = "fallback"
            if results:
                caption = ("Matched using TMDB keyword and plot similarity." if catalog.live
                           else "Matched using sample movie plot similarity.")
            else:
                caption = "No matching movies were found for that description. Try adding more plot, genre, or character details."

        selected_movies = list(results[:12])
        series = series_of(catalog, selected_movies[:6], {movie["id"] for movie in selected_movies}) if selected_movies else []
        _record_search(db, query, "All", mode, started, cache_hit, len(selected_movies),
                       gemini_requests, tmdb_requests, failed_requests)
        if selected_movies:
            ratings.prefetch(_env("TMDB_KEY"), _env("OMDB_API_KEY"), selected_movies, wait_for=0.25, db=db)
        return {
            "items": [{"movie": movie, "reason": reasons.get(movie["id"], "")} for movie in selected_movies],
            "caption": caption,
            "series": [{"movie": movie, "reason": note} for movie, note in series],
        }
    except RuntimeError:
        raise HTTPException(status_code=502, detail="Description search is temporarily unavailable.") from None


_ACTORS_CACHE_LOCK = threading.Lock()
_ACTORS_CACHE: dict[tuple[str, str, tuple[str, ...]], tuple[float, list[dict[str, Any]]]] = {}
ACTORS_CACHE_TTL = 1800


@app.get("/api/actors")
def actors(
    q: str = Query(default="", max_length=200),
    industry: str = "All",
    industries: str = Query(default="", max_length=400),
    identity: Identity = Depends(current_identity),
):
    query = q.strip()
    target_industries = [
        item.strip() for item in industries.split(",")
        if item.strip() in ALL_INDUSTRIES
    ]
    if not query and not target_industries and industry == "All":
        db = _database()
        if db:
            try:
                profile = db.get_profile(identity.user_id)
                if profile and profile.get("preferred_industries"):
                    target_industries = [
                        item for item in profile["preferred_industries"]
                        if item in ALL_INDUSTRIES
                    ]
            except RuntimeError:
                pass
    cache_key = (query.lower(), industry, tuple(target_industries))
    now = time.time()
    with _ACTORS_CACHE_LOCK:
        cached = _ACTORS_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return {"items": cached[1]}
    try:
        if query:
            items = _catalog("All").actors(query)
        else:
            items = _catalog(industry).actors("", industries=target_industries or None)
        with _ACTORS_CACHE_LOCK:
            _ACTORS_CACHE[cache_key] = (now + ACTORS_CACHE_TTL, items)
        return {"items": items}
    except RuntimeError as exc:
        with _ACTORS_CACHE_LOCK:
            stale = _ACTORS_CACHE.get(cache_key)
        if stale is not None:
            logger.warning("GET /api/actors upstream failed (%s); serving stale cached copy.", exc)
            return {"items": stale[1]}
        logger.warning("GET /api/actors failed with no cached copy (returning 502): %s", exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


_ACTOR_FILMOGRAPHY_LOCK = threading.Lock()
_ACTOR_FILMOGRAPHY_CACHE: dict[tuple[str, bool], tuple[float, list[dict[str, Any]]]] = {}
ACTOR_FILMOGRAPHY_TTL = 6 * 3600


def _get_full_actor_filmography(catalog: Catalog, actor: dict[str, str]) -> list[dict[str, Any]]:
    cache_key = (str(actor["id"]), bool(catalog.live))
    now = time.time()
    with _ACTOR_FILMOGRAPHY_LOCK:
        cached = _ACTOR_FILMOGRAPHY_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]
    try:
        movies = catalog.full_actor_filmography(actor)
    except RuntimeError as exc:
        if cached is not None:
            logger.warning("Actor %s filmography upstream failed (%s); serving stale cached copy.", actor["id"], exc)
            return cached[1]
        raise
    with _ACTOR_FILMOGRAPHY_LOCK:
        _ACTOR_FILMOGRAPHY_CACHE[cache_key] = (now + ACTOR_FILMOGRAPHY_TTL, movies)
    return movies


def _nearest_actor_suggestion(movies: list[dict[str, Any]], filters: dict[str, Any]) -> str | None:
    if not movies:
        return None
    genre_counts: dict[str, int] = {}
    for m in movies:
        for g in (m.get("genres") or []):
            genre_counts[g] = genre_counts.get(g, 0) + 1
    if genre_counts:
        top_g, count = max(genre_counts.items(), key=lambda kv: kv[1])
        return f"{top_g} has {count} movie{'s' if count != 1 else ''}"
    return None


@app.get("/api/series/trending")
def series_trending(
    response: Response,
    industry: str = "All",
    genre: str = "",
    page: int = Query(default=1, ge=1, le=500),
    identity: Identity = Depends(current_identity),
):
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=900"
    try:
        return series_module.trending_series(
            _env("TMDB_KEY"),
            industry=industry,
            genre=genre,
            page=page,
            db=_database(),
        )
    except RuntimeError as exc:
        logger.warning("GET /api/series/trending failed (returning 502): %s", exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


@app.get("/api/series/discover")
def series_discover(
    response: Response,
    genre: str = "",
    industry: str = "All",
    language: str = "",
    year: int | None = None,
    era: str = "all",
    min_imdb: float | None = None,
    sort: str = "popularity",
    page: int = Query(default=1, ge=1, le=500),
    identity: Identity = Depends(current_identity),
):
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=900"
    try:
        return series_module.discover_series(
            _env("TMDB_KEY"),
            genre=genre,
            industry=industry,
            language=language,
            year=year,
            era=era,
            min_imdb=min_imdb,
            sort=sort,
            page=page,
            db=_database(),
        )
    except RuntimeError as exc:
        logger.warning("GET /api/series/discover failed (returning 502): %s", exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


@app.get("/api/series/{series_id}/season/{season_number}")
def series_season(
    series_id: str,
    season_number: int,
    response: Response,
    identity: Identity = Depends(current_identity),
):
    response.headers["Cache-Control"] = "public, max-age=900, stale-while-revalidate=3600"
    try:
        return series_module.series_season_details(_env("TMDB_KEY"), series_id, season_number)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid series id.") from None
    except RuntimeError as exc:
        logger.warning("GET /api/series/%s/season/%s failed (returning 502): %s", series_id, season_number, exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


@app.get("/api/series/{series_id}")
def series_detail(
    series_id: str,
    response: Response,
    identity: Identity = Depends(current_identity),
):
    response.headers["Cache-Control"] = "public, max-age=900, stale-while-revalidate=3600"
    try:
        return series_module.series_details(_env("TMDB_KEY"), series_id, db=_database())
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid series id.") from None
    except RuntimeError as exc:
        logger.warning("GET /api/series/%s failed (returning 502): %s", series_id, exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


@app.get("/api/search")
def combined_search(
    q: str = Query(default="", min_length=1, max_length=200),
    page: int = Query(default=1, ge=1, le=50),
    identity: Identity = Depends(current_identity),
):
    query = q.strip()
    if not query:
        return {"items": [], "movies": [], "series": [], "query": ""}
    movies_out: list[dict[str, Any]] = []
    series_out: list[dict[str, Any]] = []
    try:
        raw_movies = _catalog("All").search(query)
        movies_out = _public_movies(raw_movies)
    except Exception as exc:
        logger.warning("GET /api/search movie lookup failed: %s", exc)
    try:
        series_out = series_module.search_series(_env("TMDB_KEY"), query, page=page)
    except Exception as exc:
        logger.warning("GET /api/search series lookup failed: %s", exc)
    if not movies_out and not series_out:
        return {"items": [], "movies": [], "series": [], "query": query}
    # Interleave movies and series so both appear prominently.
    combined: list[dict[str, Any]] = []
    for idx in range(max(len(movies_out), len(series_out))):
        if idx < len(movies_out):
            combined.append(movies_out[idx])
        if idx < len(series_out):
            combined.append(series_out[idx])
    return {
        "items": combined,
        "movies": movies_out,
        "series": series_out,
        "query": query,
    }


@app.get("/api/actors/{actor_id}/movies")
def actor_movies(
    actor_id: str,
    name: str = "",
    image: str = "",
    industry: str = "All",
    limit: int = Query(default=30, ge=1, le=100),
    genres: str = "",
    era: str = "all",
    year: int | None = None,
    language: str = "",
    country: str = "",
    min_imdb: float | None = None,
    min_leep: float | None = None,
    hidden_gems_only: bool = False,
    include_tv: bool = True,
    batch: int = Query(default=0, ge=0, le=20),
    identity: Identity = Depends(current_identity),
):
    actor = {"id": _movie_id(actor_id), "name": name[:200], "image": image[:1000]}
    catalog = _catalog("All")
    db = _database()
    filters = _parse_filter_params(
        genres=genres, era=era, year=year, language=language, country=country,
        min_imdb=min_imdb, min_leep=min_leep, hidden_gems_only=hidden_gems_only, sort_by="default",
    )
    try:
        full_list = [series_module.tag_movie_media_type(m) for m in _get_full_actor_filmography(catalog, actor)]
        if include_tv and catalog.live:
            try:
                tv_credits = series_module.actor_tv_credits(_env("TMDB_KEY"), actor_id)
                full_list = [*full_list, *tv_credits]
            except Exception as tv_exc:
                logger.warning("Actor %s TV credits lookup failed: %s", actor_id, tv_exc)
        page_rows = [{"movie": m, "reason": ""} for m in full_list]
        matched, metadata_map = _enrich_and_filter_batch(
            db,
            page_rows,
            filters,
            skip_biography_genre_check=False,
        )
        total_matching = len(matched)
        start = batch * limit
        page_slice = matched[start : start + limit]
        nearest = _nearest_actor_suggestion(full_list, filters) if total_matching == 0 else None
        return {
            "items": [item["movie"] for item in page_slice],
            "movie_items": page_slice,
            "total_matching": total_matching,
            "total_all": len(full_list),
            "nearest_suggestion": nearest,
            "has_more": (start + limit) < total_matching,
            "exhausted": True,
            "filter_metadata": {
                item["movie"]["id"]: metadata_map[item["movie"]["id"]]
                for item in page_slice
                if item["movie"]["id"] in metadata_map
            },
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("GET /api/actors/%s/movies failed with no cached copy (returning 502): %s", actor_id, exc)
        raise HTTPException(status_code=502, detail="We couldn't load this right now.") from None


class RecommendationRequest(BaseModel):
    industry: str = "All"
    liked: dict[str, dict[str, Any]] | None = None
    watched: dict[str, dict[str, Any]] | None = None
    limit: int = Field(default=30, ge=1, le=60)
    genres: str = ""
    era: str = "all"
    year: int | None = None
    language: str = ""
    country: str = ""
    min_imdb: float | None = None
    min_leep: float | None = None
    hidden_gems_only: bool = False
    sort_by: str = "default"
    batch: int = Field(default=0, ge=0, le=20)


@app.post("/api/recommendations")
def recommendations(body: RecommendationRequest, identity: Identity = Depends(current_identity)):
    db = _database()
    catalog = _catalog_for_identity(body.industry, identity, db)
    library = ({name: {} for name in NAMES} if body.liked is not None and body.watched is not None
               else _saved_library(identity, db))
    liked = list(body.liked.values()) if body.liked is not None else list(library["liked"].values())
    watched = list(body.watched.values()) if body.watched is not None else list(library["watched"].values())
    filters = _parse_filter_params(
        genres=body.genres, era=body.era, year=body.year, language=body.language,
        country=body.country, min_imdb=body.min_imdb, min_leep=body.min_leep,
        hidden_gems_only=body.hidden_gems_only, sort_by=body.sort_by,
    )
    active_filters = _filters_active(filters) or body.batch > 0
    try:
        if not liked and not watched:
            if active_filters:
                target = max(15, body.limit)
                collected: list[dict[str, Any]] = []
                metadata_map: dict[str, dict[str, Any]] = {}
                seen_ids: set[str] = set()
                exhausted = False
                start_page = body.batch * MAX_FILTER_PAGES + 1
                for page_num in range(start_page, start_page + MAX_FILTER_PAGES):
                    raw_movies = catalog.trending_page("All", page_num)
                    if not raw_movies:
                        exhausted = True
                        break
                    page_rows = [
                        {"movie": movie, "reason": ""}
                        for movie in raw_movies if movie["id"] not in seen_ids
                    ]
                    for row in page_rows:
                        seen_ids.add(row["movie"]["id"])
                    matched, page_meta = _enrich_and_filter_batch(
                    db,
                    page_rows,
                    filters,
                    skip_biography_genre_check=False,
                )
                    metadata_map.update(page_meta)
                    collected.extend(matched)
                    if len(collected) >= target:
                        break
                sorted_items = _sort_movie_items(collected, metadata_map, filters["sort_by"])
                return {
                    "items": sorted_items[:body.limit],
                    "note": "Popular movies until you save a few favourites.",
                    "has_more": not exhausted and (len(sorted_items) > body.limit or len(collected) >= target),
                    "exhausted": exhausted,
                    "filter_metadata": {
                        item["movie"]["id"]: metadata_map[item["movie"]["id"]]
                        for item in sorted_items[:body.limit]
                        if item["movie"]["id"] in metadata_map
                    },
                }
            items = [{"movie": movie, "reason": ""} for movie in catalog.trending(pages=body.limit // 20 + 2)[:body.limit]]
            return {"items": items, "note": "Popular movies until you save a few favourites."}
        fetch_limit = 60 if active_filters else body.limit
        if catalog.live:
            rows, note = personal_picks(catalog, liked or watched, fetch_limit, lambda _: None)
        else:
            rows, note = mixed_picks(catalog, liked, watched, fetch_limit), ""
        seen = {movie["id"] for movie in watched}
        base_items = [{"movie": movie, "reason": reason} for movie, reason in rows if movie["id"] not in seen]
        if active_filters:
            matched, metadata_map = _enrich_and_filter_batch(db, base_items, filters)
            sorted_items = _sort_movie_items(matched, metadata_map, filters["sort_by"])
            return {
                "items": sorted_items[:body.limit],
                "note": note,
                "has_more": len(sorted_items) > body.limit,
                "exhausted": True,
                "filter_metadata": {
                    item["movie"]["id"]: metadata_map[item["movie"]["id"]]
                    for item in sorted_items[:body.limit]
                    if item["movie"]["id"] in metadata_map
                },
            }
        return {"items": base_items[:body.limit], "note": note}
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
        if section == "bug-reports":
            return {"items": db.list_bug_reports(identity.user_id)}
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
        elif action == "bug_report_status":
            db.update_bug_report_status(identity.user_id, int(payload["id"]), str(payload["status"]))
        else:
            raise HTTPException(status_code=400, detail="Unknown administrator action.")
        store.clear()
        refresh_map = {
            "save-editor-choice": {"editors-choice"},
            "update-editor-choice": {"editors-choice"},
            "delete-editor-choice": {"editors-choice"},
            "update-gem": {"hidden-gems"},
            "save-gem-thresholds": {"hidden-gems"},
            "refresh-gems": {"hidden-gems"},
            "set-collection": {"collection"},
            "move-collection-item": {"collection"},
            "remove-collection-item": {"collection"},
            "publish-movie": {"editors-choice", "hidden-gems", "collection"},
        }
        if action in refresh_map:
            homepage_snapshot.trigger_background_refresh(
                db, _catalog, _public_movies, force_sections=refresh_map[action]
            )
        return {"ok": True}
    except HTTPException:
        raise
    except PermissionError:
        raise HTTPException(status_code=403, detail="Only administrators can do this.") from None
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Invalid administrator action data.") from None
    except RuntimeError:
        raise HTTPException(status_code=503, detail="The administrator action could not be completed.") from None
