import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useAppData } from '../api-context'
import MovieGrid from '../components/MovieGrid'
import { PageSkeleton } from '../components/Skeletons'
import type { Movie, MovieItem } from '../types'

const pages = {
  trending: { title: 'Trending', subtitle: 'Discover the films people are watching and talking about.' },
  'for-you': { title: 'For You', subtitle: 'Recommendations shaped around the films you like.' },
  'by-actor': { title: 'By Actor', subtitle: 'Find films through the performers you enjoy.' },
  'by-description': { title: 'By Description', subtitle: 'Describe a plot, genre or mood to find a matching film.' },
  upcoming: { title: 'Upcoming', subtitle: 'Keep track of films expected to arrive soon.' },
  'liked-movies': { title: 'Liked Movies', subtitle: 'Your personal collection of saved films.' },
} as const

type DiscoveryPageId = keyof typeof pages

export default function DiscoveryPage({ page }: { page: DiscoveryPageId }) {
  const { request, industry, library, openMovie } = useAppData()
  const [items, setItems] = useState<MovieItem[]>([])
  const [series, setSeries] = useState<MovieItem[]>([])
  const [genres, setGenres] = useState<string[]>([])
  const [genre, setGenre] = useState('All')
  const [releaseMonth, setReleaseMonth] = useState('All months')
  const [query, setQuery] = useState('')
  const [description, setDescription] = useState('')
  const [descriptionSearched, setDescriptionSearched] = useState(false)
  const [actor, setActor] = useState<{ id: string; name: string; image: string } | null>(null)
  const [actors, setActors] = useState<{ id: string; name: string; image: string }[]>([])
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [limit, setLimit] = useState(30)
  const savedSignature = page === 'for-you'
    ? `${Object.keys(library.liked).sort().join(',')}|${Object.keys(library.watched).sort().join(',')}`
    : page === 'liked-movies' ? Object.keys(library.liked).sort().join(',') : ''
  const recommendationLibrary = useMemo(
    () => page === 'for-you' ? { liked: library.liked, watched: library.watched } : null,
    [library.liked, library.watched, page],
  )

  useEffect(() => {
    setItems([])
    setLimit(30)
    setError('')
    if (page === 'liked-movies' || page === 'by-actor' || page === 'by-description') return

    const controller = new AbortController()
    setLoading(true)
    const params = new URLSearchParams({ industry, limit: String(limit) })
    if (page === 'trending') params.set('genre', genre)
    const load = page === 'for-you'
      ? request<{ items: MovieItem[] }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({ industry, ...recommendationLibrary, limit }),
          signal: controller.signal,
        })
      : request<{ items: MovieItem[] }>(`/api/home/${page}?${params}`, { signal: controller.signal })
    load
      .then((response) => setItems(response.items || []))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Content could not be loaded.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [genre, industry, limit, page, recommendationLibrary, request, savedSignature])

  useEffect(() => {
    if (page !== 'trending' && page !== 'upcoming') return
    const controller = new AbortController()
    request<{ items: string[] }>(`/api/genres?industry=${encodeURIComponent(industry)}`, { signal: controller.signal })
      .then((response) => setGenres(response.items || []))
      .catch(() => { if (!controller.signal.aborted) setGenres([]) })
    return () => controller.abort()
  }, [industry, page, request])

  useEffect(() => {
    if (page !== 'by-actor' || actor) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: query, industry })
      request<{ items: typeof actors }>(`/api/actors?${params}`, { signal: controller.signal })
        .then((response) => setActors(response.items || []))
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Actor search is unavailable.')
        })
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [actor, industry, page, query, request])

  useEffect(() => {
    if (page !== 'by-actor' || !actor) return
    const controller = new AbortController()
    setLoading(true)
    const params = new URLSearchParams({
      name: actor.name,
      image: actor.image,
      industry,
      limit: String(limit),
    })
    request<{ items: Movie[] }>(`/api/actors/${encodeURIComponent(actor.id)}/movies?${params}`, { signal: controller.signal })
      .then((response) => setItems((response.items || []).map((movie) => ({ movie }))))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Actor movies are unavailable.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [actor, industry, limit, page, request])

  async function searchDescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setDescriptionSearched(true)
    if (!description.trim()) {
      setError('Write a short description first.')
      return
    }
    setLoading(true)
    setError('')
    setCaption('')
    try {
      const response = await request<{ items: MovieItem[]; caption: string; series: MovieItem[] }>('/api/search/description', {
        method: 'POST',
        body: JSON.stringify({ query: description.trim(), industry }),
      })
      setItems(response.items || [])
      setCaption(response.caption || '')
      setSeries(response.series || [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Description search failed.')
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  const content = pages[page]
  const upcomingMonths = [...new Set(items.map(({ movie }) =>
    movie.date ? new Date(`${movie.date}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'Unconfirmed',
  ))]
  const sourceItems = page === 'liked-movies'
    ? Object.values(library.liked).map((movie) => ({ movie }))
    : items
  const canShowMovieGrid = (page !== 'by-actor' || Boolean(actor))
    && (page !== 'by-description' || descriptionSearched)
  const visibleItems = sourceItems.filter(({ movie }) => {
    if (page === 'trending' && genre !== 'All' && !movie.genres?.includes(genre)) return false
    if (page === 'upcoming' && genre !== 'All' && !movie.genres?.includes(genre)) return false
    if (page === 'upcoming' && releaseMonth !== 'All months') {
      const month = movie.date
        ? new Date(`${movie.date}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
        : 'Unconfirmed'
      if (month !== releaseMonth) return false
    }
    return true
  })

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">DISCOVER</p>
        <h1>{content.title}</h1>
        <p>{content.subtitle}</p>
      </header>

      {page === 'trending' && (
        <div className="page-controls">
          <label>Genre
            <select value={genre} onChange={(event) => setGenre(event.target.value)}>
              <option>All</option>{genres.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
        </div>
      )}
      {page === 'upcoming' && (
        <div className="page-controls">
          <label>Release month
            <select value={releaseMonth} onChange={(event) => setReleaseMonth(event.target.value)}>
              <option>All months</option>{upcomingMonths.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>Genre
            <select value={genre} onChange={(event) => setGenre(event.target.value)}>
              <option>All</option>{genres.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
        </div>
      )}
      {page === 'by-actor' && !actor && (
        <>
          <div className="page-controls">
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search actors" aria-label="Search actors" />
          </div>
          {error && <p className="error-message" role="alert">{error}</p>}
          {actors.length ? (
            <div className="actor-grid">
              {actors.map((person) => (
                <button className="actor-card" type="button" key={person.id} onClick={() => { setActor(person); setItems([]); setError('') }}>
                  <img src={person.image} alt={person.name} loading="lazy" width="100" height="100" />
                  <span>{person.name}</span>
                </button>
              ))}
            </div>
          ) : !error ? <p className="empty-state">No actor matches. Clear the search to see popular actors.</p> : null}
        </>
      )}
      {page === 'by-actor' && actor && (
        <div className="selected-actor">
          <img src={actor.image} alt={actor.name} width="58" height="58" />
          <strong>{actor.name}</strong>
          <button type="button" onClick={() => { setActor(null); setItems([]); setLimit(30) }}>Change actor</button>
        </div>
      )}
      {page === 'by-description' && (
        <form className="description-form" onSubmit={searchDescription}>
          <label htmlFor="description-query">Your request</label>
          <textarea id="description-query" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} placeholder="A heist thriller directed by Christopher Nolan" />
          <button className="primary-link" type="submit" disabled={loading}>{loading ? 'Searching…' : 'Find matching films'}</button>
        </form>
      )}
      {page === 'for-you' && !Object.keys(library.liked).length && !Object.keys(library.watched).length && items.length > 0 && (
        <p className="empty-state">Like a movie or mark it watched to personalize these popular picks.</p>
      )}
      {caption && <p className="muted-copy">{caption}</p>}
      {error && (page !== 'by-actor' || Boolean(actor)) && <p className="error-message" role="alert">{error}</p>}
      {loading && !items.length ? <PageSkeleton /> : (
        <>
          {canShowMovieGrid && !error && (
            <MovieGrid
              items={visibleItems.slice(0, limit)}
              onOpen={openMovie}
              upcoming={page === 'upcoming'}
              emptyMessage={page === 'liked-movies'
                ? 'No liked movies yet. Save a film with the heart button to see it here.'
                : page === 'for-you'
                  ? 'No recommendations are available yet. Like or mark films as watched, then try again.'
                  : 'No movies match these filters. Try changing your selection.'}
            />
          )}
          {series.length > 0 && (
            <section className="related-series">
              <h2>More from the same series</h2>
              <p className="muted-copy">From TMDB collections. Spin-offs or linked universes may be missing.</p>
              <MovieGrid items={series} onOpen={openMovie} />
            </section>
          )}
          {sourceItems.length > limit && (
            <button className="show-more-button" type="button" onClick={() => setLimit((current) => Math.min(current + 30, 100))}>Show more</button>
          )}
        </>
      )}
    </section>
  )
}
