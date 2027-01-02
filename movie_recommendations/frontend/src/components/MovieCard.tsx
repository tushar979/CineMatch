import { useState, type ReactNode } from 'react'
import { useAppData } from '../api-context'
import BrandMark from './BrandMark'
import Icon from './Icon'
import type { Movie } from '../types'

function formatMovieTitle(title: string): string {
  if (title.length >= 10 && /[A-Z]/.test(title) && title === title.toUpperCase()) {
    return title.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
  }
  return title
}

function getReleaseBadge(movie: Movie, upcoming: boolean): 'Upcoming' | 'New' | null {
  if (upcoming || movie.status === 'unconfirmed') return 'Upcoming'
  if (!movie.date) return null
  const release = new Date(`${movie.date}T00:00:00`)
  if (Number.isNaN(release.getTime())) return null
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const diffDays = (release.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
  if (diffDays > 0) return 'Upcoming'
  if (diffDays >= -30) return 'New'
  return null
}

function releaseLabel(movie: Movie): string {
  if (!movie.date || movie.status === 'unconfirmed') return 'Release date not confirmed'
  const date = new Date(`${movie.date}T00:00:00`)
  if (Number.isNaN(date.getTime())) return 'Release date not confirmed'
  if (movie.status === 'approximate') {
    return `Around ${date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`
  }
  const day = `${date.getDate()} ${date.toLocaleDateString(undefined, { month: 'short' })} ${date.getFullYear()}`
  return `${movie.status === 'listed' ? 'Listed for' : 'Expected'} ${day}`
}

export default function MovieCard({
  movie,
  rating,
  onOpen,
  upcoming = false,
  eager = false,
  rank,
  showActions = true,
  footerAction,
}: {
  movie: Movie
  rating?: { rating?: number; votes?: number } | null
  reason?: string
  onOpen: (movie: Movie) => void
  upcoming?: boolean
  eager?: boolean
  rank?: number
  showActions?: boolean
  footerAction?: ReactNode
}) {
  const { library, toggleLibrary } = useAppData()
  const [loadedPoster, setLoadedPoster] = useState('')
  const [failedPoster, setFailedPoster] = useState('')
  const [likePop, setLikePop] = useState(false)

  const poster = movie.poster || ''
  const hasPoster = Boolean(poster) && failedPoster !== poster
  const isLoaded = hasPoster && loadedPoster === poster
  const displayTitle = formatMovieTitle(movie.title)

  const isSeries = movie.media_type === 'tv'
  const libraryItem: Movie = isSeries
    ? { ...movie, media_type: 'tv' }
    : { ...movie, media_type: movie.media_type || 'movie' }
  const liked = Boolean(library.liked[movie.id])
  const wishlisted = Boolean(library.reminders[movie.id])
  const imdbRating = rating?.rating ?? movie.imdb_rating ?? movie.gem?.imdb_rating
  const leepScore = movie.score?.final
  const primaryGenre = movie.genres?.[0]
  const seasonsCount = movie.number_of_seasons
  const metaLine = upcoming
    ? releaseLabel(movie)
    : isSeries && seasonsCount && seasonsCount > 0
      ? [movie.year || null, `${seasonsCount} ${seasonsCount === 1 ? 'season' : 'seasons'}`].filter(Boolean).join(' · ')
      : [movie.year || null, primaryGenre || null].filter(Boolean).join(' · ')
  const releaseBadge = getReleaseBadge(movie, upcoming)

  const handleLike = (event: React.MouseEvent) => {
    event.stopPropagation()
    toggleLibrary('liked', libraryItem)
    setLikePop(true)
    window.setTimeout(() => setLikePop(false), 320)
  }

  const handleWishlist = (event: React.MouseEvent) => {
    event.stopPropagation()
    toggleLibrary('reminders', libraryItem)
  }

  return (
    <article className="mc-card">
      <div className="mc-poster-box">
        <button
          className="mc-trigger"
          type="button"
          onClick={() => onOpen(movie)}
          aria-label={`Open ${displayTitle} details`}
        >
          {/* Poster or Leep placeholder */}
          {hasPoster ? (
            <div className={`mc-poster-frame${isLoaded ? ' is-loaded' : ''}`}>
              <img
                key={poster}
                className="mc-poster-img"
                src={poster}
                alt={displayTitle}
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                width={342}
                height={513}
                onLoad={() => setLoadedPoster(poster)}
                onError={() => setFailedPoster(poster)}
              />
            </div>
          ) : (
            <div className="mc-poster-fallback" role="img" aria-label={displayTitle}>
              <BrandMark />
              <span className="mc-fallback-title">{displayTitle}</span>
            </div>
          )}

          {/* Smooth dark bottom gradient */}
          <div className="mc-gradient" aria-hidden="true" />

          {/* Bottom overlay */}
          <div className="mc-overlay">
            <span className="mc-view-pill" aria-hidden="true">View details</span>
            <h3 className="mc-title">{displayTitle}</h3>
            {metaLine && <p className="mc-meta">{metaLine}</p>}
            {(imdbRating != null || leepScore != null || releaseBadge) && (
              <div className="mc-badges">
                {!upcoming && imdbRating != null && (
                  <span className="mc-badge mc-badge-imdb">
                    <span className="mc-imdb-tag">IMDb</span>
                    <span>{Number(imdbRating).toFixed(1)}</span>
                  </span>
                )}
                {!upcoming && leepScore != null && (
                  <span className="mc-badge mc-badge-leep">
                    LEEP {Math.round(leepScore)}
                  </span>
                )}
                {releaseBadge && (
                  <span className={`mc-badge ${releaseBadge === 'Upcoming' ? 'mc-badge-upcoming' : 'mc-badge-new'}`}>
                    {releaseBadge}
                  </span>
                )}
              </div>
            )}
          </div>
        </button>

        {/* Optional Top 10 / Rank badge or SERIES pill */}
        {rank != null ? (
          <span className="mc-rank-badge" aria-label={`Rank ${rank}`}>
            #{rank}
          </span>
        ) : isSeries ? (
          <span className="mc-series-pill" aria-label="Web series">
            SERIES
          </span>
        ) : null}

        {/* Top-right floating glass actions */}
        {showActions && (
          <div className="mc-actions">
            <button
              className={`mc-icon-btn mc-bookmark${wishlisted ? ' is-active' : ''}`}
              type="button"
              onClick={handleWishlist}
              aria-label={`${wishlisted ? 'Remove from wishlist' : 'Add to wishlist'}: ${displayTitle}`}
              aria-pressed={wishlisted}
            >
              <Icon name="bookmark" size={18} filled={wishlisted} />
            </button>
            <button
              className={`mc-icon-btn mc-heart${liked ? ' is-active' : ''}${likePop ? ' is-popping' : ''}`}
              type="button"
              onClick={handleLike}
              aria-label={`${liked ? 'Remove from liked movies' : 'Add to liked movies'}: ${displayTitle}`}
              aria-pressed={liked}
            >
              <Icon name="heart" size={18} filled={liked} />
            </button>
          </div>
        )}
      </div>

      {footerAction && (
        <div className="mc-footer-action">
          {footerAction}
        </div>
      )}
    </article>
  )
}
