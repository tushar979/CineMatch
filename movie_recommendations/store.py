"""Reads the editorial choices (Editor's Choice, Hidden Gems, scores, collections) from Supabase.

Movie details come from the stored TMDB data, so no extra TMDB call is made per movie.
Results are kept for 5 minutes. Call st.cache_data.clear() after an admin change."""
from datetime import date

import streamlit as st

import scores as scoring


@st.cache_data(ttl=300, show_spinner=False)
def _read(_db, table, query):
    return _db.select(table, dict(query))


def _rows(db, table, **params):
    """Rows from a table, or an empty list when the database is missing or has a problem."""
    if not db:
        return []
    try:
        return _read(db, table, tuple(sorted(params.items())))
    except RuntimeError:
        return []


def _movie(row):
    movie = dict((row.get("movies") or {}).get("details") or {})
    if not movie.get("id") or not movie.get("title"):
        return None
    for key, value in (("genres", []), ("story", ""), ("rating", None), ("year", None), ("scene", "signal"), ("cast", [])):
        movie.setdefault(key, value)
    return movie


def editors_choice(db):
    """Published picks in the order the admin chose: [{movie, category, note}]."""
    today = date.today().isoformat()
    rows = _rows(db, "editors_choice", select="category,introduction,reason,is_featured,position,movies(app_id,details)",
                 is_published="eq.true", or_=f"(publish_date.is.null,publish_date.lte.{today})",
                 order="position.asc,id.asc")
    picks = []
    for row in rows:
        movie = _movie(row)
        if movie:
            picks.append({"movie": movie, "category": row["category"], "featured": row["is_featured"],
                          "note": (row.get("introduction") or row.get("reason") or "").strip()})
    return picks


def hidden_gems(db):
    """Published gems, manually featured ones first, then the strongest eligibility score."""
    rows = _rows(db, "hidden_gems", select="status,eligibility,categories,description,movies(app_id,details)",
                 is_published="eq.true", status="in.(auto,featured)")
    rows.sort(key=lambda r: (r["status"] != "featured", -(float(r["eligibility"]) if r.get("eligibility") is not None else -1)))
    gems = []
    for row in rows:
        movie = _movie(row)
        if movie:
            gems.append({"movie": movie, "categories": row.get("categories") or [], "note": (row.get("description") or "").strip(),
                         "status": row["status"], "eligibility": row.get("eligibility")})
    return gems


def masterpieces(db):
    """Published scores of 95 or more, highest first: [{movie, score}]."""
    rows = _rows(db, "cinematic_scores", select="final_score,movies(app_id,details)", is_published="eq.true",
                 final_score="gte.95", order="final_score.desc")
    return [{"movie": m, "score": float(r["final_score"])} for r in rows if (m := _movie(r))]


def collection_changes(db, name):
    """Movies the admin added to a collection, and ids the admin hid from it."""
    rows = _rows(db, "collection_items", select="action,position,movies(app_id,details)",
                 collection=f"eq.{name}", order="position.asc,id.asc")
    added = [m for r in rows if r["action"] == "add" and (m := _movie(r))]
    hidden = {m["id"] for r in rows if r["action"] == "hide" and (m := _movie(r))}
    return added, hidden


def scores(db):
    """Published scores by movie id: {id: {final, explanation, provisional}}."""
    rows = _rows(db, "cinematic_scores", select="final_score,explanation,audience_provisional,movies(app_id)", is_published="eq.true")
    return {r["movies"]["app_id"]: {"final": float(r["final_score"]), "explanation": r.get("explanation") or "",
                                    "provisional": bool(r.get("audience_provisional"))} for r in rows if r.get("movies")}


def score_for_movie(db, app_id):
    """Fetch one stored, published LCES result instead of loading the score catalogue."""
    if not db:
        return None
    base_params = {
        "movies.app_id": f"eq.{app_id}",
        "is_published": "eq.true",
        "limit": "1",
    }
    try:
        rows = db.select("cinematic_scores", {
            "select": (
                "final_score,story,direction,cinematography,acting,originality,audience,impact,"
                "explanation,audience_provisional,audience_confidence_status,"
                "audience_confidence_details,score_status,method_version,inputs_used,"
                "critic_estimate,confidence_label,movies!inner(app_id)"
            ),
            **base_params,
        })
    except RuntimeError:
        try:
            rows = db.select("cinematic_scores", {
                "select": (
                    "final_score,story,direction,cinematography,acting,originality,audience,impact,"
                    "explanation,audience_provisional,audience_confidence_status,"
                    "audience_confidence_details,movies!inner(app_id)"
                ),
                **base_params,
            })
        except RuntimeError:
            rows = db.select("cinematic_scores", {
                "select": (
                    "final_score,story,direction,cinematography,acting,originality,audience,impact,"
                    "explanation,audience_provisional,movies!inner(app_id)"
                ),
                **base_params,
            })
    if not rows:
        return None
    row = rows[0]
    final = row.get("final_score")
    parameters = {
        key: float(row[key])
        for key in ("story", "direction", "cinematography", "acting", "originality", "audience", "impact")
        if row.get(key) is not None
    }
    provisional_flag = bool(row.get("audience_provisional"))
    confidence_status = row.get("audience_confidence_status") or (
        "provisional" if provisional_flag else "established"
    )
    score_status = row.get("score_status") or "Verified"
    is_provisional = score_status == "Provisional" or provisional_flag or confidence_status == "provisional"
    return {
        "final": float(final) if final is not None else None,
        "classification": scoring.classify(float(final), status=score_status) if final is not None else None,
        "status": score_status,
        "method_version": row.get("method_version"),
        "inputs_used": row.get("inputs_used") or {},
        "critic_estimate": row.get("critic_estimate"),
        "confidence": row.get("confidence_label") or confidence_status,
        "parameters": parameters,
        "explanation": row.get("explanation") or "",
        "provisional": is_provisional,
        "audience_confidence": confidence_status,
        "audience_confidence_details": row.get("audience_confidence_details") or {},
    }


def discovery_filter_metadata(db, app_ids):
    """Return stored score, Hidden Gems, and collected review-volume data for a movie batch."""
    if not db or not app_ids:
        return {}

    app_ids = list(dict.fromkeys(app_ids))
    movie_filter = f"in.({','.join(app_ids)})"
    result = {}

    try:
        score_rows = db.select("cinematic_scores", {
            "select": "final_score,score_status,movies!inner(app_id)",
            "movies.app_id": movie_filter,
            "is_published": "eq.true",
        })
    except RuntimeError:
        score_rows = db.select("cinematic_scores", {
            "select": "final_score,movies!inner(app_id)",
            "movies.app_id": movie_filter,
            "is_published": "eq.true",
        })
    for row in score_rows:
        movie = row.get("movies") or {}
        if movie.get("app_id") and row.get("final_score") is not None:
            entry = result.setdefault(movie["app_id"], {})
            entry["leep_score"] = float(row["final_score"])
            if row.get("score_status") == "Provisional":
                entry["leep_status"] = "Provisional"

    gem_rows = db.select("hidden_gems", {
        "select": "movies!inner(app_id)",
        "movies.app_id": movie_filter,
        "is_published": "eq.true",
    })
    for row in gem_rows:
        movie = row.get("movies") or {}
        if movie.get("app_id"):
            result.setdefault(movie["app_id"], {})["hidden_gem"] = True

    movie_rows = db.select("movies", {
        "select": "id,app_id",
        "app_id": movie_filter,
    })
    database_ids = {
        row["id"]: row["app_id"]
        for row in movie_rows
        if row.get("id") is not None and row.get("app_id")
    }
    if not database_ids:
        return result

    counts = {}
    offset = 0
    page_size = 1000
    try:
        while True:
            reviews = db.select("movie_audience_reviews", {
                "select": "movie_id",
                "movie_id": f"in.({','.join(str(movie_id) for movie_id in database_ids)})",
                "offset": str(offset),
                "limit": str(page_size),
            })
            for review in reviews:
                counts[review["movie_id"]] = counts.get(review["movie_id"], 0) + 1
            if len(reviews) < page_size:
                break
            offset += page_size
    except RuntimeError:
        # Older deployments may not have the optional LCES review table yet.
        return result

    for movie_id, count in counts.items():
        app_id = database_ids.get(movie_id)
        if app_id:
            result.setdefault(app_id, {})["review_count"] = count
    return result


def clear():
    """Forget the saved answers, so an admin change shows straight away."""
    _read.clear()