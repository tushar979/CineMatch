"""IMDb, Rotten Tomatoes and Metascore figures from OMDb. Missing values stay missing (None), never guessed."""
import re

import requests
import streamlit as st

from http_client import DEFAULT_TIMEOUT, request_with_retry

URL = "https://www.omdbapi.com/"


def _number(text, kind=float):
    if not text or text == "N/A":
        return None
    try:
        return kind(re.sub(r"[,%]", "", str(text)).split("/")[0])
    except ValueError:
        return None


def parse(data):
    """Pick out the fields we use from one OMDb answer."""
    rotten = next((r["Value"] for r in data.get("Ratings", []) if r.get("Source") == "Rotten Tomatoes"), None)
    awards = data.get("Awards")
    return {"imdb_id": data.get("imdbID"), "imdb_rating": _number(data.get("imdbRating")),
            "imdb_votes": _number(data.get("imdbVotes"), int), "rotten_tomatoes": _number(rotten, int),
            "metascore": _number(data.get("Metascore"), int), "awards": None if awards in (None, "N/A") else awards}


def _call(key, params, attempts=2, timeout=DEFAULT_TIMEOUT):
    """One OMDb request. Returns the answer, None when the film is unknown, or raises RuntimeError without leaking the key."""
    effective_timeout = timeout if isinstance(timeout, tuple) else DEFAULT_TIMEOUT
    try:
        reply = request_with_retry(
            "OMDb",
            "GET",
            URL,
            endpoint="/",
            params={"apikey": key, **dict(params)},
            timeout=effective_timeout,
            retries=max(0, (attempts or 1) - 1),
        )
        reply.raise_for_status()
        data = reply.json()
    except (requests.RequestException, ValueError) as error:
        # The address contains the key, so only the kind of error is reported.
        raise RuntimeError(f"OMDb could not be reached ({type(error).__name__}). Close the movie and open it again to retry.") from None
    if data.get("Response") == "False":
        if "limit" in str(data.get("Error", "")).lower():
            raise RuntimeError("OMDb's daily request limit has been reached. Try again tomorrow.")
        if "invalid api key" in str(data.get("Error", "")).lower():
            raise RuntimeError("OMDb did not accept the key. Check OMDB_API_KEY.")
        return None  # the film is not in OMDb
    return data


@st.cache_data(ttl=86400, show_spinner=False)
def _fetch(key, params):
    return _call(key, params)


def _same_title(a, b):
    clean = lambda t: re.sub(r"[^a-z0-9]", "", str(t).lower())
    return clean(a) == clean(b)


def lookup(key, imdb_id=None, title=None, year=None, fetch=None):
    """Find a film by IMDb ID. Without one, accept a title match only if the year and type also agree."""
    fetch = fetch or _fetch
    if imdb_id:
        data = fetch(key, (("i", imdb_id),))
        return parse(data) if data else None
    if not (title and year):
        return None
    data = fetch(key, (("t", title), ("y", str(year)), ("type", "movie")))
    if data and _same_title(data.get("Title"), title) and str(data.get("Year", ""))[:4] == str(year):
        return parse(data)
    return None


def for_movie(catalog, db, key, movie):
    """OMDb figures for a TMDB movie with a database TTL cache."""
    if not key or not catalog.live or not movie["id"].startswith("t"):
        return None
    imdb_id = catalog.imdb_id(movie)
    if db and imdb_id:
        cached = db.omdb_get(imdb_id)
        if cached:
            return {
                "imdb_id": cached.get("imdb_id"),
                "imdb_rating": float(cached["imdb_rating"]) if cached.get("imdb_rating") is not None else None,
                "imdb_votes": cached.get("imdb_votes"),
                "rotten_tomatoes": cached.get("rotten_tomatoes"),
                "metascore": cached.get("metascore"),
                "awards": cached.get("awards"),
            }
    try:
        found = lookup(key, imdb_id, movie["title"], movie.get("year"))
    except RuntimeError as error:
        if db and imdb_id:
            status = "rate_limited" if "limit" in str(error).lower() else "error"
            db.omdb_put(imdb_id, {}, status=status, ttl_days=1)
        raise
    if db and imdb_id:
        db.omdb_put(
            imdb_id,
            found or {},
            status="found" if found and found.get("imdb_rating") is not None else "missing",
            ttl_days=7,
        )
    return found


def describe(r):
    """One line, with each source named."""
    parts = []
    if r.get("imdb_rating") is not None:
        votes = f" ({r['imdb_votes']:,} votes)" if r.get("imdb_votes") else ""
        parts.append(f"**IMDb** ★ {r['imdb_rating']:g}{votes}")
    if r.get("rotten_tomatoes") is not None:
        parts.append(f"**Rotten Tomatoes** {r['rotten_tomatoes']}%")
    if r.get("metascore") is not None:
        parts.append(f"**Metascore** {r['metascore']}")
    return " · ".join(parts)