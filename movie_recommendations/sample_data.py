"""SAMPLE DATA. All movies and actors are fictional. Replace with real data later."""

ACTORS = ["Aarav Mehta", "Diya Kapoor", "Kabir Rao", "Meera Iyer", "Noah Blake",
          "Sara Khan", "Vivaan Das", "Lina Park", "Omar Ali", "Tara Sen"]


def _movie(title, year, rating, genres, cast, story, scene, poster=None):
    # Set poster to an image URL to use a real poster instead of the drawn one.
    return {"title": title, "year": year, "rating": rating, "genres": genres,
            "cast": cast, "story": story, "scene": scene, "poster": poster}


MOVIES = [
    _movie("Midnight Harbour", 2026, 8.4, ["Thriller", "Drama"], ["Kabir Rao", "Meera Iyer", "Omar Ali"],
           "A night guard finds a ship that is on no register.", "harbour"),
    _movie("The Last Monsoon", 2025, 8.2, ["Drama", "Romance"], ["Diya Kapoor", "Aarav Mehta", "Tara Sen"],
           "Two old friends meet again during a flooded week.", "rain"),
    _movie("Orbit Nine", 2026, 8.0, ["Action", "Thriller"], ["Noah Blake", "Lina Park", "Kabir Rao"],
           "A repair crew has one orbit left to get home.", "space"),
    _movie("Paper Kites", 2024, 7.8, ["Comedy", "Drama"], ["Sara Khan", "Vivaan Das"],
           "A small town bets everything on a kite festival.", "kites"),
    _movie("Neon Alley", 2025, 7.6, ["Action", "Thriller"], ["Vivaan Das", "Lina Park", "Omar Ali"],
           "A courier carries a package everyone wants.", "city"),
    _movie("Second Innings", 2023, 7.4, ["Drama", "Comedy"], ["Aarav Mehta", "Kabir Rao", "Sara Khan"],
           "A retired cricketer coaches a team nobody rates.", "stadium"),
    _movie("Glass Mountain", 2024, 7.2, ["Action", "Drama"], ["Meera Iyer", "Noah Blake"],
           "A climber returns to the peak that beat her.", "mountain"),
    _movie("Echo Station", 2022, 7.0, ["Thriller"], ["Tara Sen", "Omar Ali", "Diya Kapoor"],
           "A radio operator hears her own voice calling.", "signal"),
    _movie("Road to Spiti", 2025, 6.8, ["Comedy", "Romance"], ["Diya Kapoor", "Vivaan Das", "Aarav Mehta"],
           "Strangers share a jeep and a very long road.", "road"),
    _movie("Silent Tide", 2021, 6.6, ["Romance", "Drama"], ["Lina Park", "Noah Blake", "Meera Iyer"],
           "A painter and a diver learn to talk without words.", "sea"),
]

UPCOMING = [
    _movie("Copper Sky", 2027, None, ["Action"], ["Noah Blake", "Tara Sen"],
           "Pilots cross a desert during a dust storm.", "mountain"),
    _movie("The Lantern House", 2027, None, ["Thriller", "Drama"], ["Meera Iyer", "Sara Khan"],
           "Every night one more window lights up.", "city"),
    _movie("Monday Forever", 2027, None, ["Comedy", "Romance"], ["Vivaan Das", "Diya Kapoor"],
           "An office worker repeats the same Monday.", "kites"),
    _movie("Deep Field", 2027, None, ["Drama"], ["Kabir Rao", "Lina Park"],
           "An astronomer spots a light that answers back.", "space"),
]


# Extra words used by the description search.
TAGS = {
    "Midnight Harbour": "tense mystery night secret ship investigation surprising ending twist",
    "The Last Monsoon": "emotional love friendship reunion flood rain",
    "Orbit Nine": "space survival astronauts tense rescue adventure",
    "Paper Kites": "funny feel-good family village festival friendship",
    "Neon Alley": "fast chase crime city night heist fight",
    "Second Innings": "sports cricket underdog inspiring coach comeback team",
    "Glass Mountain": "climbing adventure comeback courage survival",
    "Echo Station": "creepy mystery suspense radio voice surprising ending twist",
    "Road to Spiti": "road trip friends travel funny love journey mountains",
    "Silent Tide": "quiet love story sea art slow romance",
}

# (date, status): "confirmed", "approximate" (month only) or "unconfirmed".
RELEASES = {
    "Copper Sky": ("2027-02-12", "confirmed"),
    "The Lantern House": ("2027-03-01", "approximate"),
    "Monday Forever": ("2027-03-19", "confirmed"),
    "Deep Field": (None, "unconfirmed"),
}

for number, movie in enumerate(MOVIES + UPCOMING, start=1):
    movie["id"] = f"s{number}"
    movie["tags"] = TAGS.get(movie["title"], "")
    movie["date"], movie["status"] = RELEASES.get(movie["title"], (None, None))

INDUSTRY = {
    "Midnight Harbour": "Hollywood", "The Last Monsoon": "Bollywood", "Orbit Nine": "Hollywood",
    "Paper Kites": "Tollywood", "Neon Alley": "Korean cinema", "Second Innings": "Bollywood",
    "Glass Mountain": "Russian cinema", "Echo Station": "Japanese cinema", "Road to Spiti": "Bollywood",
    "Silent Tide": "Korean cinema", "Copper Sky": "Russian cinema", "The Lantern House": "Japanese cinema",
    "Monday Forever": "Tollywood", "Deep Field": "Hollywood",
}

for movie in MOVIES + UPCOMING:
    movie["industry"] = INDUSTRY[movie["title"]]