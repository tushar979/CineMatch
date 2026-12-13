"""Movie data. Uses TMDB when a key is given, otherwise the fictional sample data."""
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import requests
import streamlit as st
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

import art
from sample_data import ACTORS, MOVIES, UPCOMING

IMAGE = "https://image.tmdb.org/t/p/"

# Industry name -> TMDB original language code. Tollywood here means Telugu cinema.
INDUSTRIES = {"Bollywood": "hi", "Tollywood": "te", "Hollywood": "en",
              "Russian cinema": "ru", "Korean cinema": "ko", "Japanese cinema": "ja"}


# Everyday words -> words that movie plots and genre names use more often.
RELATED = {"funny": "comedy", "comedy": "funny", "scary": "horror ghost", "romantic": "romance love",
           "love": "romance", "tense": "thriller suspense", "mystery": "mysterious investigation secret",
           "detective": "crime investigation police", "cop": "police crime", "space": "astronaut planet mission",
           "sad": "drama loss grief", "friends": "friendship", "fight": "action battle",
           "sports": "team coach champion", "twist": "secret truth", "kids": "family animation"}


def _request(key, path, params):
    params = dict(params)
    headers = {}
    if key.startswith("eyJ"):  # TMDB's long "read access token"
        headers["Authorization"] = f"Bearer {key}"
    else:
        params["api_key"] = key
    for attempt in range(3):  # some networks drop connections, so try again
        try:
            response = requests.get("https://api.tmdb.org/3" + path,
                                    params=params, headers=headers, timeout=15)
        except requests.RequestException:
            time.sleep(attempt + 1)
            continue
        if not response.ok:
            raise RuntimeError(f"TMDB returned error {response.status_code}. Check your API key.")
        return response.json()
    # The original error contains the URL, which includes the key.
    raise RuntimeError("Could not connect to TMDB. Check your internet connection.")


@st.cache_data(ttl=3600, show_spinner=False)
def _get(key, path, **params):
    return _request(key, path, params)


def _pages(key, path, params, count=3):
    """Join several pages of results (20 movies each)."""
    movies = {}
    for page in range(1, count + 1):
        data = _get(key, path, page=page, **params)
        movies.update({m["id"]: m for m in data["results"]})
        if page >= data.get("total_pages", count):
            break
    return list(movies.values())


@st.cache_data(ttl=86400, show_spinner="Loading movies (slow the first time)...")
def _download_library(key, jobs):
    def fetch(job):
        try:
            return _request(key, *job)["results"]
        except RuntimeError:
            return []  # skip a failed page instead of failing everything

    with ThreadPoolExecutor(max_workers=8) as pool:
        movies = {m["id"]: m for results in pool.map(fetch, jobs) for m in results}
    if not movies:
        raise RuntimeError("Could not load movies from TMDB. Check your connection and API key.")
    return list(movies.values())


class Catalog:
    def __init__(self, key="", industry="All"):
        self.key = key
        self.live = bool(key)
        self.industry = industry

    def _local(self, movies):
        """Keep the sample movies of the chosen industry."""
        return [m for m in movies if self.industry in ("All", m["industry"])]

    def _language(self):
        """Extra TMDB settings for the chosen industry."""
        if self.industry == "All":
            return {}
        params = {"with_original_language": INDUSTRIES[self.industry]}
        if self.industry == "Hollywood":
            params["with_origin_country"] = "US"
        return params

    def _genre_names(self):
        return {g["id"]: g["name"] for g in _get(self.key, "/genre/movie/list")["genres"]}

    def _convert(self, results):
        names = self._genre_names()
        movies = []
        for m in results:
            released = m.get("release_date") or ""
            movies.append({
                "id": f"t{m['id']}", "title": m["title"],
                "year": int(released[:4]) if released else None,
                "rating": round(m.get("vote_average") or 0, 1) or None,
                "genres": [names[i] for i in m.get("genre_ids", []) if i in names],
                "cast": [], "story": m.get("overview") or "No description available.",
                "poster": IMAGE + "w342" + m["poster_path"] if m.get("poster_path") else None,
                "scene": "signal", "date": released or None, "status": "listed" if released else "unconfirmed",
            })
        return movies

    def genres(self):
        if self.live:
            return sorted(self._genre_names().values())
        return sorted({g for m in MOVIES + UPCOMING for g in m["genres"]})

    def trending(self):
        if not self.live:
            return self._local(MOVIES)
        if self.industry == "All":
            return self._convert(_pages(self.key, "/trending/movie/week", {}))
        # TMDB's trending list cannot be filtered, so use popular recent releases.
        params = {"sort_by": "popularity.desc",
                  "primary_release_date.gte": (date.today() - timedelta(days=365)).isoformat(),
                  "primary_release_date.lte": date.today().isoformat(), **self._language()}
        return self._convert(_pages(self.key, "/discover/movie", params))

    def upcoming(self):
        if not self.live:
            return self._local(UPCOMING)
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        if self.industry == "All":
            params = {"region": "IN", "release_date.gte": tomorrow, "with_release_type": "2|3"}
        else:  # an India release filter would hide most films from other countries
            params = {"primary_release_date.gte": tomorrow, **self._language()}
        results = _pages(self.key, "/discover/movie", {"sort_by": "popularity.desc", **params})
        return self._convert([m for m in results if m.get("release_date", "") >= tomorrow])

    def search(self, query):
        if self.live:
            results = _pages(self.key, "/search/movie", {"query": query})
            language = INDUSTRIES.get(self.industry)
            return self._convert([m for m in results if language in (None, m.get("original_language"))])
        return self._local([m for m in MOVIES + UPCOMING if query.lower() in m["title"].lower()])

    def actors(self, query=""):
        """Return [{id, name, image}]."""
        if not self.live:
            return [{"id": name, "name": name, "image": art.portrait(name)}
                    for name in ACTORS if query.lower() in name.lower()]
        if query:
            people = _get(self.key, "/search/person", query=query)["results"]
        else:
            people = _get(self.key, "/person/popular")["results"]
        return [{"id": p["id"], "name": p["name"],
                 "image": IMAGE + "w185" + p["profile_path"] if p.get("profile_path") else art.portrait(p["name"])}
                for p in people if p.get("known_for_department") == "Acting"]

    def movies_of(self, actor):
        if self.live:
            params = {"with_cast": actor["id"], "sort_by": "popularity.desc", **self._language()}
            return self._convert(_pages(self.key, "/discover/movie", params, count=5))
        return self._local([m for m in MOVIES if actor["name"] in m["cast"]])

    def library(self):
        """Movies that recommendations and the description search choose from."""
        if not self.live:
            return self._local(MOVIES)
        jobs = []
        for page in range(1, 51):  # 50 pages; raise or lower to change how many movies load
            if self.industry == "All":
                jobs.append(("/movie/popular", {"page": page}))
                jobs.append(("/movie/top_rated", {"page": page}))
            else:
                jobs.append(("/discover/movie", {"page": page, "sort_by": "vote_count.desc",
                                                 **self._language()}))
        return self._convert(_download_library(self.key, jobs))

    def describe(self, text):
        movies = self.library()
        if not movies:
            return []
        documents = [f"{m['title']} {m['story']} {' '.join(m['genres'])} {m.get('tags', '')}" for m in movies]
        vectorizer = TfidfVectorizer(stop_words="english", sublinear_tf=True)
        matrix = vectorizer.fit_transform(documents)
        extra = " ".join(RELATED.get(word.strip(".,!?"), "") for word in text.lower().split())
        scores = cosine_similarity(vectorizer.transform([f"{text} {extra}"]), matrix)[0]
        return [movies[i] for i in scores.argsort()[::-1][:20] if scores[i] > 0]


def recommend(library, liked, watched, limit=8):
    """Rank unseen movies by the genres and actors they share with liked or watched ones."""
    seen = {m["id"] for m in liked + watched}
    scored = []
    for movie in library:
        if movie["id"] in seen:
            continue
        best, total, reason = 0, 0, ""
        for past, verb in [(m, "watched") for m in watched] + [(m, "liked") for m in liked]:
            score = (len(set(movie["genres"]) & set(past["genres"]))
                     + 2 * len(set(movie["cast"]) & set(past["cast"])))
            total += score
            if score > best:
                best, reason = score, f"Because you {verb} {past['title']}"
        if total:
            scored.append((total, movie.get("rating") or 0, movie, reason))
    scored.sort(key=lambda row: row[:2], reverse=True)
    return [(movie, reason) for _, _, movie, reason in scored[:limit]]
