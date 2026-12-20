"""Deterministic LEEP scoring and audience-appreciation calculations."""

from datetime import date, datetime
from math import isfinite, log, sqrt

# (column name, label, weight); weights sum to 10.
PARAMETERS = (
    ("story", "Story & Screenplay", 2.0),
    ("direction", "Direction", 2.0),
    ("cinematography", "Cinematography", 1.5),
    ("acting", "Acting & Performances", 1.5),
    ("originality", "Originality & Creativity", 1.0),
    ("audience", "Audience Appreciation", 1.0),
    ("impact", "Emotional & Intellectual Impact", 1.0),
)

BANDS = (
    (95, "All-Time Masterpiece"),
    (90, "Exceptional Cinema"),
    (85, "Outstanding Film"),
    (80, "Highly Recommended"),
    (70, "Good Cinema"),
    (60, "Average Cinema"),
    (50, "Below Average"),
    (0, "Poor Cinema"),
)

SENTIMENTS = ("positive", "negative", "neutral", "mixed")
MIN_SENTIMENT_REVIEWS = 20
MIN_RATED_REVIEWS = 10
MIN_TMDB_RATINGS = 100
MIN_LONG_TERM_SNAPSHOTS = 4
MIN_LONG_TERM_SPAN_DAYS = 21
SENTIMENT_PRIOR_PER_CLASS = 1.0
AGREEMENT_PRIOR = 1.0

METHOD_VERSION = "leep-provisional-v1"
PROVISIONAL_PRIOR_MEAN = 6.5
PROVISIONAL_PRIOR_VOTES = 10
PROVISIONAL_MIN_AUDIENCE_VOTES = 25
CRAFT_WEIGHT_SUM = 9.0


def validate(values):
    """Return seven scores in [0, 10], rounded to one decimal, or raise ValueError."""
    clean = {}
    for name, label, _ in PARAMETERS:
        try:
            raw = values[name]
            if isinstance(raw, bool):
                raise ValueError
            number = float(raw)
        except (KeyError, TypeError, ValueError, OverflowError):
            raise ValueError(f"{label} needs a number.") from None
        if not isfinite(number) or not 0 <= number <= 10:
            raise ValueError(f"{label} must be between 0 and 10.")
        clean[name] = round(number, 1)
    return clean


def total(values):
    """Calculate the weighted score from seven validated parameter ratings."""
    clean = validate(values)
    return round(sum(clean[name] * weight for name, _, weight in PARAMETERS), 2)


def classify(score, status="Verified"):
    """Return the published classification for a score from 0 to 100.

    Provisional scores can never be labelled 'Masterpiece' or 'All-Time Masterpiece'
    and are capped at 'Highly Recommended'.
    """
    if isinstance(score, bool) or not isinstance(score, (int, float)) or not isfinite(score):
        raise ValueError("LEEP score needs to be a finite number.")
    if not 0 <= score <= 100:
        raise ValueError("LEEP score must be between 0 and 100.")
    label = next(band_label for minimum, band_label in BANDS if score >= minimum)
    if str(status).lower() == "provisional" and score >= 80:
        return "Highly Recommended"
    return label


def audience_confidence_label(vote_count):
    """Map vote count to confidence label only; vote count never adds score points."""
    if vote_count is None or isinstance(vote_count, bool):
        return "Unavailable"
    count = int(vote_count)
    if count < PROVISIONAL_MIN_AUDIENCE_VOTES:
        return "Unavailable"
    if count >= 1000:
        return "High"
    if count >= 100:
        return "Medium"
    return "Low"


def provisional_audience_score(rating, vote_count, prior_mean=PROVISIONAL_PRIOR_MEAN, prior_votes=PROVISIONAL_PRIOR_VOTES):
    """Compute Bayesian-smoothed audience score mapped linearly from [3, 9] to [0, 10]."""
    if rating is None or vote_count is None or isinstance(rating, bool) or isinstance(vote_count, bool):
        return None, "Unavailable", None
    count = int(vote_count)
    if count < PROVISIONAL_MIN_AUDIENCE_VOTES:
        return None, "Unavailable", None
    raw_rating = float(rating)
    if not isfinite(raw_rating) or not 0 <= raw_rating <= 10:
        return None, "Unavailable", None
    smoothed = (count * raw_rating + prior_votes * prior_mean) / (count + prior_votes)
    mapped = max(0.0, min(10.0, ((smoothed - 3.0) / 6.0) * 10.0))
    return round(mapped, 2), audience_confidence_label(count), round(smoothed, 3)


def critic_craft_estimate(metascore=None, rotten_tomatoes=None):
    """Scale available critic consensus (0-100) to 0-10 for provisional craft parameters."""
    parts = []
    sources = []
    if metascore is not None and not isinstance(metascore, bool):
        m_val = float(metascore)
        if isfinite(m_val) and 0 <= m_val <= 100:
            parts.append(m_val / 10.0)
            sources.append("Metascore")
    if rotten_tomatoes is not None and not isinstance(rotten_tomatoes, bool):
        rt_val = float(rotten_tomatoes)
        if isfinite(rt_val) and 0 <= rt_val <= 100:
            parts.append(rt_val / 10.0)
            sources.append("Rotten Tomatoes")
    if not parts:
        return None
    return {
        "value": round(sum(parts) / len(parts), 2),
        "source": " + ".join(sources),
        "metascore": metascore,
        "rotten_tomatoes": rotten_tomatoes,
    }


def provisional_leep(
    rating=None,
    vote_count=None,
    rating_source="TMDB",
    rating_date=None,
    metascore=None,
    rotten_tomatoes=None,
):
    """Compute a deterministic automatic Provisional LEEP score from real critic and audience data."""
    critic = critic_craft_estimate(metascore=metascore, rotten_tomatoes=rotten_tomatoes)
    inputs_used = {
        "rating": rating,
        "vote_count": vote_count,
        "rating_source": rating_source,
        "rating_date": rating_date,
        "metascore": metascore,
        "rotten_tomatoes": rotten_tomatoes,
    }
    if critic is None:
        return {
            "method_version": METHOD_VERSION,
            "status": "Provisional",
            "final_score": None,
            "classification": None,
            "confidence": "Unavailable",
            "parameters": {},
            "critic_estimate": None,
            "inputs_used": inputs_used,
            "explanation": "Not enough data: critic consensus (Metascore or Rotten Tomatoes) is required for a provisional score.",
        }

    craft_val = critic["value"]
    craft_params = {
        name: round(craft_val, 1)
        for name, _, _ in PARAMETERS
        if name != "audience"
    }
    craft_weighted = sum(craft_params[name] * weight for name, _, weight in PARAMETERS if name != "audience")
    audience_score, confidence, smoothed_audience = provisional_audience_score(rating, vote_count)

    if audience_score is None:
        final_score = round(min(100.0, max(0.0, craft_weighted / (CRAFT_WEIGHT_SUM / 10.0))), 2)
        parameters = {**craft_params, "audience": None}
        explanation = (
            f"Provisional score from {critic['source']} critic consensus ({craft_val}/10 across 6 craft parameters), "
            f"re-weighted to 100 because Audience Appreciation is unavailable (<{PROVISIONAL_MIN_AUDIENCE_VOTES} votes)."
        )
    else:
        parameters = {**craft_params, "audience": audience_score}
        final_score = round(min(100.0, max(0.0, craft_weighted + audience_score * 1.0)), 2)
        explanation = (
            f"Provisional score using {critic['source']} critic consensus ({craft_val}/10) for craft parameters "
            f"and Bayesian-smoothed {rating_source} audience rating ({smoothed_audience}/10 -> {audience_score}/10; "
            f"{confidence} confidence from {int(vote_count)} votes)."
        )

    return {
        "method_version": METHOD_VERSION,
        "status": "Provisional",
        "final_score": final_score,
        "classification": classify(final_score, status="Provisional"),
        "confidence": confidence,
        "parameters": parameters,
        "critic_estimate": critic,
        "inputs_used": {**inputs_used, "smoothed_audience": smoothed_audience},
        "explanation": explanation,
    }


def _wilson_interval(successes, count):
    """Approximate a 95% Wilson interval; counts affect uncertainty, not bonus points."""
    if count <= 0:
        return None
    z = 1.96
    proportion = successes / count
    denominator = 1 + z * z / count
    center = (proportion + z * z / (2 * count)) / denominator
    margin = z * sqrt(proportion * (1 - proportion) / count + z * z / (4 * count * count)) / denominator
    return [round(max(0.0, center - margin), 4), round(min(1.0, center + margin), 4)]


def _rating_category(rating):
    if rating is None:
        return None
    if isinstance(rating, bool):
        raise ValueError("Review ratings must be between 0 and 10.")
    try:
        value = float(rating)
    except (TypeError, ValueError, OverflowError):
        raise ValueError("Review ratings must be between 0 and 10.") from None
    if not isfinite(value) or not 0 <= value <= 10:
        raise ValueError("Review ratings must be between 0 and 10.")
    if value >= 7:
        return "positive"
    if value <= 4:
        return "negative"
    return "neutral"


def _snapshot_date(value):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            pass
    raise ValueError("Rating snapshots must include a valid date.")


def audience_appreciation(reviews, rating_snapshots, tmdb_rating_count):
    """Calculate audience appreciation from stored TMDB evidence.

    Sentiment uses a symmetric Dirichlet prior (one pseudo-review per class).
    Review agreement compares Groq sentiment with TMDB author-rating bands;
    neutral and mixed text both agree with a middle-band star rating because a
    single numeric rating cannot distinguish those two categories.
    """
    counts = {sentiment: 0 for sentiment in SENTIMENTS}
    agreement_total = 0
    agreement_matches = 0

    for review in reviews:
        sentiment = review.get("sentiment")
        if sentiment not in SENTIMENTS:
            raise ValueError("Every review must have a valid sentiment classification.")
        counts[sentiment] += 1
        rating_category = _rating_category(review.get("author_rating"))
        if rating_category is not None:
            agreement_total += 1
            expected = "neutral" if sentiment == "mixed" else sentiment
            agreement_matches += rating_category == expected

    sentiment_total = sum(counts.values())
    sentiment_prior_total = SENTIMENT_PRIOR_PER_CLASS * len(SENTIMENTS)
    positive_score = (
        10 * (counts["positive"] + SENTIMENT_PRIOR_PER_CLASS)
        / (sentiment_total + sentiment_prior_total)
        if sentiment_total else None
    )
    negative_score = (
        10 * (1 - (counts["negative"] + SENTIMENT_PRIOR_PER_CLASS)
              / (sentiment_total + sentiment_prior_total))
        if sentiment_total else None
    )
    agreement_score = (
        10 * (agreement_matches + AGREEMENT_PRIOR)
        / (agreement_total + 2 * AGREEMENT_PRIOR)
        if agreement_total else None
    )

    snapshots = []
    for snapshot in rating_snapshots:
        rating = snapshot.get("rating")
        if rating is None:
            continue
        snapshot_vote_count = snapshot.get("vote_count")
        if snapshot_vote_count is not None:
            if isinstance(snapshot_vote_count, bool):
                raise ValueError("TMDB rating counts must be non-negative integers.")
            try:
                parsed_vote_count = int(snapshot_vote_count)
                if float(snapshot_vote_count) != parsed_vote_count or parsed_vote_count < 0:
                    raise ValueError
            except (TypeError, ValueError, OverflowError):
                raise ValueError("TMDB rating counts must be non-negative integers.") from None
            if parsed_vote_count == 0:
                continue
        if isinstance(rating, bool):
            raise ValueError("TMDB ratings must be between 0 and 10.")
        try:
            rating = float(rating)
        except (TypeError, ValueError, OverflowError):
            raise ValueError("TMDB ratings must be between 0 and 10.") from None
        if not isfinite(rating) or not 0 <= rating <= 10:
            raise ValueError("TMDB ratings must be between 0 and 10.")
        snapshots.append((_snapshot_date(snapshot.get("captured_on")), rating))
    snapshots.sort(key=lambda entry: entry[0])
    long_term_score = (
        sum(rating for _, rating in snapshots) / len(snapshots)
        if snapshots else None
    )

    try:
        if isinstance(tmdb_rating_count, bool):
            raise ValueError
        rating_count = int(tmdb_rating_count) if tmdb_rating_count is not None else 0
        if tmdb_rating_count is not None and float(tmdb_rating_count) != rating_count:
            raise ValueError
    except (TypeError, ValueError, OverflowError):
        raise ValueError("TMDB rating count must be a non-negative integer.") from None
    if rating_count < 0:
        raise ValueError("TMDB rating count must be a non-negative integer.")

    components = {
        "positive_sentiment": round(positive_score, 2) if positive_score is not None else None,
        "negative_sentiment": round(negative_score, 2) if negative_score is not None else None,
        "review_quality_consistency": round(agreement_score, 2) if agreement_score is not None else None,
        "long_term_appreciation": round(long_term_score, 2) if long_term_score is not None else None,
    }

    available = all(value is not None for value in components.values())
    audience_score = None
    if available:
        audience_score = round(
            components["positive_sentiment"] * 0.4
            + components["negative_sentiment"] * 0.3
            + components["review_quality_consistency"] * 0.2
            + components["long_term_appreciation"] * 0.1,
            2,
        )

    span_days = (
        (snapshots[-1][0] - snapshots[0][0]).days
        if len(snapshots) > 1 else 0
    )
    rating_interval = None
    if snapshots and rating_count:
        # A distribution-free 95% Hoeffding bound for ratings in [0, 10].
        margin = 10 * sqrt(log(2 / 0.05) / (2 * rating_count))
        latest_rating = snapshots[-1][1]
        rating_interval = [
            round(max(0.0, latest_rating - margin), 2),
            round(min(10.0, latest_rating + margin), 2),
        ]
    reasons = []
    if sentiment_total < MIN_SENTIMENT_REVIEWS:
        reasons.append("insufficient_sentiment_reviews")
    if agreement_total < MIN_RATED_REVIEWS:
        reasons.append("insufficient_rated_reviews")
    if rating_count < MIN_TMDB_RATINGS:
        reasons.append("insufficient_tmdb_rating_sample")
    if len(snapshots) < MIN_LONG_TERM_SNAPSHOTS or span_days < MIN_LONG_TERM_SPAN_DAYS:
        reasons.append("insufficient_long_term_history")
    if not available:
        reasons.append("missing_audience_component_data")

    return {
        "score": audience_score,
        "components": components,
        "sentiment_counts": counts,
        "agreement": {
            "matches": agreement_matches,
            "rated_reviews": agreement_total,
            "percentage": round(100 * agreement_matches / agreement_total, 2) if agreement_total else None,
        },
        "confidence": {
            "status": "provisional" if reasons else "established",
            "provisional": bool(reasons),
            "reasons": reasons,
            "sentiment_reviews": sentiment_total,
            "tmdb_ratings": rating_count,
            "positive_95_interval": _wilson_interval(counts["positive"], sentiment_total),
            "negative_95_interval": _wilson_interval(counts["negative"], sentiment_total),
            "tmdb_rating_95_interval": rating_interval,
            "rated_reviews": agreement_total,
            "rating_snapshots": len(snapshots),
            "snapshot_span_days": span_days,
        },
    }


def calculate(values, audience_result):
    """Return the complete score payload; incomplete audience evidence yields no final."""
    clean = {}
    for name, label, _ in PARAMETERS:
        if name == "audience":
            continue
        try:
            value = values[name]
            if isinstance(value, bool):
                raise ValueError
            number = float(value)
        except (KeyError, TypeError, ValueError, OverflowError):
            raise ValueError(f"{label} needs a number.") from None
        if not isfinite(number) or not 0 <= number <= 10:
            raise ValueError(f"{label} must be between 0 and 10.")
        clean[name] = round(number, 1)

    audience = audience_result.get("score")
    if audience is None:
        return {
            "parameters": {**clean, "audience": None},
            "final_score": None,
            "classification": None,
            "audience_confidence": audience_result["confidence"],
        }
    if isinstance(audience, bool) or not isinstance(audience, (int, float)) or not isfinite(audience) or not 0 <= audience <= 10:
        raise ValueError("Audience Appreciation must be between 0 and 10.")

    parameters = validate({**clean, "audience": audience})
    final_score = round(sum(parameters[name] * weight for name, _, weight in PARAMETERS), 2)
    return {
        "parameters": parameters,
        "final_score": final_score,
        "classification": classify(final_score),
        "audience_confidence": audience_result["confidence"],
    }
