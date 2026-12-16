"""Reads the editorial choices (Editor's Choice, Hidden Gems, scores, collections) from Supabase.

Movie details come from the stored TMDB data, so no extra TMDB call is made per movie.
Results are kept for 5 minutes. Call st.cache_data.clear() after an admin change."""
from datetime import date

import streamlit as st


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


def clear():
    """Forget the saved answers, so an admin change shows straight away."""
    _read.clear()