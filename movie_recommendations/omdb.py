"""IMDb, Rotten Tomatoes and Metascore figures from OMDb. Missing values stay missing (None), never guessed."""
import re

import requests
import streamlit as st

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


@st.cache_data(ttl=86400, show_spinner=False)
def _fetch(key, params):
    try:
        reply = requests.get(URL, params={"apikey": key, **dict(params)}, timeout=(5, 10))
        reply.raise_for_status()
        data = reply.json()
    except (requests.RequestException, ValueError) as error:
        # The address contains the key, so only the kind of error is reported.
        raise RuntimeError(f"OMDb could not be reached ({type(error).__name__}).") from None
    if data.get("Response") == "False":
        if "limit" in str(data.get("Error", "")).lower():
            raise RuntimeError("OMDb's daily request limit has been reached. Try again tomorrow.")
        if "invalid api key" in str(data.get("Error", "")).lower():
            raise RuntimeError("OMDb did not accept the key. Check OMDB_API_KEY.")
        return None  # the film is not in OMDb
    return data


def _same_title(a, b):
    clean = lambda t: re.sub(r"[^a-z0-9]", "", str(t).lower())
    return clean(a) == clean(b)


def lookup(key, imdb_id=None, title=None, year=None):
    """Find a film by IMDb ID. Without one, accept a title match only if the year and type also agree."""
    if imdb_id:
        data = _fetch(key, (("i", imdb_id),))
        return parse(data) if data else None
    if not (title and year):
        return None
    data = _fetch(key, (("t", title), ("y", str(year)), ("type", "movie")))
    if data and _same_title(data.get("Title"), title) and str(data.get("Year", ""))[:4] == str(year):
        return parse(data)
    return None


def for_movie(catalog, db, key, movie):
    """OMDb figures for a TMDB movie, kept in Supabase for 30 days, or None when unavailable."""
    if not key or not catalog.live or not movie["id"].startswith("t"):
        return None
    imdb_id = catalog.imdb_id(movie)
    if imdb_id and db:
        cached = db.omdb_get(imdb_id)
        if cached:
            return cached
    found = lookup(key, imdb_id, movie["title"], movie.get("year"))
    if found and imdb_id and db:
        db.omdb_put(imdb_id, found)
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