"""People search, film series and like-based recommendations, built only on catalog/API data."""
import re
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import streamlit as st
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from catalog import INDUSTRIES, MIX, _ask_ai_picks, _find_titles, _Incomplete, _request, weighted_rating
from sample_data import ACTORS


@st.cache_resource(show_spinner=False)
def _store():
    return {}


def _fetch_many(key, jobs):
    """Run several TMDB requests together. Successful replies are reused for a day."""
    store, now = _store(), time.time()

    def one(job):
        path, params = job
        tag = (path, tuple(sorted(params.items())))
        hit = store.get(tag)
        if hit and now - hit[0] < 86400:
            return hit[1]
        try:
            data = _request(key, path, params, attempts=2, timeout=8)
        except RuntimeError:
            return None  # missing data is left out, never invented
        store[tag] = (now, data)
        return data

    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(one, jobs))


def _details(key, ids):
    jobs = [(f"/movie/{i}", {"append_to_response": "credits,keywords"}) for i in ids]
    return dict(zip(ids, _fetch_many(key, jobs)))


def _released(m):
    return bool(m.get("release_date")) and m["release_date"] <= date.today().isoformat()


def _in_industry(catalog, m):
    codes = INDUSTRIES.get(catalog.industry)
    return not codes or m.get("original_language") in codes


# ---------- searching by a person's name ----------
STOP = set("""a an the movie movies film films cinema with by of in on about and or from for to is are was
directed director directors actor actress actors starring stars star featuring feature show me some want
watch find like similar who where which that this his her their best good new old latest top all any i we
horror comedy action drama romance romantic thriller mystery crime animation adventure fantasy family war
history music western documentary science fiction scary funny sci fi story based true please""".split())
GENRE_ALIASES = {"scary": "Horror", "funny": "Comedy", "romantic": "Romance", "sci-fi": "Science Fiction",
                 "sci fi": "Science Fiction"}
CUE = r"(directed by|director|filmmaker|starring|featuring|actor|actress|with|by|of)\s*$"


def _name_candidates(text):
    """Word groups that could be a person's name, longest first."""
    words = [(w.group(), w.start(), w.end()) for w in re.finditer(r"[^\W\d_][\w.'-]*", text)]
    chunks, chunk = [], []
    for word in words + [("", 0, 0)]:
        plain = word[0].lower().removesuffix("'s")
        if plain and plain not in STOP:
            chunk.append((word[0].removesuffix("'s"), word[1], word[2]))
        else:
            if chunk:
                chunks.append(chunk)
            chunk = []
    found = []
    for chunk in chunks:
        for size in (4, 3, 2):
            found += [chunk[i:i + size] for i in range(len(chunk) - size + 1)]
        # One-word names only when the text makes it likely that it is a name.
        if len(chunk) == 1 and (len(chunks) == 1 or re.search(CUE, text[:chunk[0][1]], re.I)):
            found.append(chunk)
    return [(" ".join(w[0] for w in c), c[0][1], c[-1][2]) for c in found][:14]


def _plain(name):
    return re.sub(r"[^\w]", "", name).lower()


def find_people(catalog, text):
    """Return [{id, name, role, span}] for names that exactly match a known film person."""
    candidates = _name_candidates(text)
    replies = _fetch_many(catalog.key, [("/search/person", {"query": c[0]}) for c in candidates])
    people, used = [], []
    for (name, start, end), reply in zip(candidates, replies):
        if any(start < e and end > s for s, e in used):
            continue
        matches = [p for p in (reply or {}).get("results", [])
                   if _plain(p["name"]) == _plain(name)
                   and p.get("known_for_department") in ("Acting", "Directing", "Writing")
                   and max((k.get("vote_count", 0) for k in p.get("known_for", [])), default=0) >= 50]
        if not matches:
            continue
        person = max(matches, key=lambda p: p.get("popularity", 0))
        before, after = text[:start].lower(), text[end:].lower()
        if re.search(r"(directed by|director|filmmaker)\s*$", before) or re.match(r"\s*(directed|as director)", after):
            role = "director"
        elif re.search(r"(starring|featuring|actor|actress|with)\s*$", before):
            role = "actor"
        else:
            role = "director" if person["known_for_department"] == "Directing" else "actor"
        people.append({"id": person["id"], "name": person["name"], "role": role, "span": (start, end)})
        used.append((start, end))
    return people


def search_people(catalog, text, report):
    """Films of the people named in the text. Returns None when no name is recognised."""
    if not catalog.live:
        return _search_sample_actors(catalog, text)
    report("Checking for actor and director names...")
    people = find_people(catalog, text)
    if not people:
        return None
    report("Getting films of " + ", ".join(p["name"] for p in people) + "...")
    replies = _fetch_many(catalog.key, [(f"/person/{p['id']}/movie_credits", {}) for p in people])
    if any(r is None for r in replies):
        raise RuntimeError("Could not load that person's films from TMDB")
    films = []
    for person, reply in zip(people, replies):
        if person["role"] == "director":
            rows = [m for m in reply.get("crew", []) if m.get("job") == "Director"]
        else:
            rows = [m for m in reply.get("cast", []) if 99 not in m.get("genre_ids", [])
                    and not re.search(r"self|uncredited", m.get("character") or "", re.I)]
        films.append({m["id"]: m for m in rows if _released(m) and _in_industry(catalog, m)})

    labels = [f"{'directed by' if p['role'] == 'director' else 'starring'} {p['name']}" for p in people]
    shared = set.intersection(*(set(f) for f in films))
    note, pool = "", {}
    for f in films:
        pool.update(f)
    reasons = {i: " and ".join(label for label, f in zip(labels, films) if i in f).capitalize() for i in pool}
    if shared:
        pool = {i: pool[i] for i in shared}
    elif len(people) > 1:
        note = "No film in TMDB matches all of these people together, so films of each are shown."

    lowered = text.lower()
    wanted = {name for name in catalog.genres() if re.search(rf"\b{re.escape(name.lower())}\b", lowered)}
    wanted |= {genre for word, genre in GENRE_ALIASES.items() if re.search(rf"\b{word}\b", lowered)}
    names = catalog._genre_names()
    if wanted:
        matching = {i: m for i, m in pool.items() if wanted <= {names.get(g) for g in m.get("genre_ids", [])}}
        if matching:
            pool = matching
        else:
            note += f" TMDB lists none of these as {', '.join(sorted(wanted))}, so other genres are shown."

    # Order by how well the rest of the request fits the story, then by rating.
    rest = text
    for person in sorted(people, key=lambda p: -p["span"][0]):
        rest = rest[:person["span"][0]] + rest[person["span"][1]:]
    rows = list(pool.values())
    story = [0] * len(rows)
    words = [w for w in re.findall(r"[a-z]+", rest.lower()) if w not in STOP]
    if words and rows:
        try:
            vectorizer = TfidfVectorizer(stop_words="english")
            matrix = vectorizer.fit_transform([f"{m['title']} {m.get('overview', '')}" for m in rows])
            story = cosine_similarity(vectorizer.transform([" ".join(words)]), matrix)[0]
        except ValueError:
            pass  # no usable words in the plots
    order = sorted(range(len(rows)), key=lambda i: (story[i], weighted_rating(rows[i])), reverse=True)
    movies = catalog._convert([rows[i] for i in order])
    return movies, {m["id"]: reasons[int(m["id"][1:])] for m in movies}, note.strip()


def _search_sample_actors(catalog, text):
    named = [a for a in ACTORS if a.lower() in text.lower()]
    if not named:
        return None
    movies = [m for m in catalog.library() if set(named) & set(m["cast"])]
    reasons = {m["id"]: "Starring " + ", ".join(a for a in named if a in m["cast"]) for m in movies}
    return movies, reasons, "Sample data has no directors."


# ---------- films from the same series ----------
def series_of(catalog, matches, shown_ids):
    """Other films in the official TMDB collection of the matched films. Returns [(movie, reason)]."""
    if not catalog.live:
        return []
    ids = [int(m["id"][1:]) for m in matches[:6] if m["id"].startswith("t")]
    details = _details(catalog.key, ids)
    collections = {}
    for movie, movie_id in zip(matches, ids):
        info = (details.get(movie_id) or {}).get("belongs_to_collection")
        if info:
            collections.setdefault(info["id"], movie)
    replies = _fetch_many(catalog.key, [(f"/collection/{c}", {}) for c in collections])
    found, seen = [], set(shown_ids)
    for (collection_id, source), reply in zip(collections.items(), replies):
        parts = sorted((reply or {}).get("parts", []), key=lambda m: m.get("release_date") or "9999")
        for part, movie in zip(parts, catalog._convert(parts)):
            if movie["id"] in seen:
                continue
            seen.add(movie["id"])
            if not part.get("release_date"):
                when = "release date not confirmed"
            elif not _released(part):
                when = "not released yet"
            elif source.get("date"):
                when = f"released {'before' if part['release_date'] < source['date'] else 'after'} {source['title']}"
            else:
                when = "release order unknown"
            found.append((movie, f"{reply['name']}: {when}"))
    return found[:12]


# ---------- recommendations from liked movies ----------
def _facts(info):
    """The signals of one film. Anything TMDB does not have stays empty."""
    credits = info.get("credits") or {}
    return {
        "directors": {c["id"]: c["name"] for c in credits.get("crew", []) if c.get("job") == "Director"},
        "cast": {c["id"]: (c["name"], c.get("gender")) for c in credits.get("cast", [])[:8]},
        "keywords": {k["name"] for k in (info.get("keywords") or {}).get("keywords", [])},
        "genres": {g["name"] for g in info.get("genres", [])},
        "story": info.get("overview") or "",
    }


def _explain(facts, liked, counts):
    """Score a candidate against the likes. Returns (score, reason), or (0, '') if nothing connects."""
    signals = []  # (strength, text)
    for kind, weight in (("directors", 3), ("cast", 2)):
        for person_id, value in facts[kind].items():
            count = counts[kind][person_id]
            if not count:
                continue
            name = value if kind == "directors" else value[0]
            films = [title for title, f in liked if person_id in f[kind]]
            strength = weight * min(count, 4) ** 2
            if kind == "directors":
                text = (f"Because you liked several films directed by {name}" if len(films) > 1
                        else f"Directed by {name}, like {films[0]}")
            else:
                role = {1: "actress", 2: "actor"}.get(value[1], "performer")
                text = (f"Features {role} {name}, from {len(films)} films you liked" if len(films) > 1
                        else f"Features {role} {name}, like {films[0]}")
            signals.append((strength, text))
    themes = [k for k in facts["keywords"] if counts["keywords"][k]]
    if themes:
        strength = min(sum(min(counts["keywords"][k], 4) ** 2 for k in themes), 24)
        top = sorted(themes, key=lambda k: (-counts["keywords"][k], k))[:2]
        source = max(liked, key=lambda row: len(facts["keywords"] & row[1]["keywords"]))[0]
        signals.append((strength, f"Similar story themes to {source} ({', '.join(top)})"))

    similarity, closest = 0, ""
    if facts["story"]:
        stories = [f["story"] for _, f in liked]
        try:
            vectorizer = TfidfVectorizer(stop_words="english")
            matrix = vectorizer.fit_transform(stories + [facts["story"]])
            scores = cosine_similarity(matrix[-1], matrix[:-1])[0]
            similarity, closest = scores.max(), liked[scores.argmax()][0]
        except ValueError:
            pass
    if similarity >= 0.1:
        signals.append((similarity * 10, f"Similar story to {closest}"))

    shared_genres = max(liked, key=lambda row: len(facts["genres"] & row[1]["genres"]))
    overlap = facts["genres"] & shared_genres[1]["genres"]
    genre_score = sum(min(counts["genres"][g], 4) for g in facts["genres"]) * 0.5
    if not signals and len(overlap) < 2:
        return 0, ""  # one shared genre alone is too weak to recommend a film
    if not signals:
        signals.append((0, f"Same genres as {shared_genres[0]}: {', '.join(sorted(overlap))}"))
    return sum(s for s, _ in signals) + genre_score, max(signals)[1]


def personal_picks(catalog, liked_movies, limit=30, report=lambda message: None):
    """Return ([(movie, reason)], note) for this user's likes."""
    ids = [int(m["id"][1:]) for m in liked_movies if m["id"].startswith("t")][-20:]
    if not ids:
        return [], "Like some real TMDB movies to get recommendations. Sample movies cannot be matched."
    report("Reading the cast, directors and themes of your liked movies...")
    details = _details(catalog.key, ids)
    infos = [info for info in details.values() if info]
    if not infos:
        raise RuntimeError("Could not load details of your liked movies from TMDB")
    liked = [(info["title"], _facts(info)) for info in infos]
    counts = {kind: Counter() for kind in ("directors", "cast", "keywords", "genres")}
    for _, facts in liked:
        for kind in counts:
            counts[kind].update(set(facts[kind]))
    favourites = {name for name, codes in INDUSTRIES.items()
                  if any(info.get("original_language") in codes for info in infos)}

    candidates, sources, from_ai = {}, Counter(), set()

    def add(rows):
        for m in rows:
            candidates.setdefault(m["id"], m)
            sources[m["id"]] += 1

    note = ""
    if catalog.xai_key or catalog.gemini_key:
        report("Asking Grok for ideas based on your likes..."
               if catalog.xai_key else "Asking Gemini for ideas based on your likes...")
        profile = []
        for info, (title, facts) in zip(infos, liked):
            profile.append(f"- {title} ({(info.get('release_date') or '')[:4]}). "
                           f"Directors: {', '.join(facts['directors'].values()) or 'unknown'}. "
                           f"Cast: {', '.join(v[0] for v in facts['cast'].values()) or 'unknown'}. "
                           f"Genres: {', '.join(facts['genres']) or 'unknown'}. "
                           f"Story: {facts['story'][:200] or 'unknown'}")
        try:
            ideas, fallback_error = _ask_ai_picks(
                catalog.xai_key, catalog.gemini_key, "\n".join(profile), catalog.industry
            )
            if fallback_error:
                report(f"Grok did not work ({fallback_error}); using Gemini instead.")
            try:
                matches = _find_titles(catalog.key, tuple((i["title"], i["year"]) for i in ideas),
                                       INDUSTRIES.get(catalog.industry))
            except _Incomplete as partial:
                matches = partial.matches
            add(matches)
            from_ai = {m["id"] for m in matches}
        except RuntimeError as error:
            providers = ("Grok and Gemini" if catalog.xai_key and catalog.gemini_key
                         else "Grok" if catalog.xai_key else "Gemini")
            note = f"{providers} did not work ({error}). These picks use TMDB details only."

    report("Looking through related films on TMDB...")
    people = [(i, "crew") for i, _ in counts["directors"].most_common(3)]
    people += [(i, "cast") for i, _ in counts["cast"].most_common(3)]
    credits = _fetch_many(catalog.key, [(f"/person/{i}/movie_credits", {}) for i, _ in people])
    for (_, part), reply in zip(people, credits):
        add([m for m in (reply or {}).get(part, []) if part == "cast" or m.get("job") == "Director"])
    for reply in _fetch_many(catalog.key, [(f"/movie/{i}/recommendations", {}) for i in ids[-8:]]):
        add((reply or {}).get("results", []))

    usable = [m for i, m in candidates.items()
              if i not in ids and _released(m) and _in_industry(catalog, m)]
    usable.sort(key=lambda m: (m["id"] in from_ai, sources[m["id"]], weighted_rating(m)), reverse=True)
    usable = usable[:70]
    report(f"Checking {len(usable)} films against your likes...")
    details = _details(catalog.key, [m["id"] for m in usable])
    scored = []
    for m in usable:
        if details.get(m["id"]):
            score, reason = _explain(_facts(details[m["id"]]), liked, counts)
            if score:
                score += 4 * (m["id"] in from_ai) + weighted_rating(m) / 10
                scored.append((score, m, reason))
    scored.sort(key=lambda row: row[0], reverse=True)

    # Keep about 6 in 10 from the industries the user likes (only when no industry is chosen).
    if catalog.industry == "All" and favourites:
        codes = {c for name in favourites for c in INDUSTRIES[name]}
        same = [r for r in scored if r[1].get("original_language") in codes]
        other = [r for r in scored if r[1].get("original_language") not in codes]
        scored, queues = [], {True: same, False: other}
        while len(scored) < limit and (same or other):
            wanted = MIX[len(scored) % len(MIX)]
            scored.append((queues[wanted] or queues[not wanted]).pop(0))
    scored = scored[:limit]
    movies = catalog._convert([m for _, m, _ in scored])
    return [(movie, reason) for movie, (_, _, reason) in zip(movies, scored)], note