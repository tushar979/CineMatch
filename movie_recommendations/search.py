"""Exact and semantic search helpers for CineMatch."""

import hashlib
import math
import time

import requests


EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIMENSION = 768
_embedding_cache = {}


def normalize(text):
    return " ".join(str(text).lower().split())


def query_hash(text, industry="All"):
    payload = f"{normalize(text)}\0{industry}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _normalize(vector):
    length = math.sqrt(sum(float(value) * float(value) for value in vector))
    if length <= 0:
        raise RuntimeError("Gemini returned an empty embedding")
    return [float(value) / length for value in vector]


def embed_text(key, text, task_type):
    """Create one normalized 768-dimensional embedding for a query or document."""
    if not key:
        raise RuntimeError("Gemini key missing")
    cache_key = (task_type, normalize(text))
    now = time.time()
    cached = _embedding_cache.get(cache_key)
    if cached and now - cached[0] < 86400:
        return cached[1]

    try:
        response = requests.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{EMBEDDING_MODEL}:embedContent",
            headers={"x-goog-api-key": key},
            json={
                "model": f"models/{EMBEDDING_MODEL}",
                "content": {"parts": [{"text": text}]},
                "taskType": task_type,
                "outputDimensionality": EMBEDDING_DIMENSION,
            },
            timeout=(5, 15),
        )
        response.raise_for_status()
        data = response.json()
        values = data["embedding"]["values"]
        if len(values) != EMBEDDING_DIMENSION:
            raise RuntimeError(
                f"Unexpected {EMBEDDING_MODEL} dimension: got {len(values)}, "
                f"expected {EMBEDDING_DIMENSION}"
            )
        embedding = _normalize(values)
        _embedding_cache[cache_key] = (now, embedding)
        return embedding
    except (requests.Timeout, requests.ConnectionError) as error:
        raise RuntimeError("Gemini embeddings are unavailable") from error
    except requests.RequestException as error:
        status = getattr(error.response, "status_code", None)
        raise RuntimeError(
            f"Gemini embedding request failed ({status or type(error).__name__})"
        ) from error
    except (KeyError, TypeError, ValueError) as error:
        raise RuntimeError("Gemini returned an invalid embedding") from error


def semantic_search(database, gemini_key, text, industry="All", limit=20):
    """Use cached database search results, then Gemini only when needed."""
    hashed = query_hash(text, industry)
    cached = database.search_cache_get(hashed, industry, "semantic") if database else None
    if cached is not None:
        if database:
            database.api_usage_event("gemini", "embed_query", 0, success=True,
                                     cache_hit=True)
        return cached, True

    started = time.time()
    try:
        embedding = embed_text(gemini_key, text, "RETRIEVAL_QUERY")
        if database:
            database.api_usage_event(
                "gemini", "embed_query",
                int((time.time() - started) * 1000),
                success=True,
            )
    except RuntimeError as error:
        if database:
            database.api_usage_event(
                "gemini", "embed_query",
                int((time.time() - started) * 1000),
                success=False,
                failed_count=1,
                error_code=type(error).__name__,
            )
        raise
    rpc_started = time.time()
    rows = database.semantic_matches(embedding, limit) if database else []
    if database:
        database.api_usage_event(
            "supabase", "match_movie_embeddings",
            int((time.time() - rpc_started) * 1000),
            success=True,
        )
    result = [
        {
            "movie_id": row["movie_id"],
            "app_id": row["app_id"],
            "title": row["title"],
            "release_year": row["release_year"],
            "poster_url": row["poster_url"],
            "score": row["similarity_score"],
        }
        for row in rows
    ]
    if database:
        database.search_cache_put(hashed, industry, "semantic", result)
    return result, False
