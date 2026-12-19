"""Optional scheduled worker for gradual movie embedding indexing.

This module is not started by Streamlit pages or visitor sessions. Run it from a
Supabase or platform scheduled worker with a stable owner name.
"""

import hashlib
import os
import socket

import streamlit as st

from db import Database
import search


def _owner_name():
    return os.environ.get("CINEMATCH_WORKER_OWNER") or socket.gethostname()


def _setting(name):
    value = os.environ.get(name, "").strip()
    if value:
        return value
    try:
        return str(st.secrets[name]).strip()
    except Exception as error:
        raise RuntimeError(f"{name} must be configured for the embedding worker.") from error


def run_once(max_jobs=10):
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass
    database = Database(
        _setting("SUPABASE_URL"),
        _setting("SUPABASE_KEY"),
    )
    gemini_key = _setting("GEMINI_API_KEY")
    owner = _owner_name()
    processed = 0
    database.enqueue_movies_for_indexing()

    for _ in range(max_jobs):
        jobs = database.claim_movie_index_job(owner)
        if not jobs:
            break
        job = jobs[0]
        movie_id = job["movie_id"]
        try:
            rows = database._call(
                "GET",
                "movies",
                {
                    "id": f"eq.{movie_id}",
                    "select": "title,release_year,overview,details",
                },
            )
            if not rows:
                raise RuntimeError("Indexed movie no longer exists")
            row = rows[0]
            text = " ".join(filter(None, (
                f"title: {row['title']}",
                f"year: {row.get('release_year') or 'unknown'}",
                f"text: {row.get('overview') or ''}",
            )))
            content_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
            embedding = search.embed_text(gemini_key, text, "RETRIEVAL_DOCUMENT")
            database.finish_movie_index_job(
                movie_id,
                "indexed",
                embedding=embedding,
                embedding_model=search.EMBEDDING_MODEL,
                embedding_hash=content_hash,
            )
        except (RuntimeError, ValueError, KeyError, TypeError) as error:
            database.finish_movie_index_job(movie_id, "failed", error=type(error).__name__)
        processed += 1
    return processed


if __name__ == "__main__":
    print(f"Processed {run_once()} embedding jobs")
