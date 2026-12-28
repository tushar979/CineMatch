yedyimport json
import time
from datetime import date
from html import escape
from pathlib import Path
from urllib.parse import quote_plus

import streamlit as st

import art
import catalog as catalog_module
from catalog import INDUSTRIES, Catalog, mixed_picks
from components import grid, lazy_gate, store as browser_store
from auth import account_box, require_login
from brand import BRAND, favicon, logo, theme_css
import admin
import gems
import omdb
import ratings
import store
import search as movie_search
from db import NAMES, Database
from discovery import personal_picks, search_people, series_of

st.set_page_config(page_title=BRAND, page_icon=favicon(), layout="wide", initial_sidebar_state="auto")
css = (Path(__file__).parent / "styles.css").read_text(encoding="utf-8")
mode = "light" if st.query_params.get("theme") == "light" else "dark"
st.markdown(f"<style>{theme_css(mode)}\n{css}</style>", unsafe_allow_html=True)

PAGES = [("Home", "🏠"), ("Trending", "🔥"), ("For You", "✨"), ("By Actor", "⭐"),
         ("By Description", "🔍"), ("Upcoming", "🗓️"), ("Liked Movies", "♥")]
state = st.session_state
for name, default in [("page", "Home"), ("loaded", False), ("liked", {}), ("watched", {}),
                      ("reminders", {}), ("detail", None), ("actor", None), ("storage_ok", True)]:
    state.setdefault(name, default)


# ---------- login: nothing below runs for visitors who are not logged in ----------
def switch_mode():
    st.query_params["theme"] = "dark" if mode == "light" else "light"


owner = require_login(mode, switch_mode)


# ---------- saved data ----------
# Signed-in users are saved in the database (when its settings exist). Guests are saved in the browser.
database = None
if owner:
    try:
        database = Database(st.secrets["SUPABASE_URL"], st.secrets["SUPABASE_KEY"])
    except Exception:
        pass
db_problem = False
if database and "synced" not in state:
    try:
        state.role = database.sign_in(owner, st.user.get("email"), st.user.get("name"))
        remote = database.load(owner)
        for name in NAMES:
            state[name] = {**remote[name], **state[name]}
        state.synced = remote
        state.loaded = True
    except RuntimeError:
        db_problem = True


def save_to_database():
    now = {name: dict(state[name]) for name in NAMES}
    if "synced" not in state or now == state.synced:
        return
    try:
        merged = database.save(owner, state.synced, now)
    except RuntimeError:
        st.warning("Your latest change could not be saved yet. It will be tried again on your next click.")
        return
    state.synced = merged
    if merged != now:  # something was added or removed on another device
        for name in NAMES:
            state[name] = dict(merged[name])
        st.rerun()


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
        if kind in ("open", "trailer"):
            state.detail = movie
            state.play = kind == "trailer"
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


def imdb_ratings(movies):
    """Look up IMDb ratings for the cards about to be drawn, spending at most about 3 seconds per page view."""
    if not (catalog.live and omdb_key) or state.get("rating_wait", 0) <= 0:
        return
    state.rating_wait -= ratings.prefetch(
        secret, omdb_key, movies, min(state.rating_wait, 2.5), db=database
    )


def cards(key, movies, reasons=None, upcoming=False, fill="all"):
    if not movies:
        st.info("No movies to show. Try a different search or filter.")
        return
    if not upcoming:
        imdb_ratings(movies)
    items = []
    for m in movies:
        meta = release_text(m) if upcoming else str(m["year"] or "Year unknown")
        if m["genres"]:
            meta += " · " + ", ".join(m["genres"][:2])
        story = m["story"] if len(m["story"]) <= 110 else m["story"][:107].rsplit(" ", 1)[0] + "..."
        items.append({"id": m["id"], "title": m["title"], "image": art.poster(m), "meta": meta,
                      "rating": None if upcoming else (ratings.get(m) or {}).get("rating"), "story": story if upcoming else "",
                      "reason": (reasons or {}).get(m["id"], ""),
                      "source": "TMDB" if m["id"].startswith("t") else "sample",
                      "liked": m["id"] in state.liked, "reminded": m["id"] in state.reminders})
    grid(f"grid_{key}", items, on_card(movies), remind=upcoming, fill=fill)


def shelf(title, page=None, before=None):
    """A section heading, with a View all button when the section has its own page."""
    with st.container(key=f"head_{title[:12]}", horizontal=True, horizontal_alignment="distribute",
                      vertical_alignment="bottom"):
        html(f'<div class="shelf">{escape(title)}</div>')
        if page:
            st.button("View all", key=f"all_{page}", on_click=view_all, args=(page, before))


def view_all(page, before):
    if before:
        before()
    go(page)


def keep_genre():
    state.trend_genre = state.get("home_genre") or "All"


def genre_pills(key):
    return st.pills("Genre", ["All"] + catalog.genres(), default="All", key=key) or "All"


def show_more_button(key):
    st.button("Show more", key=f"more_{key}", on_click=lambda: state.update({f"n_{key}": state[f"n_{key}"] + 30}),
              width="stretch")


def paged(key, load, upcoming=False):
    """Show 30 movies, then 30 more each time Show more is pressed."""
    limit = state.setdefault(f"n_{key}", 30)
    movies = load(limit // 20 + 2)  # TMDB sends 20 movies per page
    more = len(movies) > limit
    cards(key, movies[:limit], upcoming=upcoming, fill="rows" if more else "all")
    if more:
        show_more_button(key)


def personal():
    return list(state.liked.values()), list(state.watched.values())


def picks_signature():
    return (tuple(sorted(state.liked)), tuple(sorted(state.watched)), catalog.industry, catalog.live)


def compute_picks():
    result = {"signature": picks_signature(), "rows": [], "note": "", "error": ""}
    liked, watched = personal()
    with st.status("Finding recommendations...") as status:
        def report(message):
            status.update(label=message)
            st.write(message)

        try:
            if catalog.live:
                # Watched movies count too when nothing is liked yet.
                result["rows"], result["note"] = personal_picks(catalog, liked or watched, 60, report)
                seen = set(state.watched)
                result["rows"] = [r for r in result["rows"] if r[0]["id"] not in seen]
            else:
                result["rows"] = mixed_picks(catalog, liked, watched, 30)
            status.update(label="Recommendations ready", state="complete")
        except RuntimeError as error:
            result["error"] = str(error)
            status.update(label="Could not finish", state="error")
    return result


def current_picks(key):
    """Reuse saved picks. New likes wait for the Update button."""
    saved = state.get("picks")
    if saved is None or saved["signature"][2:] != picks_signature()[2:]:
        saved = state.picks = compute_picks()
    elif saved["signature"] != picks_signature() or saved["error"]:
        st.info("Press Update to refresh your recommendations.")
        if st.button("Update recommendations", key=f"update_{key}", type="primary"):
            saved = state.picks = compute_picks()
    return saved


def show_picks(key, limit, fill):
    saved = current_picks(key)
    if saved["error"]:
        st.error(saved["error"])
        return 0
    if saved["note"]:
        st.warning(saved["note"])
    rows = [r for r in saved["rows"] if r[0]["id"] not in state.watched]
    st.caption("Based on movies you liked in this browser. With Gemini on, their titles and details are sent "
               "to Google." if catalog.live and catalog.gemini_key else "Based on movies saved in this browser.")
    if rows:
        cards(key, [m for m, _ in rows[:limit]], {m["id"]: why for m, why in rows[:limit]}, fill=fill)
    else:
        st.info("No closely related films were found yet. Like a few more movies.")
    return len(rows)


NOTHING_YET = ("Like a movie (♡), or open one and choose **Mark as watched**, to get your own "
               "recommendations. Until then, these are popular picks.")


def show_trailer(movie):
    """The official trailer in a 16:9 player. It loads only after the visitor presses play, and never autoplays."""
    if not (catalog.live and movie["id"].startswith("t")):
        st.info("Sample movies are made up, so they have no trailer.")
        return
    try:
        video = catalog.trailer(movie)
    except RuntimeError:
        st.info("The trailer could not be loaded right now. Close this window and open the movie again.")
        return
    if not video:
        st.info("No official trailer is available for this movie yet.")
        return
    url = f"https://www.youtube.com/watch?v={video['key']}"
    if state.get("play"):
        st.video(url, autoplay=False)
        st.link_button("Open on YouTube", url)
        return
    html(f'<div style="aspect-ratio:16/9;border-radius:12px;background:#000 url(https://i.ytimg.com/vi/{escape(video["key"])}/hqdefault.jpg) '
         'center/cover;display:flex;align-items:center;justify-content:center;font-size:54px;color:#fff;'
         'text-shadow:0 2px 12px #000" role="img" aria-label="Trailer preview">▶</div>')
    if st.button("▶ Play trailer", key="d_trailer", type="primary", width="stretch"):
        state.play = True
        st.rerun(scope="fragment")


def show_ratings(movie):
    """IMDb rating from OMDb, with a clear reason when it cannot be shown."""
    if not movie["id"].startswith("t"):
        return
    if not omdb_key:
        st.caption("IMDb rating is off. Add OMDB_API_KEY to the app's secrets to show it.")
        return
    try:
        found = omdb.for_movie(catalog, database, omdb_key, movie)
    except RuntimeError as error:
        st.caption(str(error))
        return
    if found and found.get("imdb_rating"):
        votes = f" · {found['imdb_votes']:,} votes" if found.get("imdb_votes") else ""
        st.markdown(f"**IMDb {found['imdb_rating']:.1f}/10**{votes}")
    else:
        st.caption("IMDb rating is not available for this film.")


def badges(movie):
    """Small tags when the admin picked this film or it was found as a Hidden Gem."""
    tags = []
    for pick in store.editors_choice(database):
        if pick["movie"]["id"] == movie["id"]:
            tags.append(f"⭐ Editor's Choice · {pick['category']}")
            break
    if any(g["movie"]["id"] == movie["id"] for g in store.hidden_gems(database)):
        tags.append("💎 Hidden Gem")
    if tags:
        st.markdown(" &nbsp; ".join(f"**{t}**" for t in tags))


def show_similar(movie):
    """Posters of similar films, and a way to open one."""
    try:
        films = catalog.similar(movie)
    except RuntimeError:
        return
    if not films:
        return
    st.markdown("**Similar movies**")
    tiles = "".join(
        f'<div style="flex:0 0 84px;text-align:center;font-size:12px;line-height:1.25">'
        f'<img src="{escape(art.poster(m))}" alt="{escape(m["title"])}" loading="lazy" style="width:84px;height:124px;object-fit:cover;border-radius:8px">'
        f'<div style="margin-top:4px;font-weight:600">{escape(m["title"])}</div></div>' for m in films)
    st.markdown(f'<div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:6px">{tiles}</div>', unsafe_allow_html=True)
    index = st.selectbox("Open a similar movie", range(len(films)), key="d_similar",
                         format_func=lambda i: f"{films[i]['title']} ({films[i]['year'] or 'year unknown'})")
    if st.button("Open", key="d_similar_open"):
        state.detail, state.play = films[index], False
        st.rerun()


def show_cast(extras):
    """Director and crew, then the cast with photos. The full list is one click away."""
    if extras is None:
        st.caption("Cast and crew could not be loaded right now.")
        return
    found = extras
    if found["runtime"]:
        st.write(f"**Runtime:** {found['runtime'] // 60}h {found['runtime'] % 60:02d}m")
    for label, names in found["crew"].items():
        st.write(f"**{label}:** {', '.join(names)}")
    cast = found["cast"]
    if not cast:
        st.caption("Cast is not listed yet.")
        return
    st.markdown("**Cast**")
    tiles = "".join(
        '<div style="flex:0 0 84px;text-align:center;font-size:12px;line-height:1.25">'
        + (f'<img src="{escape(photo)}" alt="{escape(name)}" loading="lazy" style="width:84px;height:110px;object-fit:cover;border-radius:8px">'
           if photo else
           f'<div style="width:84px;height:110px;border-radius:8px;background:rgba(128,128,128,.25);display:flex;align-items:center;'
           f'justify-content:center;font-size:26px">{escape(name[:1])}</div>')
        + f'<div style="margin-top:4px;font-weight:600">{escape(name)}</div><div style="opacity:.7">{escape(role)}</div></div>'
        for name, role, photo in cast[:12])
    st.markdown(f'<div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:6px">{tiles}</div>', unsafe_allow_html=True)
    if len(cast) > 12:
        with st.expander(f"View full cast ({len(cast)})"):
            for name, role, _ in cast:
                st.write(f"**{name}**" + (f" as {role}" if role else ""))


@st.dialog("Movie details", width="large", on_dismiss=close_detail)
def details(movie):
    try:
        extras = catalog.extras(movie)
    except RuntimeError:
        extras = None
    show_trailer(movie)
    st.subheader(movie["title"])
    st.write(f"{movie['year'] or release_text(movie)}")
    st.write("**Genre:** " + (", ".join(movie["genres"]) or "Not listed"))
    badges(movie)
    if database:
        try:
            leep_score = store.score_for_movie(database, movie["id"])
        except RuntimeError:
            leep_score = None
        if leep_score and leep_score.get("final") is not None:
            provisional_note = " · Provisional audience data" if leep_score.get("provisional") else ""
            st.markdown(
                f"**LEEP score: {leep_score['final']:g}/100 · {leep_score['classification']}{provisional_note}**"
            )
            if leep_score.get("explanation"):
                st.caption(leep_score["explanation"])
    show_ratings(movie)
    st.write(movie["story"])
    if extras is not None or catalog.live and movie["id"].startswith("t"):
        show_cast(extras)
    liked = movie["id"] in state.liked
    with st.container(key="liked_button" if liked else "like_button"):
        st.button("♥ Liked" if liked else "♡ Like", on_click=toggle, args=("liked", movie), key="d_like")
    upcoming = bool(movie.get("date") and movie["date"] > date.today().isoformat()) or movie.get("status") == "unconfirmed"
    if not upcoming:
        seen = movie["id"] in state.watched
        st.button("✓ Watched" if seen else "Mark as watched", on_click=toggle, args=("watched", movie), key="d_seen")
    show_similar(movie)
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
    html(f'<div class="logo">{logo(mode, 46)}<span>{BRAND}</span></div>')
    for label, icon in PAGES:
        count = f"  ({len(state.liked)})" if label == "Liked Movies" and state.liked else ""
        st.button(f"{icon}  {label}{count}", key=f"nav_{label}", on_click=go, args=(label,),
                  type="primary" if state.page == label else "tertiary", width="stretch")
    if state.get("role") == "admin":
        st.button("🛡️  Admin", key="nav_Admin", on_click=go, args=("Admin",),
                  type="primary" if state.page == "Admin" else "tertiary", width="stretch")
    account_box()
    sidebar_notes = st.container()

# Top bar: the logo (phones only, computers show it in the sidebar) and the light/dark switch.
with st.container(key="top_bar", horizontal=True, horizontal_alignment="right", vertical_alignment="center"):
    with st.container(key="phone_logo"):
        html(f'<div class="logo">{logo(mode, 36)}<span>{BRAND}</span></div>')
    st.button("☀️ Light" if mode == "dark" else "🌙 Dark", key="mode", on_click=switch_mode,
              help="Switch between light and dark mode")

# Industry filter, at the top of every page.
state.setdefault("industry", "All")
# Phones hide the sidebar, so the account buttons are repeated here (only shown on narrow screens).
with st.container(key="phone_account"):
    with st.expander("👤 Account"):
        account_box("_phone")

state.rating_wait = 0.25  # IMDb lookups continue in the background after a short initial wait
industry = st.pills("Industry", ["All"] + list(INDUSTRIES), key="industry") or "All"
try:
    secret = st.secrets["TMDB_KEY"]
except Exception:
    secret = ""
try:
    gemini = st.secrets["GEMINI_API_KEY"]
except Exception:
    gemini = ""
try:
    xai_key = st.secrets["XAI_API_KEY"]
except Exception:
    xai_key = ""
try:
    backup = st.secrets["TMDB_KEY_2"]  # optional second key, used only if the first is refused or out of quota
except Exception:
    backup = ""
catalog_module.set_backup_key(secret, backup)
catalog = Catalog(secret, industry, gemini, xai_key)
try:
    omdb_key = st.secrets["OMDB_API_KEY"]
except Exception:
    omdb_key = ""
with sidebar_notes:
    if catalog.live:
        st.caption("This product uses the TMDB API but is not endorsed or certified by TMDB.")
    if database:
        st.caption("Likes, watched movies and reminders are saved to your account and follow you to other devices.")
    else:
        st.caption("Likes, watched movies and reminders are saved for your account in this browser only. They do not sync.")

# Shown only on phones (see styles.css). The other pages stay in the sidebar.
with st.container(key="bottom_nav", horizontal=True):
    for label, short in [("Home", "🏠  \nHome"), ("Trending", "🔥  \nTrending"), ("For You", "✨  \nFor You"),
                         ("By Actor", "⭐  \nActors"), ("Liked Movies", "♥  \nLiked")]:
        st.button(short, key=f"bottom_{label}", on_click=go, args=(label,),
                  type="primary" if state.page == label else "tertiary")

if not catalog.live:
    html('<span class="sample">SAMPLE DATA · fictional movies and drawn artwork</span>')
if not state.storage_ok:
    st.warning("This browser is blocking local storage, so likes and reminders will be lost on reload.")
if db_problem:
    st.warning("The database is slow or not reachable right now, so your saved movies are not shown yet. The rest of the site works. Refresh in a minute.")
state.rendered = snapshot()


# ---------- pages ----------
def home():
    html(f'<div class="hero">{logo(mode, 96)}<div class="title">Find your next <span>favourite film</span></div>'
         '<div class="sub">Search by title, or explore by actor, story or mood.</div></div>')
    with st.form("home_search_form"):
        query = st.text_input("Search movies", placeholder="Type a movie title", key="search")
        submitted = st.form_submit_button("Search")
    if submitted:
        normalized_query = query.strip()
        if normalized_query:
            state.home_search_results = {
                "query": normalized_query,
                "industry": catalog.industry,
                "movies": catalog.search(normalized_query),
            }
        else:
            state.pop("home_search_results", None)
    saved_search = state.get("home_search_results")
    if saved_search:
        if saved_search["industry"] != catalog.industry:
            saved_search = {
                "query": saved_search["query"],
                "industry": catalog.industry,
                "movies": catalog.search(saved_search["query"]),
            }
            state.home_search_results = saved_search
        shelf(f"Results for “{saved_search['query']}”")
        cards("home_search", saved_search["movies"])
        return
    one, two = st.columns(2)
    one.button("⭐  Explore by actor", on_click=go, args=("By Actor",), width="stretch")
    two.button("🔍  Find by description", on_click=go, args=("By Description",), width="stretch")
    shelf("Trending Now", "Trending", keep_genre)
    cards("home_trending", catalog.trending(genre_pills("home_genre"))[:24], fill="carousel")

    def picked():
        shelf("Picked for You", "For You")
        if any(personal()):
            show_picks("home_picks", 24, "carousel")
        else:
            st.info(NOTHING_YET)
            cards("home_starters", catalog.trending()[:24], fill="carousel")

    def soon():
        shelf("Coming Soon", "Upcoming")
        cards("home_soon", catalog.upcoming()[:24], upcoming=True, fill="carousel")

    # Only the first section loads at once. The others load shortly before they scroll into view.
    lazy("picked", picked)
    lazy("soon", soon)
    lazy("editors", editors_block)
    lazy("gems", gems_block)
    lazy("vault", vault_block)


def lazy(key, draw):
    """Draw a section now if it has been seen before, otherwise show a placeholder until it nears the screen."""
    if state.get(f"seen_{key}"):
        draw()
    else:
        lazy_gate(f"gate_{key}", lambda: state.update({f"seen_{key}": True}))


# ---------- editorial sections: Editor's Choice, Hidden Gems, The Cinematic Vault Collections ----------
VAULT_TABS = ["World Cinema", "Indian Cinema"]
NOTHING_PUBLISHED = "Nothing has been published here yet."


def short(text, limit=110):
    return text if len(text) <= limit else text[:limit - 1].rsplit(" ", 1)[0] + "…"


def editor_items():
    picks = store.editors_choice(database)
    return [p["movie"] for p in picks], {p["movie"]["id"]: short(f"{p['category']}: {p['note']}" if p["note"] else p["category"])
                                         for p in picks}


def gem_items():
    found = store.hidden_gems(database)
    return [g["movie"] for g in found], {g["movie"]["id"]: short(g["note"] or "💎 Hidden Gem") for g in found}


def vault_items(tab, pages=1):
    """Movies and a short line for each, for one tab of the collections."""
    added, hidden = store.collection_changes(database, tab)
    movies = {m["id"]: m for m in added}
    for m in catalog.vault_list(tab, pages):
        movies.setdefault(m["id"], m)
    return [m for i, m in movies.items() if i not in hidden], {}


def editors_block():
    shelf("EDITOR'S CHOICE", "Editor's Choice")
    movies, notes = editor_items()
    if movies:
        cards("home_editors", movies[:24], notes, fill="carousel")
    else:
        st.caption(NOTHING_PUBLISHED)


def gems_block():
    shelf("HIDDEN GEMS", "Hidden Gems")
    movies, notes = gem_items()
    if movies:
        cards("home_gems", movies[:24], notes, fill="carousel")
    else:
        st.caption(NOTHING_PUBLISHED)


def vault_block():
    def before():
        state.coll_tab = state.get("vault_tab") or VAULT_TABS[0]

    shelf("THE CINEMATIC VAULT COLLECTIONS", "Collection", before)
    tab = st.pills("Collection", VAULT_TABS, default=VAULT_TABS[0], key="vault_tab", label_visibility="collapsed") or VAULT_TABS[0]
    movies, notes = vault_items(tab)
    if movies:
        cards(f"vault_{tab}", movies[:24], notes, fill="carousel")
    else:
        st.info(f"No movies in {tab} yet.")


def listing(key, movies, notes):
    """A full page of cards, 30 at a time."""
    if not movies:
        st.info(NOTHING_PUBLISHED)
        return
    limit = state.setdefault(f"n_{key}", 30)
    more = len(movies) > limit
    cards(key, movies[:limit], notes, fill="rows" if more else "all")
    if more:
        show_more_button(key)


def editors_page():
    html('<div class="title">Editor\'s Choice</div><div class="sub">Films chosen by hand by the Leep editor.</div>')
    listing("editors_all", *editor_items())


def gem_line(gem):
    """Spoiler-free facts for one gem: IMDb, director, country, language."""
    movie, facts = gem["movie"], gem["movie"].get("gem") or {}
    parts = []
    if facts.get("imdb_rating"):
        parts.append(f"IMDb {facts['imdb_rating']:g}" + (f" ({facts['imdb_votes']:,})" if facts.get("imdb_votes") else ""))
    for value in (movie.get("director"), movie.get("country"), gems.language_name(movie.get("lang")) if movie.get("lang") else ""):
        if value:
            parts.append(value)
    return short(" · ".join(parts) or gem["note"] or "💎 Hidden Gem", 150)


def gems_page():
    html('<div class="title">Hidden Gems</div><div class="sub">Well-loved films that fewer people have found. '
         'Found automatically from real TMDB and IMDb figures.</div>')
    found = store.hidden_gems(database)
    if not found:
        st.info(NOTHING_PUBLISHED)
        return
    languages = sorted({gems.language_name(g["movie"].get("lang")) for g in found if g["movie"].get("lang")})
    genres = sorted({x for g in found for x in g["movie"]["genres"]})
    query = st.text_input("Search title, director or country", key="gem_q", placeholder="Search Hidden Gems")
    one, two, three, four = st.columns(4)
    category = one.selectbox("Category", ["All"] + list(gems.CATEGORIES), key="gem_cat")
    language = two.selectbox("Language", ["All"] + languages, key="gem_lang")
    genre = three.selectbox("Genre", ["All"] + genres, key="gem_genre")
    order = four.selectbox("Sort by", ["Best match", "IMDb rating", "Newest", "Oldest"], key="gem_sort")
    shown = []
    for g in found:
        m, text = g["movie"], f"{g['movie']['title']} {g['movie'].get('director', '')} {g['movie'].get('country', '')}".lower()
        if query.strip() and query.strip().lower() not in text:
            continue
        if category != "All" and category not in g["categories"]:
            continue
        if language != "All" and gems.language_name(m.get("lang")) != language:
            continue
        if genre != "All" and genre not in m["genres"]:
            continue
        shown.append(g)
    rating = lambda g: (g["movie"].get("gem") or {}).get("imdb_rating") or 0
    if order == "IMDb rating":
        shown.sort(key=rating, reverse=True)
    elif order in ("Newest", "Oldest"):
        shown.sort(key=lambda g: g["movie"].get("year") or 0, reverse=order == "Newest")
    st.caption(f"{len(shown)} film{'s' if len(shown) != 1 else ''}")
    if not shown:
        st.info("No Hidden Gems match. Try fewer filters.")
        return
    listing("gems_all", [g["movie"] for g in shown], {g["movie"]["id"]: gem_line(g) for g in shown})


def collection_page():
    html('<div class="title">The Cinematic Vault Collections</div>')
    tab = st.pills("Collection", VAULT_TABS, key="coll_tab", label_visibility="collapsed") or VAULT_TABS[0]
    movies, notes = vault_items(tab, pages=3)
    listing(f"vault_all_{tab}", movies, notes)


def trending():
    html('<div class="title">Trending</div><div class="sub">Choose “All” to see every trending movie. '
         'Ranked by audience ratings, weighted by number of votes, plus popularity.</div>')
    genre = genre_pills("trend_genre")
    paged("trending", lambda pages: catalog.trending(genre))


def for_you():
    html('<div class="title">For You</div>')
    if not any(personal()):
        st.info(NOTHING_YET)
        paged("starters", lambda pages: catalog.trending())
        return
    limit = state.setdefault("n_for_you", 30)
    if show_picks("for_you", limit, "rows") > limit:
        show_more_button("for_you")


def by_actor():
    html('<div class="title">By Actor</div>')
    actor = state.actor
    if actor and str(actor["id"]).isdigit() != catalog.live:  # chosen from the other data source
        actor = state.actor = None
    if actor:
        html(f'<div class="picked"><img src="{actor["image"]}" alt="Portrait of {escape(actor["name"])}">'
             f'<div><small>SELECTED ACTOR</small>{escape(actor["name"])}</div></div>')
        st.button("← Change actor", on_click=lambda: state.update(actor=None))
        paged("actor_movies", lambda pages: catalog.movies_of(actor, pages))
        return
    query = st.text_input("Search actors", placeholder="Type a name", key="actor_query")
    people = catalog.actors(query.strip())
    if not people:
        st.info("No actor matches that name. Clear the search to see popular actors.")
        return

    def choose(_, actor_id):
        state.actor = next((p for p in people if p["id"] == actor_id), None)

    grid("people", [{**p, "selected": False} for p in people], choose, people=True,
         fill="all" if query else "rows")


def fill_to_six(results, request, report):
    """Add word matches, then popular movies, until there are 6."""
    picked = {m["id"]: m for m in results}
    for source in (lambda: catalog.describe(request, report), catalog.trending):
        if len(picked) >= 6:
            break
        try:
            for movie in source():
                picked.setdefault(movie["id"], movie)
        except RuntimeError:
            pass  # try the next source
    return list(picked.values())[:6]


def run_search(request):
    """Search once, when the form is submitted, and return what should be shown."""
    started = time.perf_counter()
    found = {"industry": catalog.industry, "live": catalog.live, "warning": "", "error": "", "results": [],
             "reasons": {}, "series": [], "caption": ""}
    with st.status("Searching...") as status:
        def report(message):
            status.update(label=message)
            st.write(message)

        try:
            hashed = movie_search.query_hash(request, catalog.industry)
            exact_cached = database.search_cache_get(hashed, catalog.industry, "exact") if database else None
            results = exact_cached
            search_mode = "exact"
            gemini_requests = 0
            tmdb_requests = 0
            failed_requests = 0
            cache_hit = exact_cached is not None

            if results is None:
                exact_results = catalog.search(request)
                exact_matches = [
                    movie for movie in exact_results
                    if movie["title"].lower() == request.lower()
                    or movie["title"].lower().startswith(request.lower())
                ]
                if exact_matches:
                    results = exact_matches[:40]
                    if database:
                        database.search_cache_put(hashed, catalog.industry, "exact", results)
                    found["caption"] = "Exact title and title-prefix matches."
                    tmdb_requests += 1

            if results is None:
                people = None
                try:
                    people = search_people(catalog, request, report)
                except RuntimeError as error:
                    found["warning"] = f"{error}. Searching by description instead."
                    failed_requests += 1
                if people and people[0]:
                    results, found["reasons"], note = people
                    found["caption"] = f"Matched by name against TMDB cast and director credits. {note}".strip()
                    search_mode = "exact"
                    if not catalog.live:
                        found["caption"] = f"Matched against sample cast lists. {note}"
                    tmdb_requests += 1

            if results is None:
                results = None
                if database and catalog.gemini_key:
                    try:
                        semantic_rows, cache_hit = movie_search.semantic_search(
                            database, catalog.gemini_key, request, catalog.industry, 40
                        )
                        gemini_requests += 0 if cache_hit else 1
                        app_ids = [row["app_id"] for row in semantic_rows]
                        if app_ids:
                            results = catalog.movies_from_app_ids(app_ids)
                            found["caption"] = "Gemini semantic matches, ranked by stored movie embeddings."
                            search_mode = "semantic"
                            tmdb_requests += len(app_ids)
                    except RuntimeError as error:
                        found["warning"] = f"Semantic search did not work: {error}. Showing simple word matching instead."
                        failed_requests += 1
                        report("Gemini is not available. Switching to word matching...")
                if results is None:
                    results = catalog.describe(request, report)
                    source = "popular TMDB movies" if catalog.live else "the sample movies"
                    found["caption"] = f"Simple word matching over {source}. It matches English words only."
                    search_mode = "fallback"

            matches = results[:6]
            found["results"] = fill_to_six(matches, request, report)
            extras = [m for m in found["results"][len(matches):]]
            for m in extras:
                found["reasons"][m["id"]] = "Extra pick: not a close match"
            if extras:
                found["caption"] += (f" Only {len(matches)} close matches were found, so extra picks were added "
                                     "to make 6.")
            if matches:
                report("Checking for other films in the same series...")
                found["series"] = series_of(catalog, matches, {m["id"] for m in found["results"]})
            status.update(label="Search finished", state="complete")
        except RuntimeError as error:
            found["error"] = str(error)
            status.update(label="Search failed", state="error")
        response_ms = int((time.perf_counter() - started) * 1000)
        if database:
            database.search_event({
                "query_hash": hashed,
                "industry": catalog.industry,
                "mode": search_mode,
                "cache_hit": cache_hit,
                "success": not bool(found["error"]),
                "response_ms": response_ms,
                "result_count": len(found["results"]),
                "gemini_requests": gemini_requests,
                "tmdb_requests": tmdb_requests,
                "omdb_requests": 0,
                "failed_requests": failed_requests,
                "error_code": "runtime_error" if found["error"] else None,
            })
    return found


def by_description():
    html('<div class="title">By Description</div>'
         '<div class="sub">Describe a plot, genre or mood, or name an actor, actress or director.</div>')
    with st.form("describe"):
        text = st.text_area("Your request", placeholder="a heist thriller directed by Christopher Nolan")
        submitted = st.form_submit_button("Find matching films", type="primary")
    if submitted:
        if not text.strip():
            state.pop("found", None)
            st.warning("Write a short description first.")
            return
        state.found = run_search(text.strip())
    found = state.get("found")
    if not found or found["live"] != catalog.live:
        return
    if found["error"]:
        st.error(f"{found['error']} Press Find matching films to try again.")
        return
    if found["industry"] != catalog.industry:
        st.info("You changed the industry. Press Find matching films to search again.")
    if found["warning"]:
        st.warning(found["warning"])
    st.caption(found["caption"])
    if found["results"]:
        cards("described", found["results"], found["reasons"], fill="six")
    else:
        st.info("No match found. Try other words, or check the spelling of a name.")
    if found["series"]:
        shelf("More from the same series")
        st.caption("From TMDB collections. Spin-offs or linked universes may be missing.")
        cards("series", [m for m, _ in found["series"]], {m["id"]: why for m, why in found["series"]})


def upcoming():
    html('<div class="title">Upcoming</div><div class="sub">Remind me saves your interest. It does not send notifications.</div>')
    limit = state.setdefault("n_upcoming", 30)
    movies = catalog.upcoming(limit // 20 + 2)
    month = lambda m: f"{date.fromisoformat(m['date']):%B %Y}" if m.get("date") else "Unconfirmed"
    order = sorted(movies, key=lambda m: m.get("date") or "9999")
    one, two = st.columns(2)
    chosen = one.selectbox("Release month", ["All months"] + list(dict.fromkeys(map(month, order))))
    genre = two.selectbox("Genre", ["All genres"] + catalog.genres())
    found = [m for m in order if (chosen == "All months" or month(m) == chosen)
             and (genre == "All genres" or genre in m["genres"])]
    cards("upcoming", found[:limit], upcoming=True, fill="rows" if len(found) > limit else "all")
    if len(found) > limit:
        show_more_button("upcoming")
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


if not state.loaded and not db_problem:
    st.caption("Loading your saved movies...")
try:
    {"Home": home, "Trending": trending, "For You": for_you, "By Actor": by_actor,
     "By Description": by_description, "Upcoming": upcoming, "Liked Movies": liked_movies,
     "Editor's Choice": editors_page, "Hidden Gems": gems_page, "Collection": collection_page,
     "Admin": lambda: admin.render(database, catalog, owner, omdb_key)}[state.page]()
    if state.detail:
        details(state.detail)
except RuntimeError as error:
    st.error(str(error))
    st.button("Try again")
# Runs last, so it saves the newest changes. Nothing is written until the old data has been read.
if database:
    save_to_database()
else:
    browser_store({n: state[n] for n in NAMES} if state.loaded else None, load_saved, owner)