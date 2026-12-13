import json
from datetime import date
from html import escape
from pathlib import Path

import streamlit as st

import art
from catalog import INDUSTRIES, Catalog, recommend
from components import grid, store

st.set_page_config(page_title="CineMatch", page_icon="🎬", layout="wide", initial_sidebar_state="auto")
css = (Path(__file__).parent / "styles.css").read_text(encoding="utf-8")
st.markdown(f"<style>{css}</style>", unsafe_allow_html=True)

PAGES = [("Home", "🏠"), ("Trending", "🔥"), ("For You", "✨"), ("By Actor", "⭐"),
         ("By Description", "🔍"), ("Upcoming", "🗓️"), ("Liked Movies", "♥")]
state = st.session_state
for name, default in [("page", "Home"), ("loaded", False), ("liked", {}), ("watched", {}),
                      ("reminders", {}), ("detail", None), ("actor", None), ("storage_ok", True)]:
    state.setdefault(name, default)


# ---------- saved data (kept in this browser only) ----------
def load_saved(saved):
    if saved is None or state.loaded:
        return
    state.storage_ok = not saved.get("unavailable")
    for name in ("liked", "watched", "reminders"):
        state[name] = {**saved.get(name, {}), **state[name]}
    state.loaded = True


def toggle(collection, movie):
    items = dict(state[collection])
    if movie["id"] in items:
        del items[movie["id"]]
    else:
        items[movie["id"]] = movie
    state[collection] = items


# ---------- navigation and actions ----------
def go(page):
    state.page = page
    state.detail = None


def close_detail():
    state.detail = None


def on_card(movies):
    by_id = {m["id"]: m for m in movies}

    def act(kind, movie_id):
        movie = by_id.get(movie_id)
        if not movie:
            return
        if kind == "open":
            state.detail = movie
        else:
            toggle("liked" if kind == "like" else "reminders", movie)

    return act


# ---------- building blocks ----------
def html(text):
    st.markdown(text, unsafe_allow_html=True)


def release_text(movie):
    day, status = movie.get("date"), movie.get("status")
    if not day or status == "unconfirmed":
        return "Release date not confirmed"
    day = date.fromisoformat(day)
    if status == "approximate":
        return f"Around {day:%B %Y} (approximate)"
    return f"{'Listed for' if status == 'listed' else 'Expected'} {day.day} {day:%b %Y}"


def cards(key, movies, reasons=None, upcoming=False):
    if not movies:
        st.info("No movies to show. Try a different search or filter.")
        return
    items = []
    for m in movies:
        meta = release_text(m) if upcoming else str(m["year"] or "Year unknown")
        if m["genres"]:
            meta += " · " + ", ".join(m["genres"][:2])
        story = m["story"] if len(m["story"]) <= 110 else m["story"][:107].rsplit(" ", 1)[0] + "..."
        items.append({"id": m["id"], "title": m["title"], "image": art.poster(m), "meta": meta,
                      "rating": None if upcoming else m["rating"], "story": story if upcoming else "",
                      "reason": (reasons or {}).get(m["id"], ""),
                      "liked": m["id"] in state.liked, "reminded": m["id"] in state.reminders})
    grid(f"grid_{key}", items, on_card(movies), remind=upcoming)


def shelf(title):
    html(f'<div class="shelf">{escape(title)}</div>')


def genre_filter(movies, key):
    genre = st.pills("Genre", ["All"] + catalog.genres(), default="All", key=key) or "All"
    return [m for m in movies if genre == "All" or genre in m["genres"]]


def picked_for_you(key, limit):
    liked, watched = list(state.liked.values()), list(state.watched.values())
    if not liked and not watched:
        st.info("Nothing to personalise from yet. Like a movie (♡), or open one and choose "
                "**Mark as watched**, and recommendations will appear here.")
        return False
    picks = recommend(catalog.library(), liked, watched, limit)
    st.caption("Based on the likes and watched movies saved in this browser, matched by genre and actor.")
    cards(key, [m for m, _ in picks], {m["id"]: why for m, why in picks})
    return True


@st.dialog("Movie details", width="large", on_dismiss=close_detail)
def details(movie):
    left, right = st.columns([1, 2])
    left.markdown(f'<img src="{art.poster(movie)}" alt="Poster of {escape(movie["title"])}" '
                  'style="width:100%;max-width:260px;border-radius:10px">', unsafe_allow_html=True)
    with right:
        st.subheader(movie["title"])
        score = f"★ {movie['rating']}" if movie["rating"] else "Not yet rated"
        st.write(f"{movie['year'] or release_text(movie)} · {score}")
        st.write("**Genre:** " + (", ".join(movie["genres"]) or "Not listed"))
        st.write(movie["story"])
        liked = movie["id"] in state.liked
        with st.container(key="liked_button" if liked else "like_button"):
            st.button("♥ Liked" if liked else "♡ Like", on_click=toggle, args=("liked", movie), key="d_like")
        upcoming = bool(movie.get("date") and movie["date"] > date.today().isoformat()) or movie.get("status") == "unconfirmed"
        if not upcoming:
            seen = movie["id"] in state.watched
            st.button("✓ Watched" if seen else "Mark as watched", on_click=toggle, args=("watched", movie), key="d_seen")
        if st.button("Close", key="d_close"):
            close_detail()
            st.rerun()
    # A button inside a dialog reruns only the dialog, so refresh the page when saved data changed.
    if snapshot() != state.rendered:
        st.rerun()


def snapshot():
    return json.dumps([sorted(state[n]) for n in ("liked", "watched", "reminders")])


# ---------- sidebar ----------
with st.sidebar:
    html('<div class="logo">🎬 Cine<span>Match</span></div>')
    for label, icon in PAGES:
        count = f"  ({len(state.liked)})" if label == "Liked Movies" and state.liked else ""
        st.button(f"{icon}  {label}{count}", key=f"nav_{label}", on_click=go, args=(label,),
                  type="primary" if state.page == label else "tertiary", width="stretch")
    industry = st.selectbox("Industry", ["All"] + list(INDUSTRIES), key="industry")
    try:
        secret = st.secrets["TMDB_KEY"]
    except Exception:
        secret = ""
    with st.expander("Use real movie data"):
        typed = st.text_input("TMDB API key", type="password", key="tmdb_key",
                              help="Free for non-commercial use from themoviedb.org")
    catalog = Catalog(secret or typed, industry)
    if catalog.live:
        st.caption("This product uses the TMDB API but is not endorsed or certified by TMDB.")
    st.caption("Likes, watched movies and reminders are saved in this browser only. They do not sync.")

if not catalog.live:
    html('<span class="sample">SAMPLE DATA · fictional movies and drawn artwork</span>')
if not state.storage_ok:
    st.warning("This browser is blocking local storage, so likes and reminders will be lost on reload.")
state.rendered = snapshot()


# ---------- pages ----------
def home():
    html('<div class="hero"><div class="title">Find your next favourite film</div>'
         '<div class="sub">Search by title, or explore by actor, story or mood.</div></div>')
    query = st.text_input("Search movies", placeholder="Type a movie title", key="search")
    if query.strip():
        shelf(f"Results for “{query.strip()}”")
        cards("home_search", catalog.search(query.strip()))
        return
    one, two = st.columns(2)
    one.button("⭐  Explore by actor", on_click=go, args=("By Actor",), width="stretch")
    two.button("🔍  Find by description", on_click=go, args=("By Description",), width="stretch")
    shelf("Trending Now")
    cards("home_trending", genre_filter(catalog.trending(), "home_genre")[:6])
    shelf("Picked for You")
    picked_for_you("home_picks", 6)
    shelf("Coming Soon")
    cards("home_soon", catalog.upcoming()[:6], upcoming=True)


def trending():
    html('<div class="title">Trending</div><div class="sub">Choose “All” to see every trending movie.</div>')
    cards("trending", genre_filter(catalog.trending(), "trend_genre"))


def for_you():
    html('<div class="title">For You</div>')
    if not picked_for_you("for_you", 12):
        shelf("Popular picks to start with (not personalised)")
        cards("starters", catalog.trending()[:6])


def by_actor():
    html('<div class="title">By Actor</div>')
    actor = state.actor
    if actor and str(actor["id"]).isdigit() != catalog.live:  # chosen from the other data source
        actor = state.actor = None
    if actor:
        html(f'<div class="picked"><img src="{actor["image"]}" alt="Portrait of {escape(actor["name"])}">'
             f'<div><small>SELECTED ACTOR</small>{escape(actor["name"])}</div></div>')
        st.button("← Change actor", on_click=lambda: state.update(actor=None))
        cards("actor_movies", catalog.movies_of(actor))
        return
    query = st.text_input("Search actors", placeholder="Type a name", key="actor_query")
    people = catalog.actors(query.strip())
    if not people:
        st.info("No actor matches that name. Clear the search to see popular actors.")
        return

    def choose(_, actor_id):
        state.actor = next((p for p in people if p["id"] == actor_id), None)

    grid("people", [{**p, "selected": False} for p in people], choose, people=True)


def by_description():
    html('<div class="title">By Description</div><div class="sub">Describe the film you feel like watching.</div>')
    with st.form("describe"):
        text = st.text_area("Your request", placeholder="a tense mystery with a surprising ending")
        if st.form_submit_button("Find matching films", type="primary"):
            state.request = text.strip()
    request = state.get("request")
    if request is None:
        return
    if not request:
        st.warning("Write a short description first.")
        return
    with st.spinner("Matching..."):
        results = catalog.describe(request)
    source = "popular TMDB movies" if catalog.live else "the sample movies"
    st.caption(f"Simple word matching over {source}. It is not an AI service and matches English words only.")
    if results:
        cards("described", results)
    else:
        st.info("No match found. Try other words, such as mystery, friendship or road trip.")


def upcoming():
    html('<div class="title">Upcoming</div><div class="sub">Remind me saves your interest. It does not send notifications.</div>')
    movies = catalog.upcoming()
    month = lambda m: f"{date.fromisoformat(m['date']):%B %Y}" if m.get("date") else "Unconfirmed"
    order = sorted(movies, key=lambda m: m.get("date") or "9999")
    one, two = st.columns(2)
    chosen = one.selectbox("Release month", ["All months"] + list(dict.fromkeys(map(month, order))))
    genre = two.selectbox("Genre", ["All genres"] + catalog.genres())
    cards("upcoming", [m for m in order if (chosen == "All months" or month(m) == chosen)
                       and (genre == "All genres" or genre in m["genres"])], upcoming=True)
    gone = [m for i, m in state.reminders.items() if i not in {m["id"] for m in movies}]
    if gone:
        shelf("Other saved reminders")
        cards("old_reminders", gone, upcoming=True)


def liked_movies():
    html('<div class="title">Liked Movies</div>')
    if state.liked:
        cards("liked", list(state.liked.values()))
    else:
        st.info("No liked movies yet. Press ♡ on any movie to save it here.")
        st.button("Browse trending", on_click=go, args=("Trending",), type="primary")


if not state.loaded:
    st.caption("Loading your saved movies...")
try:
    {"Home": home, "Trending": trending, "For You": for_you, "By Actor": by_actor,
     "By Description": by_description, "Upcoming": upcoming, "Liked Movies": liked_movies}[state.page]()
    if state.detail:
        details(state.detail)
except RuntimeError as error:
    st.error(str(error))
    st.button("Try again")

# Runs last, so it saves the newest changes. Nothing is written until the old data has been read.
store({n: state[n] for n in ("liked", "watched", "reminders")} if state.loaded else None, load_saved)