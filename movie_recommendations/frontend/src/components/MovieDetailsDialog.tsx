import { useEffect, useState } from 'react'
import { useAppData } from '../api-context'
import Icon from './Icon'
import type { Movie, MovieDetails } from '../types'

export default function MovieDetailsDialog({ movie, onClose, onOpen }: {
  movie: Movie
  onClose: () => void
  onOpen: (movie: Movie) => void
}) {
  const { request, library, toggleLibrary } = useAppData()
  const [details, setDetails] = useState<MovieDetails | null>(null)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let active = true
    request<MovieDetails>(`/api/movies/${encodeURIComponent(movie.id)}/details`)
      .then((result) => { if (active) setDetails(result) })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Movie details are unavailable.') })
    return () => { active = false }
  }, [movie.id, request])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const extras = details?.extras
  const ratings = details?.ratings
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="movie-dialog" role="dialog" aria-modal="true" aria-labelledby="movie-dialog-title">
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close movie details">
          <Icon name="close" />
        </button>
        <div className="dialog-content">
          {details?.trailer && (
            <div className="trailer-frame">
              {playing
                ? <iframe title={`${movie.title} trailer`} src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(details.trailer.key)}?autoplay=1`} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
                : <button className="trailer-preview" type="button" onClick={() => setPlaying(true)}>
                    <img src={`https://i.ytimg.com/vi/${encodeURIComponent(details.trailer.key)}/hqdefault.jpg`} alt={`${movie.title} trailer preview`} />
                    <span><Icon name="play" size={18} /> Play official trailer</span>
                  </button>}
            </div>
          )}
          <div className="dialog-movie">
            {movie.poster && <img className="dialog-poster" src={movie.poster} alt={movie.title} />}
            <div>
              <p className="eyebrow">MOVIE DETAILS</p>
              <h2 id="movie-dialog-title">{movie.title}</h2>
              <p className="movie-meta">{movie.year || 'Year unknown'}{movie.genres?.length ? ` · ${movie.genres.join(', ')}` : ''}</p>
              <p>{movie.story || 'No description available.'}</p>
              {movie.badges?.editors_choice && <p className="detail-badge"><Icon name="star" size={18} /> Editor's Choice</p>}
              {movie.badges?.hidden_gem && <p className="detail-badge"><Icon name="gem" size={18} /> Hidden Gem</p>}
              {movie.score && <p className="detail-badge">LEEP score: {movie.score.final}/100</p>}
              {movie.score?.explanation && <p>{movie.score.explanation}</p>}
              <div className="detail-actions">
                <button
                  className="detail-like-button"
                  type="button"
                  onClick={() => toggleLibrary('liked', movie)}
                  aria-label={`${library.liked[movie.id] ? 'Remove from liked movies' : 'Add to liked movies'}: ${movie.title}`}
                  aria-pressed={Boolean(library.liked[movie.id])}
                >
                  <Icon name="heart" size={18} filled={Boolean(library.liked[movie.id])} />
                  {library.liked[movie.id] ? 'Liked' : 'Like'}
                </button>
                {!(movie.status === 'unconfirmed' || movie.date && movie.date > new Date().toISOString().slice(0, 10)) && (
                  <button type="button" onClick={() => toggleLibrary('watched', movie)} aria-pressed={Boolean(library.watched[movie.id])}>
                    {library.watched[movie.id] && <Icon name="check" size={18} />}
                    {library.watched[movie.id] ? 'Watched' : 'Mark as watched'}
                  </button>
                )}
              </div>
              {error && <p className="error-message">{error}</p>}
              {!details && !error && <p className="muted-copy">Loading cast, ratings and related films…</p>}
              {ratings?.imdb_rating != null && <p><strong className="rating-highlight">IMDb {ratings.imdb_rating.toFixed(1)}/10</strong>{ratings.imdb_votes ? ` · ${ratings.imdb_votes.toLocaleString()} votes` : ''}</p>}
              {ratings?.rotten_tomatoes != null && <p>Rotten Tomatoes {ratings.rotten_tomatoes}%</p>}
              {!ratings?.imdb_rating && details && <p className="muted-copy">IMDb rating is not available for this film.</p>}
              {extras?.runtime && <p><strong>Runtime:</strong> {Math.floor(extras.runtime / 60)}h {extras.runtime % 60}m</p>}
              {extras && Object.entries(extras.crew).map(([role, names]) => <p key={role}><strong>{role}:</strong> {names.join(', ')}</p>)}
            </div>
          </div>
          {extras?.cast?.length ? (
            <section className="detail-subsection">
              <h3>Cast</h3>
              <div className="cast-rail">
                {extras.cast.slice(0, 20).map(([name, role, photo]) => (
                  <div className="cast-member" key={`${name}-${role}`}>
                    {photo ? <img src={photo} alt={name} loading="lazy" /> : <div className="cast-placeholder">{name.slice(0, 1)}</div>}
                    <strong>{name}</strong><span>{role}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
          {!!details?.similar?.length && (
            <section className="detail-subsection">
              <h3>Similar movies</h3>
              <div className="similar-list">
                {details.similar.map((item) => (
                  <button type="button" key={item.id} onClick={() => onOpen(item)}>
                    {item.poster && <img src={item.poster} alt={item.title} loading="lazy" />}
                    <span>{item.title}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </section>
    </div>
  )
}
