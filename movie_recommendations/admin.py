"""Administrator page: Editor's Choice. Every save re-checks the role in the database."""
from datetime import date

import streamlit as st

import gems
import omdb
from scores import PARAMETERS, classify, total, validate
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
            values[name] = columns[i % 2].number_input(f"{label} (×{weight:g})", 0.0, 10.0, float(row[name] or 0.0) if row else 0.0, 0.1,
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
        st.dataframe([{"Movie": r["movies"]["title"],
                       "Score": float(r["final_score"]) if r.get("final_score") is not None else None,
                       "Class": classify(float(r["final_score"])) if r.get("final_score") is not None else "Pending",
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


def _gems_tab(db, tmdb_key, owner, omdb_key):
    st.markdown("#### Automatic discovery")
    state = db.setting_get(gems.STATE_KEY) or {}
    if state.get("at"):
        st.caption(f"Last refresh: {state['at'][:16].replace('T', ' ')} UTC"
                   + (f" · checked {state['checked']}, added {state['added']}" if "added" in state else "")
                   + (f" · {state['message']}" if state.get("message") else ""))
    else:
        st.caption("No refresh yet. One runs by itself when a visitor arrives and the last one is over 24 hours old.")
    limits = gems.thresholds(db)
    with st.expander("Thresholds"):
        one, two, three = st.columns(3)
        new = {"tmdb_rating": one.number_input("Minimum TMDB rating", 0.0, 10.0, float(limits["tmdb_rating"]), 0.1, key="g_tr"),
               "tmdb_votes": int(two.number_input("Minimum TMDB votes", 0, 1000000, int(limits["tmdb_votes"]), 50, key="g_tv")),
               "tmdb_max_votes": int(three.number_input("Maximum TMDB votes (keeps it hidden)", 0, 10000000, int(limits["tmdb_max_votes"]), 500, key="g_tm")),
               "imdb_rating": one.number_input("Minimum IMDb rating", 0.0, 10.0, float(limits["imdb_rating"]), 0.1, key="g_ir"),
               "imdb_votes": int(two.number_input("Minimum IMDb votes", 0, 10000000, int(limits["imdb_votes"]), 500, key="g_iv")),
               "candidates": int(three.number_input("Films checked per refresh", 5, 200, int(limits["candidates"]), 5, key="g_c"))}
        if st.button("Save thresholds", key="g_save"):
            try:
                db.admin_setting(owner, gems.SETTINGS_KEY, new)
                st.success("Saved. They apply from the next refresh.")
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))
    if st.button("Refresh now", type="primary", key="g_refresh"):
        with st.spinner("Looking for Hidden Gems. This can take a minute."):
            added, message = gems.refresh(db, tmdb_key, omdb_key)
        store.clear()
        st.success(message) if added else st.info(message)
    st.markdown("#### Hidden Gems")
    rows = db.gems_list(owner)
    if not rows:
        st.caption("None yet.")
    for row in rows:
        movie = row.get("movies") or {}
        name, status, act = st.columns([5, 2, 3], vertical_alignment="center")
        facts = (movie.get("details") or {}).get("gem") or {}
        name.markdown(f"**{movie.get('title', 'Unknown')}** · {', '.join(row.get('categories') or [])}  \n"
                      f"IMDb {facts.get('imdb_rating', '?')} · rank {row.get('eligibility')}")
        status.caption(row["status"].capitalize() + ("" if row["is_published"] else " · hidden"))
        choice = act.selectbox("Set", ["auto", "featured", "excluded"], index=["auto", "featured", "excluded"].index(row["status"]),
                               key=f"g_{row['movie_id']}", label_visibility="collapsed")
        if choice != row["status"]:
            try:
                db.gem_update(owner, row["movie_id"], status=choice)
                store.clear()
                st.rerun()
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))


def _collections_tab(db, catalog, owner):
    name = st.radio("Collection", ["World Cinema", "Indian Cinema"], horizontal=True, key="col_name")
    st.caption("Each collection fills itself from TMDB's top-rated films. Add films it missed, or hide ones you do not want.")
    try:
        rows = db.collection_list(owner, name)
    except RuntimeError:
        st.error("The database could not be reached.")
        return
    added = [r for r in rows if r["action"] == "add"]
    hidden = [r for r in rows if r["action"] == "hide"]

    st.markdown("#### Add a film")
    movie = _picker(catalog, "col_add", skip={(r.get("movies") or {}).get("app_id") for r in added})
    if movie:
        order = st.number_input("Display order (1 = first)", 1, 999, len(added) + 1, key="col_order")
        if st.button("Add to collection", type="primary", key="col_add_btn"):
            try:
                db.collection_set(owner, name, movie, "add", order)
                store.clear()
                st.success(f"{movie['title']} added.")
                st.rerun()
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))

    st.markdown("#### Added by you")
    if not added:
        st.caption("Nothing added yet.")
    for pos, row in enumerate(added):
        title = (row.get("movies") or {}).get("title", "Unknown")
        label, up, down, remove = st.columns([6, 1, 1, 2], vertical_alignment="center")
        label.markdown(f"**{title}** · order {row['position']}")
        for button, step, other in ((up, -1, "▲"), (down, 1, "▼")):
            target = pos + step
            if button.button(other, key=f"col_{step}_{row['id']}", disabled=not 0 <= target < len(added)):
                try:
                    neighbour = added[target]
                    db.collection_move(owner, row["id"], neighbour["position"] if neighbour["position"] != row["position"] else row["position"] + step)
                    db.collection_move(owner, neighbour["id"], row["position"])
                    store.clear()
                    st.rerun()
                except (PermissionError, RuntimeError) as error:
                    st.error(str(error))
        if remove.button("Remove", key=f"col_rm_{row['id']}", width="stretch"):
            try:
                db.collection_remove(owner, row["id"])
                store.clear()
                st.rerun()
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))

    st.markdown("#### Hide a film from the automatic list")
    hidden_ids = {(r.get("movies") or {}).get("app_id") for r in hidden}
    try:
        automatic = [m for m in catalog.vault_list(name, 2) if m["id"] not in hidden_ids][:60]
    except RuntimeError as error:
        automatic = []
        st.error(str(error))
    if automatic:
        index = st.selectbox("Film", range(len(automatic)), key="col_hide_choice",
                             format_func=lambda i: f"{automatic[i]['title']} ({automatic[i]['year'] or 'year unknown'})")
        if st.button("Hide from this collection", key="col_hide_btn"):
            try:
                db.collection_set(owner, name, automatic[index], "hide")
                store.clear()
                st.rerun()
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))
    st.markdown("#### Hidden by you")
    if not hidden:
        st.caption("Nothing hidden.")
    for row in hidden:
        title = (row.get("movies") or {}).get("title", "Unknown")
        label, show = st.columns([6, 2], vertical_alignment="center")
        label.markdown(f"**{title}**")
        if show.button("Show again", key=f"col_show_{row['id']}", width="stretch"):
            try:
                db.collection_remove(owner, row["id"])
                store.clear()
                st.rerun()
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))


def _stats_tab(db, owner):
    try:
        data = db.stats(owner)
    except RuntimeError:
        st.error("The database could not be reached.")
        return
    one, two, three, four = st.columns(4)
    one.metric("Users", data["users"])
    two.metric("Likes", data["likes"])
    three.metric("Watched", data["watched"])
    four.metric("Reminders", data["reminders"])
    one, two, three = st.columns(3)
    one.metric("Editor's Choice picks", data["picks"])
    two.metric("Hidden Gems (auto / featured)", f"{data['gems']['auto']} / {data['gems']['featured']}")
    three.metric("Hidden Gems excluded", data["gems"]["excluded"])
    st.markdown("#### Search and indexing")
    one, two, three, four = st.columns(4)
    one.metric("Average search", f"{data['search_average_ms']} ms")
    two.metric("Median search", f"{data['search_median_ms']} ms")
    three.metric("Search cache hit rate", f"{data['search_cache_hit_rate']}%")
    four.metric("Indexed movies", data["indexed_movies"])
    one, two, three, four = st.columns(4)
    one.metric("Pending jobs", data["pending_jobs"])
    two.metric("Failed jobs", data["failed_jobs"])
    three.metric("Pending index work", data["index_pending"])
    four.metric("Failed index work", data["index_failed"])
    st.markdown("#### API usage")
    st.dataframe([
        {
            "Provider": provider.upper(),
            "Requests": usage["requests"],
            "Failed": usage["failed"],
            "Cache hits": usage["cache_hits"],
        }
        for provider, usage in data["api_usage"].items()
    ], hide_index=True, width="stretch")
    st.caption(f"Measured from the latest {data['search_count']} search events. "
               f"{data['search_failed_requests']} failed search requests recorded.")
    st.markdown("#### Most liked movies")
    if data["top_liked"]:
        st.dataframe([{"Movie": t, "Likes": n} for t, n in data["top_liked"]], hide_index=True, width="stretch")
    else:
        st.caption("No likes yet.")


def _movies_tab(db, owner):
    st.caption("Movies saved by the site (liked, picked or found as gems). Hiding one removes it from public Editor's Choice, Hidden Gems and collections.")
    query = st.text_input("Search saved movies", key="mv_q")
    try:
        rows = db.movies_list(owner, query)
    except RuntimeError:
        st.error("The database could not be reached.")
        return
    if not rows:
        st.caption("No movies found.")
    for row in rows:
        name, action = st.columns([6, 2], vertical_alignment="center")
        name.markdown(f"**{row['title']}** ({row.get('release_year') or 'year unknown'})" + ("" if row["is_published"] else " · hidden"))
        label = "Hide" if row["is_published"] else "Show"
        if action.button(label, key=f"mv_{row['id']}", width="stretch"):
            try:
                db.movie_publish(owner, row["id"], not row["is_published"])
                store.clear()
                st.rerun()
            except (PermissionError, RuntimeError) as error:
                st.error(str(error))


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
    scores_tab, picks_tab, gems_tab, collections_tab, movies_tab, stats_tab = st.tabs(
        ["LEEP Scores", "Editor's Choice", "Hidden Gems", "Collections", "Movies", "Statistics"])
    with scores_tab:
        _scores_tab(db, catalog, owner, omdb_key)
    with picks_tab:
        _picks_tab(db, catalog, owner)
    with gems_tab:
        _gems_tab(db, catalog.key, owner, omdb_key)
    with collections_tab:
        _collections_tab(db, catalog, owner)
    with movies_tab:
        _movies_tab(db, owner)
    with stats_tab:
        _stats_tab(db, owner)