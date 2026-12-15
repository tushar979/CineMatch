"""The LEEP Cinematic Excellence Score: seven parameters, each out of 10, weighted to a total out of 100."""

# (column name, label, weight). The same weights are used by the database column final_score.
PARAMETERS = [("story", "Story & Screenplay", 2.0), ("direction", "Direction", 2.0),
              ("cinematography", "Cinematography", 1.5), ("acting", "Acting & Performances", 1.5),
              ("originality", "Originality", 1.0), ("audience", "Audience Appreciation", 1.0),
              ("impact", "Emotional & Intellectual Impact", 1.0)]

BANDS = [(95, "All-Time Masterpiece"), (90, "Exceptional Cinema"), (85, "Outstanding Film"),
         (80, "Highly Recommended")]


def validate(values):
    """Return the seven scores as numbers from 0 to 10, or raise ValueError."""
    clean = {}
    for name, label, _ in PARAMETERS:
        try:
            number = float(values[name])
        except (KeyError, TypeError, ValueError):
            raise ValueError(f"{label} needs a number.") from None
        if not 0 <= number <= 10:
            raise ValueError(f"{label} must be between 0 and 10.")
        clean[name] = round(number, 1)
    return clean


def total(values):
    return round(sum(values[name] * weight for name, _, weight in PARAMETERS), 2)


def classify(score):
    return next((label for minimum, label in BANDS if score >= minimum), "Outside Masterpiece Collection")


def auto(movie):
    """Automatic LEEP score (0-100) from the real TMDB audience rating, or None if there is not enough data.

    Vote-weighted, so a film with few votes is pulled towards an average of 6.5 instead of
    getting a lucky high score. It is not an editorial score: an admin score always replaces it."""
    rating = movie.get("rating")
    votes = movie.get("votes")
    if not rating:
        return None
    votes = 1000 if votes is None else votes  # sample data has no vote counts
    if votes < 100:
        return None
    return round((votes * rating + 1000 * 6.5) / (votes + 1000) * 10)