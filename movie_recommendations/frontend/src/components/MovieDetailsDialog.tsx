import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppData } from '../api-context'
import Icon from './Icon'
import type { LeepScore, Movie, MovieDetails } from '../types'

const CREDIT_ORDER = [
  'DIRECTOR',
  'PRODUCERS',
  'STORY',
  'SCREENPLAY',
  'EDITING',
  'CINEMATOGRAPHY',
  'MUSIC',
] as const

const CREW_KEY_MAP: Record<string, (typeof CREDIT_ORDER)[number]> = {
  director: 'DIRECTOR',
  directors: 'DIRECTOR',
  producer: 'PRODUCERS',
  producers: 'PRODUCERS',
  story: 'STORY',
  writer: 'SCREENPLAY',
  writers: 'SCREENPLAY',
  screenplay: 'SCREENPLAY',
  editing: 'EDITING',
  editor: 'EDITING',
  editors: 'EDITING',
  cinematography: 'CINEMATOGRAPHY',
  'director of photography': 'CINEMATOGRAPHY',
  music: 'MUSIC',
  composer: 'MUSIC',
  'original music composer': 'MUSIC',
}

function tmdbImageUrl(url: string | null | undefined, size: 'w185' | 'w342' | 'w780'): string | null {
  if (!url) return null
  if (/^https?:\/\/image\.tmdb\.org\/t\/p\/[^/]+\//i.test(url)) {
    return url.replace(/(image\.tmdb\.org\/t\/p\/)[^/]+/i, `$1${size}`)
  }
  return url
}

function formatVotes(votes?: number | null): string {
  if (!votes || votes <= 0) return ''
  if (votes >= 1_000_000) return `${(votes / 1_000_000).toFixed(1)}M votes`
  if (votes >= 1_000) return `${Math.round(votes / 1_000)}K votes`
  return `${votes.toLocaleString()} votes`
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || '?'
}

function CastAvatar({ name, photo }: { name: string; photo: string | null }) {
  const [failed, setFailed] = useState(false)
  const sized = tmdbImageUrl(photo, 'w185')
  if (!sized || failed) {
    return (
      <div className="mdm-cast-placeholder" aria-hidden="true">
        {initialsOf(name)}
      </div>
    )
  }
  return (
    <img
      className="mdm-cast-photo"
      src={sized}
      alt={name}
      width={72}
      height={72}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null)
}

export default function MovieDetailsDialog({
  movie: initialMovie,
  onClose,
  onOpen: _onOpen,
}: {
  movie: Movie
  onClose: () => void
  onOpen: (movie: Movie) => void
}) {
  const navigate = useNavigate()
  const { request, library, toggleLibrary } = useAppData()
  const [history, setHistory] = useState<Movie[]>([])
  const [currentMovie, setCurrentMovie] = useState<Movie>(initialMovie)
  const [details, setDetails] = useState<MovieDetails | null>(null)
  const [score, setScore] = useState<LeepScore | null>(initialMovie.score || null)
  const [scoreError, setScoreError] = useState('')
  const [scoreOpen, setScoreOpen] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retryKey, setRetryKey] = useState(0)
  const [playingTrailer, setPlayingTrailer] = useState(false)
  const [storyExpanded, setStoryExpanded] = useState(false)
  const [likePop, setLikePop] = useState(false)
  const [closing, setClosing] = useState(false)
  const [transitionKey, setTransitionKey] = useState(0)
  const [today] = useState(() => new Date().toISOString().slice(0, 10))

  const dialogRef = useRef<HTMLElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const trailerRef = useRef<HTMLDivElement>(null)
  const castRailRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const touchStartY = useRef<number | null>(null)
  const [dragOffset, setDragOffset] = useState(0)

  // Keep synced when parent opens a new root movie
  useEffect(() => {
    setCurrentMovie(initialMovie)
    setHistory([])
    setTransitionKey((k) => k + 1)
  }, [initialMovie])

  // Save & restore focus + lock body scroll while modal is open
  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusTimer = window.setTimeout(() => closeBtnRef.current?.focus(), 20)
    return () => {
      window.clearTimeout(focusTimer)
      document.body.style.overflow = prevOverflow
      if (openerRef.current && document.contains(openerRef.current)) {
        openerRef.current.focus()
      }
    }
  }, [])

  const requestClose = useCallback(() => {
    if (closing) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      onClose()
      return
    }
    setClosing(true)
    window.setTimeout(() => onClose(), 200)
  }, [closing, onClose])

  // Escape + focus trap inside modal
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        requestClose()
        return
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = getFocusable(dialogRef.current)
        if (!focusable.length) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault()
            last.focus()
          }
        } else if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [requestClose])

  // Load details and score for current movie
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setDetails(null)
    setPlayingTrailer(false)
    setStoryExpanded(false)
    setScoreOpen(false)
    setScore(currentMovie.score || null)
    setScoreError('')

    request<MovieDetails>(`/api/movies/${encodeURIComponent(currentMovie.id)}/details`, { signal: controller.signal })
      .then((result) => {
        if (!active) return
        setDetails(result)
        setError('')
      })
      .catch((reason: unknown) => {
        if (!active || controller.signal.aborted) return
        setError(reason instanceof Error ? reason.message : "We couldn't load this right now.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    request<{ score: LeepScore | null }>(`/api/movies/${encodeURIComponent(currentMovie.id)}/score`, { signal: controller.signal })
      .then((result) => {
        if (!active) return
        setScore(result.score)
        setScoreError('')
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return
        setScoreError('')
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [currentMovie.id, currentMovie.score, request, retryKey])

  const openSimilar = useCallback((nextMovie: Movie) => {
    setHistory((prev) => [...prev, currentMovie])
    setCurrentMovie(nextMovie)
    setTransitionKey((k) => k + 1)
    dialogRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [currentMovie])

  const goBack = useCallback(() => {
    setHistory((prev) => {
      if (!prev.length) return prev
      const previous = prev[prev.length - 1]
      setCurrentMovie(previous)
      setTransitionKey((k) => k + 1)
      dialogRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      return prev.slice(0, -1)
    })
  }, [])

  const isLiked = Boolean(library.liked[currentMovie.id])
  const isWatched = Boolean(library.watched[currentMovie.id])
  const isWishlisted = Boolean(library.reminders[currentMovie.id])
  const isUpcoming = currentMovie.status === 'unconfirmed' || Boolean(currentMovie.date && currentMovie.date > today)

  const handleLike = () => {
    toggleLibrary('liked', currentMovie)
    setLikePop(true)
    window.setTimeout(() => setLikePop(false), 320)
  }

  const handleCastClick = () => {
    requestClose()
    navigate('/by-actor')
  }

  const handleWatchTrailer = () => {
    setPlayingTrailer(true)
    window.setTimeout(() => {
      trailerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
  }

  const scrollCast = (direction: -1 | 1) => {
    const rail = castRailRef.current
    if (!rail) return
    rail.scrollBy({ left: direction * Math.max(220, rail.clientWidth * 0.72), behavior: 'smooth' })
  }

  const extras = details?.extras
  const ratings = details?.ratings
  const backdropUrl = tmdbImageUrl(extras?.backdrop, 'w780')
  const posterUrl = tmdbImageUrl(currentMovie.poster || details?.movie?.poster, 'w342')
  const runtime = extras?.runtime
  const runtimeLabel = runtime ? `${Math.floor(runtime / 60)}h ${runtime % 60}m` : null
  const languageChip = currentMovie.lang || currentMovie.country || null
  const storyText = currentMovie.story || details?.movie?.story || ''
  const isLongStory = storyText.length > 220

  const credits = useMemo(() => {
    const grouped = new Map<string, string[]>()
    if (extras?.crew) {
      for (const [rawRole, names] of Object.entries(extras.crew)) {
        if (!names?.length) continue
        const normalized = CREW_KEY_MAP[rawRole.trim().toLowerCase()] || rawRole.trim().toUpperCase()
        const existing = grouped.get(normalized) || []
        for (const n of names) {
          if (n && !existing.includes(n)) existing.push(n)
        }
        grouped.set(normalized, existing)
      }
    }
    if (!grouped.has('DIRECTOR') && currentMovie.director) {
      grouped.set('DIRECTOR', [currentMovie.director])
    }
    const ordered: { label: string; names: string[]; isDirector: boolean }[] = []
    for (const label of CREDIT_ORDER) {
      const names = grouped.get(label)
      if (names?.length) {
        ordered.push({ label, names, isDirector: label === 'DIRECTOR' })
        grouped.delete(label)
      }
    }
    for (const [label, names] of grouped.entries()) {
      if (names.length) ordered.push({ label, names, isDirector: false })
    }
    return ordered
  }, [currentMovie.director, extras?.crew])

  const hasImdb = ratings?.imdb_rating != null
  const hasRt = ratings?.rotten_tomatoes != null
  const hasLeep = score?.final != null
  const hasAnyRating = hasImdb || hasRt || hasLeep
  const leepState = score ? (score.status || (score.provisional ? 'Provisional' : 'Verified')) : null

  return (
    <div
      className={`dialog-backdrop mdm-backdrop${closing ? ' is-closing' : ''}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <section
        ref={dialogRef}
        className={`movie-dialog mdm-dialog${closing ? ' is-closing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="movie-dialog-title"
        style={dragOffset > 0 ? { transform: `translateY(${dragOffset}px)` } : undefined}
      >
        {/* Mobile drag handle */}
        <div
          className="mdm-drag-zone"
          onTouchStart={(event) => {
            if (dialogRef.current && dialogRef.current.scrollTop <= 0) {
              touchStartY.current = event.touches[0]?.clientY ?? null
            }
          }}
          onTouchMove={(event) => {
            if (touchStartY.current === null) return
            const y = event.touches[0]?.clientY ?? touchStartY.current
            const delta = y - touchStartY.current
            if (delta > 0) setDragOffset(Math.min(delta, 220))
          }}
          onTouchEnd={() => {
            const shouldClose = dragOffset > 95
            touchStartY.current = null
            setDragOffset(0)
            if (shouldClose) requestClose()
          }}
        >
          <span className="mdm-handle" aria-hidden="true" />
        </div>

        {/* Sticky top controls */}
        <div className="mdm-top-bar">
          {history.length > 0 ? (
            <button
              className="mdm-glass-btn mdm-back-btn"
              type="button"
              onClick={goBack}
              aria-label={`Back to ${history[history.length - 1].title}`}
            >
              <Icon name="arrow-right" size={18} className="mdm-back-icon" />
              <span>Back</span>
            </button>
          ) : <span />}
          <button
            ref={closeBtnRef}
            className="mdm-glass-btn mdm-close-btn"
            type="button"
            onClick={requestClose}
            aria-label="Close movie details"
          >
            <Icon name="close" size={20} />
          </button>
        </div>

        <div className="mdm-body" key={transitionKey}>
          {/* Cinematic Hero */}
          <div className="mdm-hero">
            <div className="mdm-backdrop-wrap" aria-hidden="true">
              {backdropUrl ? (
                <img
                  className="mdm-backdrop-img"
                  src={backdropUrl}
                  alt=""
                  width={780}
                  height={439}
                  loading="lazy"
                  decoding="async"
                />
              ) : posterUrl ? (
                <img
                  className="mdm-backdrop-img is-blurred-poster"
                  src={posterUrl}
                  alt=""
                  width={342}
                  height={513}
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <div className="mdm-backdrop-fallback" />
              )}
              <div className="mdm-backdrop-scrim" />
            </div>

            <div className="mdm-hero-grid">
              <div className="mdm-poster-wrap">
                {posterUrl ? (
                  <img
                    className="mdm-poster"
                    src={posterUrl}
                    alt={currentMovie.year ? `Poster for ${currentMovie.title} (${currentMovie.year})` : `Poster for ${currentMovie.title}`}
                    width={342}
                    height={513}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <div className="mdm-poster mdm-poster-empty">
                    <Icon name="image-off" size={28} />
                  </div>
                )}
              </div>

              <div className="mdm-hero-info">
                <div className="mdm-eyebrow-row">
                  <p className="eyebrow">MOVIE DETAILS</p>
                  {currentMovie.badges?.editors_choice && (
                    <span className="mdm-tag-badge"><Icon name="star" size={14} /> Editor&apos;s Choice</span>
                  )}
                  {currentMovie.badges?.hidden_gem && (
                    <span className="mdm-tag-badge is-gem"><Icon name="gem" size={14} /> Hidden Gem</span>
                  )}
                </div>

                <h2 id="movie-dialog-title" className="mdm-title">{currentMovie.title}</h2>

                <div className="mdm-chips">
                  {currentMovie.year && <span className="mdm-chip">{currentMovie.year}</span>}
                  {runtimeLabel && <span className="mdm-chip">{runtimeLabel}</span>}
                  {languageChip && <span className="mdm-chip mdm-chip-accent">{languageChip}</span>}
                  {currentMovie.genres?.map((genre) => (
                    <span className="mdm-chip" key={genre}>{genre}</span>
                  ))}
                </div>

                {/* Rating badges row */}
                {loading && !hasAnyRating ? (
                  <div className="mdm-rating-skeletons" aria-hidden="true">
                    <span className="mdm-skel mdm-skel-badge" />
                    <span className="mdm-skel mdm-skel-badge" />
                    <span className="mdm-skel mdm-skel-badge" />
                  </div>
                ) : hasAnyRating ? (
                  <div className="mdm-ratings">
                    {hasImdb && (
                      <div className="mdm-rating-badge is-imdb" aria-label={`IMDb rating ${ratings!.imdb_rating!.toFixed(1)} out of 10`}>
                        <span className="mdm-imdb-tag">IMDb</span>
                        <span className="mdm-rating-value">
                          <strong>{ratings!.imdb_rating!.toFixed(1)}</strong>
                          <small>/10</small>
                        </span>
                        {ratings!.imdb_votes ? (
                          <span className="mdm-rating-sub">{formatVotes(ratings!.imdb_votes)}</span>
                        ) : null}
                      </div>
                    )}
                    {hasRt && (
                      <div className="mdm-rating-badge is-rt" aria-label={`Rotten Tomatoes ${ratings!.rotten_tomatoes}%`}>
                        <span className="mdm-rt-tag">RT</span>
                        <span className="mdm-rating-value">
                          <strong>{ratings!.rotten_tomatoes}%</strong>
                        </span>
                        <span className="mdm-rating-sub">Tomatometer</span>
                      </div>
                    )}
                    {hasLeep && (
                      <button
                        type="button"
                        className={`mdm-rating-badge is-leep${scoreOpen ? ' is-open' : ''}`}
                        onClick={() => setScoreOpen((open) => !open)}
                        aria-expanded={scoreOpen}
                      >
                        <span className="mdm-leep-tag">LEEP</span>
                        <span className="mdm-rating-value">
                          <strong>{Math.round(score!.final!)}</strong>
                          <small>/100</small>
                        </span>
                        {leepState && (
                          <span className={`mdm-leep-state${leepState === 'Verified' ? ' is-verified' : ''}`}>
                            {leepState}
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                ) : null}

                {scoreOpen && score && score.final != null && (
                  <div className="leep-explanation-panel mdm-score-panel" aria-label="LEEP score breakdown">
                    {score.classification && (
                      <p className="detail-badge">
                        {score.classification} · {leepState}
                      </p>
                    )}
                    {score.explanation && <p>{score.explanation}</p>}
                    <p className="muted-copy">
                      <strong>Formula:</strong> 2×Story + 2×Direction + 1.5×Cinematography + 1.5×Acting + 1×Originality + 1×Audience + 1×Impact
                    </p>
                    {Object.keys(score.parameters || {}).length > 0 && (
                      <p className="muted-copy">
                        {Object.entries(score.parameters)
                          .map(([key, value]) => `${key.charAt(0).toUpperCase() + key.slice(1)} ${value}/10`)
                          .join(' · ')}
                      </p>
                    )}
                    <p className="muted-copy">
                      <strong>Inputs:</strong>{' '}
                      {score.critic_estimate?.source
                        ? `Critic consensus (${score.critic_estimate.source})`
                        : 'Admin 7-parameter review'}
                      {score.confidence ? ` · Confidence: ${score.confidence}` : ''}
                    </p>
                  </div>
                )}
                {scoreError && <p className="error-message" role="alert">{scoreError}</p>}

                {/* Action buttons */}
                <div className="mdm-actions">
                  {!isUpcoming && (
                    <button
                      type="button"
                      className={`mdm-btn mdm-btn-primary${isWatched ? ' is-active' : ''}`}
                      onClick={() => toggleLibrary('watched', currentMovie)}
                      aria-pressed={isWatched}
                    >
                      <Icon name="check" size={18} />
                      <span>{isWatched ? 'Watched' : 'Mark as watched'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`mdm-btn mdm-btn-secondary${isLiked ? ' is-active is-liked' : ''}${likePop ? ' is-popping' : ''}`}
                    onClick={handleLike}
                    aria-label={`${isLiked ? 'Remove from liked movies' : 'Add to liked movies'}: ${currentMovie.title}`}
                    aria-pressed={isLiked}
                  >
                    <Icon name="heart" size={18} filled={isLiked} />
                    <span>{isLiked ? 'Liked' : 'Like'}</span>
                  </button>
                  <button
                    type="button"
                    className={`mdm-btn mdm-btn-secondary${isWishlisted ? ' is-active' : ''}`}
                    onClick={() => toggleLibrary('reminders', currentMovie)}
                    aria-label={`${isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}: ${currentMovie.title}`}
                    aria-pressed={isWishlisted}
                  >
                    <Icon name="bookmark" size={18} />
                    <span>{isWishlisted ? 'In wishlist' : 'Add to wishlist'}</span>
                  </button>
                  {details?.trailer?.key && (
                    <button
                      type="button"
                      className="mdm-btn mdm-btn-secondary"
                      onClick={handleWatchTrailer}
                    >
                      <Icon name="play" size={18} />
                      <span>Watch trailer</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Main modal content sections */}
          <div className="mdm-sections">
            {error && (
              <div className="error-message mdm-error" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  className="mdm-btn mdm-btn-secondary"
                  onClick={() => setRetryKey((k) => k + 1)}
                >
                  Try again
                </button>
              </div>
            )}

            {/* Trailer inline embed (when user clicks Watch trailer) */}
            {details?.trailer?.key && playingTrailer && (
              <section className="mdm-section" ref={trailerRef}>
                <h3 className="mdm-section-title">Trailer</h3>
                <div className="trailer-frame">
                  <iframe
                    title={`${currentMovie.title} trailer`}
                    src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(details.trailer.key)}?autoplay=1`}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              </section>
            )}

            {/* Story */}
            <section className="mdm-section">
              <h3 className="mdm-section-title">Story</h3>
              {loading && !storyText ? (
                <div className="mdm-skel-lines" aria-hidden="true">
                  <span className="mdm-skel mdm-skel-line" />
                  <span className="mdm-skel mdm-skel-line" />
                  <span className="mdm-skel mdm-skel-line short" />
                </div>
              ) : (
                <>
                  <p className={`mdm-story${!storyExpanded && isLongStory ? ' is-clamped' : ''}`}>
                    {storyText || 'No description available.'}
                  </p>
                  {isLongStory && (
                    <button
                      type="button"
                      className="mdm-read-more"
                      onClick={() => setStoryExpanded((expanded) => !expanded)}
                    >
                      {storyExpanded ? 'Show less' : 'Read more'}
                    </button>
                  )}
                </>
              )}
            </section>

            {/* Credits */}
            {loading && !credits.length ? (
              <section className="mdm-section" aria-hidden="true">
                <h3 className="mdm-section-title">Credits</h3>
                <div className="mdm-credits-grid">
                  <div className="mdm-skel mdm-skel-credit" />
                  <div className="mdm-skel mdm-skel-credit" />
                  <div className="mdm-skel mdm-skel-credit" />
                </div>
              </section>
            ) : credits.length > 0 ? (
              <section className="mdm-section">
                <h3 className="mdm-section-title">Credits</h3>
                <div className="mdm-credits-grid">
                  {credits.map((credit) => (
                    <div
                      className={`mdm-credit-item${credit.isDirector ? ' is-director' : ''}`}
                      key={credit.label}
                    >
                      <span className="mdm-credit-label">{credit.label}</span>
                      <span className="mdm-credit-names">{credit.names.join(', ')}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Cast */}
            {loading && !extras?.cast?.length ? (
              <section className="mdm-section" aria-hidden="true">
                <h3 className="mdm-section-title">Cast</h3>
                <div className="mdm-cast-rail">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div className="mdm-cast-card" key={idx}>
                      <span className="mdm-skel mdm-skel-avatar" />
                      <span className="mdm-skel mdm-skel-name" />
                    </div>
                  ))}
                </div>
              </section>
            ) : extras?.cast?.length ? (
              <section className="mdm-section">
                <div className="mdm-section-head">
                  <h3 className="mdm-section-title">Cast</h3>
                  <div className="mdm-carousel-arrows">
                    <button
                      type="button"
                      className="mdm-arrow-btn"
                      onClick={() => scrollCast(-1)}
                      aria-label="Scroll cast left"
                    >
                      <Icon name="arrow-right" size={16} className="mdm-back-icon" />
                    </button>
                    <button
                      type="button"
                      className="mdm-arrow-btn"
                      onClick={() => scrollCast(1)}
                      aria-label="Scroll cast right"
                    >
                      <Icon name="arrow-right" size={16} />
                    </button>
                  </div>
                </div>
                <div className="mdm-rail-wrap">
                  <div className="mdm-cast-rail" ref={castRailRef}>
                    {extras.cast.slice(0, 20).map(([name, role, photo]) => (
                      <button
                        type="button"
                        className="mdm-cast-card"
                        key={`${name}-${role}`}
                        onClick={handleCastClick}
                        aria-label={`Browse actors: ${name}`}
                      >
                        <CastAvatar name={name} photo={photo} />
                        <strong className="mdm-cast-name">{name}</strong>
                        <span className="mdm-cast-role">{role}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            ) : null}

            {/* Similar movies */}
            {!!details?.similar?.length && (
              <section className="mdm-section">
                <h3 className="mdm-section-title">Similar movies</h3>
                <div className="mdm-rail-wrap">
                  <div className="mdm-similar-rail">
                    {details.similar.map((item) => {
                      const simPoster = tmdbImageUrl(item.poster, 'w342')
                      return (
                        <button
                          type="button"
                          className="mdm-similar-card"
                          key={item.id}
                          onClick={() => openSimilar(item)}
                        >
                          <div className="mdm-similar-poster-wrap">
                            {simPoster ? (
                              <img
                                className="mdm-similar-poster"
                                src={simPoster}
                                alt={item.year ? `Poster for ${item.title} (${item.year})` : `Poster for ${item.title}`}
                                width={150}
                                height={225}
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <div className="mdm-similar-poster mdm-poster-empty">
                                <Icon name="image-off" size={20} />
                              </div>
                            )}
                          </div>
                          <strong className="mdm-similar-title">{item.title}</strong>
                          {item.year && <span className="mdm-similar-year">{item.year}</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
