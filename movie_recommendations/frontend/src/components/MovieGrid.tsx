import { useState } from 'react'
import { useAppData } from '../api-context'
import Icon from './Icon'
import type { Movie, MovieItem } from '../types'

function MoviePoster({ movie, eager = false }: { movie: Movie; eager?: boolean }) {
  const [loadedPoster, setLoadedPoster] = useState('')
  const [failedPoster, setFailedPoster] = useState('')
  const poster = movie.poster || ''
  const posterAlt = movie.year ? `Poster for ${movie.title} (${movie.year})` : `Poster for ${movie.title}`

  if (!poster || failedPoster === poster) {
    return (
      <div className="poster-frame poster-failed" role="img" aria-label={`${posterAlt} unavailable`}>
        <Icon name="image-off" size={20} />
        <span>Poster unavailable</span>
      </div>
    )
  }

  return (
    <div className={`poster-frame${loadedPoster === poster ? ' is-loaded' : ''}`}>
      <img
        key={poster}
        className="movie-poster"
        src={poster}
        alt={posterAlt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        width="342"
        height="513"
        onLoad={() => setLoadedPoster(poster)}
        onError={() => setFailedPoster(poster)}
      />
    </div>
  )
}

function formatMovieTitle(title: string): string {
  if (title.length >= 10 && /[A-Z]/.test(title) && title === title.toUpperCase()) {
    return title.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
  }
  return title
}

export default function MovieGrid({
  items,
  onOpen,
  upcoming = false,
  carousel = false,
  emptyMessage = 'No movies to show yet.',
}: {
  items: MovieItem[]
  onOpen: (movie: Movie) => void
  upcoming?: boolean
  carousel?: boolean
  emptyMessage?: string
}) {
  const { library, toggleLibrary } = useAppData()
  function releaseLabel(movie: Movie) {
    if (!movie.date || movie.status === 'unconfirmed') return 'Release date not confirmed'
    const date = new Date(`${movie.date}T00:00:00`)
    if (Number.isNaN(date.getTime())) return 'Release date not confirmed'
    if (movie.status === 'approximate') return `Around ${date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`
    const day = `${date.getDate()} ${date.toLocaleDateString(undefined, { month: 'short' })} ${date.getFullYear()}`
    return `${movie.status === 'listed' ? 'Listed for' : 'Expected'} ${day}`
  }
  if (!items.length) return <p className="empty-state" role="status">{emptyMessage}</p>
  const uniqueItems = Array.from(
    new Map(items.map((item) => [item.movie.id, item])).values(),
  )
  return (
    <div className={`movie-grid${carousel ? ' movie-rail' : ''}`}>
      {uniqueItems.map(({ movie, reason, rating }, index) => {
        const liked = Boolean(library.liked[movie.id])
        const wishlisted = Boolean(library.reminders[movie.id])
        const imdbRating = rating?.rating ?? movie.imdb_rating ?? movie.gem?.imdb_rating
        const primaryGenre = movie.genres?.[0]
        const meta = upcoming
          ? releaseLabel(movie)
          : [movie.year || 'Year unknown', primaryGenre].filter(Boolean).join(' · ')
        const leepScore = movie.score?.final
        const isProvisional = Boolean(movie.score?.provisional)
        return (
          <article className="movie-card" key={movie.id}>
            <button
              className="movie-card-trigger"
              type="button"
              onClick={() => onOpen(movie)}
              aria-label={`Open ${movie.title} details`}
            >
              <MoviePoster movie={movie} eager={index < 24} />
              <div className="movie-card-copy">
                <span className="movie-title-text">{formatMovieTitle(movie.title)}</span>
                <p className="movie-meta">
                  {meta}
                  {!upcoming && (
                    imdbRating != null
                      ? <> · <strong>IMDb {Number(imdbRating).toFixed(1)}/10</strong></>
                      : <> · <span className="rating-na">Rating N/A</span></>
                  )}
                  {!upcoming && leepScore != null && (
                    <> · <span className="leep-card-badge">LEEP {Math.round(leepScore)}{isProvisional ? ' (Provisional)' : ''}</span></>
                  )}
                </p>
                {reason && <p className="movie-reason">{reason}</p>}
                {upcoming && movie.story && <p className="movie-meta">{movie.story.length > 110 ? `${movie.story.slice(0, 107).trimEnd()}…` : movie.story}</p>}
              </div>
            </button>
            <div className="movie-card-poster-actions">
              <button
                className={`movie-watched${wishlisted ? ' is-watched' : ''}`}
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  toggleLibrary('reminders', movie)
                }}
                aria-label={`${wishlisted ? 'Remove from wishlist' : 'Add to wishlist'}: ${movie.title}`}
                aria-pressed={wishlisted}
              ><Icon name="bookmark" size={18} filled={wishlisted} /></button>
              <button
                className={`movie-like${liked ? ' is-liked' : ''}`}
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  toggleLibrary('liked', movie)
                }}
                aria-label={`${liked ? 'Remove from liked movies' : 'Add to liked movies'}: ${movie.title}`}
                aria-pressed={liked}
              ><Icon name="heart" size={18} filled={liked} /></button>
            </div>
            {upcoming && (
              <div className="movie-card-upcoming-action">
                <button
                  type="button"
                  className={`reminder-button${wishlisted ? ' is-saved' : ''}`}
                  onClick={() => toggleLibrary('reminders', movie)}
                  aria-pressed={wishlisted}
                >{wishlisted && <Icon name="check" size={18} />} {wishlisted ? 'In wishlist' : 'Add to wishlist'}</button>
              </div>
            )}
          </article>
        )
      })}
    </div>
  )
}
