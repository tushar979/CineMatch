import { useEffect, useState } from 'react'
import { useAppData } from '../api-context'
import Icon from './Icon'
import type { LeepScore, Movie, MovieDetails } from '../types'

export default function MovieDetailsDialog({ movie, onClose, onOpen }: {
  movie: Movie
  onClose: () => void
  onOpen: (movie: Movie) => void
}) {
  const { request, library, toggleLibrary } = useAppData()
  const [details, setDetails] = useState<MovieDetails | null>(null)
  const [score, setScore] = useState<LeepScore | null>(movie.score || null)
  const [scoreError, setScoreError] = useState('')
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState(false)
  const [today] = useState(() => new Date().toISOString().slice(0, 10))

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    request<MovieDetails>(`/api/movies/${encodeURIComponent(movie.id)}/details`, { signal: controller.signal })
      .then((result) => { if (active) setDetails(result) })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Movie details are unavailable.') })
    request<{ score: LeepScore | null }>(`/api/movies/${encodeURIComponent(movie.id)}/score`, { signal: controller.signal })
      .then((result) => { if (active) { setScore(result.score); setScoreError('') } })
      .catch((reason: unknown) => {
        if (active) {
          setScore(null)
          setScoreError(reason instanceof Error ? reason.message : 'LEEP score is temporarily unavailable.')
        }
      })
    return () => { active = false; controller.abort() }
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
            {movie.poster && (
              <img
                className="dialog-poster"
                src={movie.poster}
                alt={movie.year ? `Poster for ${movie.title} (${movie.year})` : `Poster for ${movie.title}`}
                decoding="async"
              />
            )}
            <div>
              <p className="eyebrow">MOVIE DETAILS</p>
              <h2 id="movie-dialog-title">{movie.title}</h2>
              <p className="movie-meta">{movie.year || 'Year unknown'}{movie.genres?.length ? ` · ${movie.genres.join(', ')}` : ''}</p>
              <p>{movie.story || 'No description available.'}</p>
              {movie.badges?.editors_choice && <p className="detail-badge"><Icon name="star" size={18} /> Editor's Choice</p>}
              {movie.badges?.hidden_gem && <p className="detail-badge"><Icon name="gem" size={18} /> Hidden Gem</p>}
              {score && score.final != null && (
                <div className="leep-explanation-panel" aria-label="LEEP score breakdown">
                  <p className="detail-badge">
                    LEEP {Math.round(score.final)}/100{score.classification ? ` · ${score.classification}` : ''}
                    {score.provisional ? ' (Provisional)' : ' (Verified)'}
                  </p>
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
                  {score.provisional && (
                    <p className="muted-copy">
                      <strong>Missing for Verified:</strong>{' '}
                      {score.parameters?.audience == null
                        ? 'Audience Appreciation (needs ≥25 votes) and 7-parameter admin review.'
                        : '7-parameter admin review.'}
                    </p>
                  )}
                </div>
              )}
              {scoreError && <p className="error-message" role="alert">{scoreError}</p>}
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
                {!(movie.status === 'unconfirmed' || (movie.date && movie.date > today)) && (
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
                    {item.poster && (
                      <img
                        src={item.poster}
                        alt={item.year ? `Poster for ${item.title} (${item.year})` : `Poster for ${item.title}`}
                        loading="lazy"
                        decoding="async"
                      />
                    )}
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
