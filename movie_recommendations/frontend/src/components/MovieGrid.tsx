import { useAppData } from '../api-context'
import type { Movie, MovieItem } from '../types'

export default function MovieGrid({
  items,
  onOpen,
  upcoming = false,
  carousel = false,
}: {
  items: MovieItem[]
  onOpen: (movie: Movie) => void
  upcoming?: boolean
  carousel?: boolean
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
  if (!items.length) return <p className="empty-state">No movies to show yet.</p>
  return (
    <div className={`movie-grid${carousel ? ' movie-rail' : ''}`}>
      {items.map(({ movie, reason, rating }) => {
        const liked = Boolean(library.liked[movie.id])
        const reminded = Boolean(library.reminders[movie.id])
        const meta = upcoming
          ? releaseLabel(movie)
          : movie.year || 'Year unknown'
        return (
          <article className="movie-card" key={movie.id}>
            <button className="movie-poster-button" type="button" onClick={() => onOpen(movie)} aria-label={`Open ${movie.title} details`}>
              {movie.poster
                ? <img className="movie-poster" src={movie.poster} alt={`Poster of ${movie.title}`} loading="lazy" decoding="async" width="342" height="513" />
                : <div className="movie-poster poster-empty" aria-label="Poster unavailable">Poster unavailable</div>}
            </button>
            <button
              className={`movie-like${liked ? ' is-liked' : ''}`}
              type="button"
              onClick={() => toggleLibrary('liked', movie)}
              aria-label={liked ? `Unlike ${movie.title}` : `Like ${movie.title}`}
              aria-pressed={liked}
            >{liked ? '♥' : '♡'}</button>
            <div className="movie-card-copy">
              <button className="movie-title-button" type="button" onClick={() => onOpen(movie)}>{movie.title}</button>
              <p className="movie-meta">
                {meta}
                {!upcoming && rating?.rating != null && <> · <strong>IMDb {Number(rating.rating).toFixed(1)}/10</strong></>}
              </p>
              {reason && <p className="movie-reason">{reason}</p>}
              {upcoming && movie.story && <p className="movie-meta">{movie.story.length > 110 ? `${movie.story.slice(0, 107).trimEnd()}…` : movie.story}</p>}
              {upcoming && (
                <button
                  type="button"
                  className={`reminder-button${reminded ? ' is-saved' : ''}`}
                  onClick={() => toggleLibrary('reminders', movie)}
                  aria-pressed={reminded}
                >{reminded ? '✓ Reminder saved' : 'Remind me'}</button>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}
