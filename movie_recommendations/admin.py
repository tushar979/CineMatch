"""Administrator page: Editor's Choice. Every save re-checks the role in the database."""
from datetime import date

import streamlit as st

import omdb
import store

CATEGORIES = ["Editor's Pick", "Movie of the Week", "Underrated Recommendation", "Must-Watch Cinema",
              "World Cinema Spotlight", "Indian Cinema Spotlight", "Director's Recommendation", "Personal Favourite"]


def _picker(catalog, key, skip=()):
    query = st.text_input("Search for a movie", key=f"{key}_query",
                          placeholder="Type a title, or leave empty to see trending films")
    try:
        found = catalog.search(query.strip()) if query.strip() else catalog.trending()
    except RuntimeError as error:
        st.error(str(error))
        return None
    found = [m for m in found if m["id"] not in skip][:20]
    if not found:
        st.info("No movies found.")
        return None
    index = st.selectbox("Movie", range(len(found)), key=f"{key}_choice",
                         format_func=lambda i: f"{found[i]['title']} ({found[i]['year'] or 'year unknown'})")
    return found[index]


def _guides(catalog, db, omdb_key, movie):
    """TMDB and OMDb figures, shown beside the form as a guide only."""
    votes = f" from {movie['votes']:,} votes" if movie.get("votes") else ""
    st.caption(f"TMDB rating: {movie['rating'] or 'none'}{votes}. A guide only. Your score is separate.")
    try:
        found = omdb.for_movie(catalog, db, omdb_key, movie)
    except RuntimeError as error:
        st.caption(str(error))
        return
    if found and omdb.describe(found):
        st.caption(omdb.describe(found) + " (OMDb)")
    elif omdb_key:
        st.caption("OMDb has no ratings for this film.")


def _scores_tab(db, catalog, owner, omdb_key):
    rows = db.scores_list(owner)
    existing = {r["movies"]["app_id"]: r for r in rows if r.get("movies")}
    movie = _picker(catalog, "sc", skip=() if st.session_state.get("sc_query") else existing)
    if movie:
        row = existing.get(movie["id"])
        st.markdown(f"### {movie['title']}")
        _guides(catalog, db, omdb_key, movie)
        values, columns = {}, st.columns(2)
        for i, (name, label, weight) in enumerate(PARAMETERS):
            values[name] = columns[i % 2].number_input(f"{label} (×{weight:g})", 0.0, 10.0, float(row[name]) if row else 0.0, 0.1,
                                                       format="%.1f", key=f"sc_{movie['id']}_{name}")
        final = total(values)
        st.metric("Final score", f"{final:g} / 100", classify(final), delta_color="off")
        explanation = st.text_area("Editorial explanation (shown on the movie page)", value=(row or {}).get("explanation") or "",
                                   max_chars=2000, key=f"sc_{movie['id']}_why")
        provisional = st.checkbox("Audience Appreciation is provisional (not enough reliable audience data)",
                                  value=bool(row and row["audience_provisional"]), key=f"sc_{movie['id']}_prov")
        published = st.checkbox("Publish this score", value=bool(row and row["is_published"]), key=f"sc_{movie['id']}_pub")
        save, remove = st.columns(2)
        if save.button("Save score", type="primary", width="stretch", key="sc_save"):
            try:
                db.save_score(owner, movie, validate(values), explanation.strip(), provisional, published)
                store.clear()
                st.success("Score saved." + (" It is public." if published else " It is not public yet."))
            except ValueError as error:
                st.error(str(error))
            except PermissionError as error:
                st.error(str(error))
            except RuntimeError:
                st.error("The database could not be reached. Nothing was saved.")
        if row and remove.button("Delete this score", width="stretch", key="sc_delete"):
            try:
                db.delete_score(owner, row["movie_id"])
                store.clear()
                st.success("Score deleted. The movie itself is untouched.")
            except (PermissionError, RuntimeError) as error:
                st.error(str(error) if isinstance(error, PermissionError) else "The database could not be reached.")
    st.markdown("#### Scored movies")
    if rows:
        st.dataframe([{"Movie": r["movies"]["title"], "Score": float(r["final_score"]), "Class": classify(float(r["final_score"])),
                       "Published": r["is_published"], "Provisional audience": r["audience_provisional"]}
                      for r in rows if r.get("movies")], hide_index=True, width="stretch")
    else:
        st.caption("No scores yet. Search for a movie above to add the first.")


def _picks_tab(db, catalog, owner):
    movie = _picker(catalog, "ec")
    if movie:
        st.markdown(f"### {movie['title']}")
        category = st.selectbox("Category", CATEGORIES, key="ec_category")
        intro = st.text_area("Short, spoiler-free introduction", max_chars=600, key=f"ec_{movie['id']}_intro")
        reason = st.text_area("Why this film was selected", max_chars=1000, key=f"ec_{movie['id']}_reason")
        left, right = st.columns(2)
        dated = left.checkbox("Set a publication date", key="ec_dated")
        when = right.date_input("Publication date", value=date.today(), disabled=not dated, key="ec_date")
        one, two, three = st.columns(3)
        featured = one.checkbox("Feature on the homepage", key="ec_featured")
        published = two.checkbox("Publish", value=True, key="ec_published")
        position = three.number_input("Display order (1 = first)", 1, 999, 1, key="ec_position")
        if st.button("Save selection", type="primary", key="ec_save"):
            try:
                db.save_pick(owner, movie, {"category": category, "introduction": intro.strip() or None,
                                            "reason": reason.strip() or None, "publish_date": when.isoformat() if dated else None,
                                            "is_featured": featured, "is_published": published, "position": int(position)})
                store.clear()
                st.success("Selection saved.")
            except PermissionError as error:
                st.error(str(error))
            except RuntimeError:
                st.error("The database could not be reached. Nothing was saved.")
    st.markdown("#### Current selections")
    picks = db.picks_list(owner)
    if not picks:
        st.caption("No selections yet.")
    for pick in picks:
        title = (pick.get("movies") or {}).get("title", "Unknown")
        name, order, show, remove = st.columns([5, 2, 2, 2], vertical_alignment="center")
        name.markdown(f"**{title}** · {pick['category']}  \n{'Published' if pick['is_published'] else 'Not published'}"
                      f"{' · Featured' if pick['is_featured'] else ''} · order {pick['position']}")
        earlier, later = order.columns(2)
        for button, step, label in ((earlier, -1, "▲"), (later, 1, "▼")):
            if button.button(label, key=f"ec_move_{pick['id']}_{step}", help="Move earlier" if step < 0 else "Move later"):
                db.update_pick(owner, pick["id"], position=max(1, pick["position"] + step))
                store.clear()
                st.rerun()
        if show.button("Unpublish" if pick["is_published"] else "Publish", key=f"ec_pub_{pick['id']}"):
            db.update_pick(owner, pick["id"], is_published=not pick["is_published"])
            store.clear()
            st.rerun()
        if remove.button("Remove", key=f"ec_del_{pick['id']}", help="Removes the selection only. The movie is kept."):
            db.delete_pick(owner, pick["id"])
            store.clear()
            st.rerun()


def render(db, catalog, owner, omdb_key):
    st.markdown('<div class="title">Administration</div>', unsafe_allow_html=True)
    try:
        allowed = bool(db) and db.is_admin(owner)
    except RuntimeError:
        st.error("The database could not be reached.")
        return
    if not allowed:
        st.error("Only administrators can open this page.")
        return
    (picks_tab,) = st.tabs(["Editor's Choice"])
    with picks_tab:
        _picks_tab(db, catalog, owner)