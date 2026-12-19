import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useAppData } from '../api-context'
import MovieGrid from '../components/MovieGrid'
import { PageSkeleton } from '../components/Skeletons'
import type { Movie, MovieFilterMetadata, MovieItem } from '../types'

const genreOptions = [
  'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Drama', 'Fantasy',
  'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller', 'War', 'History', 'Documentary',
]

type SortValue =
  | 'default'
  | 'newest'
  | 'oldest'
  | 'audience-high'
  | 'audience-low'
  | 'reviews-high'
  | 'reviews-low'
  | 'imdb-high'
  | 'imdb-low'
  | 'leep-high'
  | 'leep-low'
  | 'masterpieces'

function normalizedGenre(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function matchesGenre(movieGenres: string[] | undefined, selected: string[]) {
  if (!selected.length) return true
  const values = (movieGenres || []).map(normalizedGenre)
  return selected.some((genre) => {
    const normalized = normalizedGenre(genre)
    return values.includes(normalized)
      || (normalized === 'scifi' && values.includes('sciencefiction'))
      || (normalized === 'biography' && values.includes('biographical'))
  })
}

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
  const [selectedGenres, setSelectedGenres] = useState<string[]>([])
  const [releaseMonth, setReleaseMonth] = useState('All months')
  const [releaseEra, setReleaseEra] = useState('all')
  const [sortBy, setSortBy] = useState<SortValue>('default')
  const [country, setCountry] = useState('')
  const [language, setLanguage] = useState('')
  const [releaseYear, setReleaseYear] = useState('')
  const [minimumImdb, setMinimumImdb] = useState('')
  const [minimumLeep, setMinimumLeep] = useState('')
  const [hiddenGemsOnly, setHiddenGemsOnly] = useState(false)
  const [filterMetadata, setFilterMetadata] = useState<Record<string, MovieFilterMetadata>>({})
  const [filterMetadataError, setFilterMetadataError] = useState('')
  const [query, setQuery] = useState('')
  const [description, setDescription] = useState('')
  const [descriptionSearched, setDescriptionSearched] = useState(false)
  const [actor, setActor] = useState<{ id: string; name: string; image: string } | null>(null)
  const [actors, setActors] = useState<{ id: string; name: string; image: string }[]>([])
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [limit, setLimit] = useState(30)
  const maxLimit = page === 'for-you' ? 60 : 100
  const fetchLimit = Math.min(limit + 1, maxLimit)
  const savedSignature = page === 'for-you'
    ? `${Object.keys(library.liked).sort().join(',')}|${Object.keys(library.watched).sort().join(',')}`
    : page === 'liked-movies' ? Object.keys(library.liked).sort().join(',') : ''
  const recommendationLibrary = useMemo(
    () => page === 'for-you' ? { liked: library.liked, watched: library.watched } : null,
    [library.liked, library.watched, page],
  )
  const sourceItems = useMemo<MovieItem[]>(
    () => page === 'liked-movies'
      ? Object.values(library.liked).map((movie) => ({ movie }))
      : items.slice(0, limit),
    [items, library.liked, limit, page],
  )
  const filterMovieIds = useMemo(
    () => [...new Set(sourceItems.map(({ movie }) => movie.id))].slice(0, 100),
    [sourceItems],
  )
  const filterMovieIdsKey = filterMovieIds.join(',')
  const activeFilterMetadata = useMemo(
    () => (filterMovieIdsKey ? filterMetadata : {}),
    [filterMetadata, filterMovieIdsKey],
  )

  useEffect(() => {
    if (page === 'liked-movies' || page === 'by-actor' || page === 'by-description') return

    const controller = new AbortController()
    setLoading(true)
    const params = new URLSearchParams({ industry, limit: String(fetchLimit) })
    const load = page === 'for-you'
      ? request<{ items: MovieItem[] }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({ industry, ...recommendationLibrary, limit: fetchLimit }),
          signal: controller.signal,
        })
      : request<{ items: MovieItem[] }>(`/api/home/${page}?${params}`, { signal: controller.signal })
    load
      .then((response) => {
        setItems(response.items || [])
        setError('')
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Content could not be loaded.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [fetchLimit, industry, page, recommendationLibrary, request, savedSignature])

  useEffect(() => {
    if (!filterMovieIdsKey) return
    const controller = new AbortController()
    request<{ items: Record<string, MovieFilterMetadata> }>('/api/movies/filter-metadata', {
      method: 'POST',
      body: JSON.stringify({ movie_ids: filterMovieIdsKey.split(',') }),
      signal: controller.signal,
    })
      .then((response) => {
        if (!controller.signal.aborted) {
          setFilterMetadata(response.items || {})
          setFilterMetadataError('')
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setFilterMetadataError(reason instanceof Error ? reason.message : 'Saved filter data is unavailable.')
        }
      })
    return () => controller.abort()
  }, [filterMovieIdsKey, request])

  useEffect(() => {
    if (page !== 'by-actor' || actor) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: query, industry })
      request<{ items: typeof actors }>(`/api/actors?${params}`, { signal: controller.signal })
        .then((response) => { setActors(response.items || []); setError('') })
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
      limit: String(fetchLimit),
    })
    request<{ items: Movie[] }>(`/api/actors/${encodeURIComponent(actor.id)}/movies?${params}`, { signal: controller.signal })
      .then((response) => { setItems((response.items || []).map((movie) => ({ movie }))); setError('') })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Actor movies are unavailable.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [actor, fetchLimit, industry, page, request])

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
  const countries = [...new Set(sourceItems.map(({ movie }) => movie.country).filter((value): value is string => Boolean(value)))].sort()
  const languages = [...new Set(sourceItems.map(({ movie }) => movie.lang).filter((value): value is string => Boolean(value)))].sort()
  const years = [...new Set(sourceItems.map(({ movie }) => movie.year).filter((value): value is number => Number.isInteger(value)))].sort((a, b) => b - a)
  const canShowMovieGrid = (page !== 'by-actor' || Boolean(actor))
    && (page !== 'by-description' || descriptionSearched)
  const reviewCountsAvailable = sourceItems.some(({ movie }) => activeFilterMetadata[movie.id]?.review_count != null)
  const isFiltering = selectedGenres.length > 0
    || releaseMonth !== 'All months'
    || releaseEra !== 'all'
    || sortBy !== 'default'
    || Boolean(country || language || releaseYear || minimumImdb || minimumLeep)
    || hiddenGemsOnly
  const parsedMinImdb = minimumImdb && Number.isFinite(Number(minimumImdb)) ? Number(minimumImdb) : null
  const parsedMinLeep = minimumLeep && Number.isFinite(Number(minimumLeep)) ? Number(minimumLeep) : null

  const visibleItems = sourceItems.filter((item) => {
    const { movie } = item
    const metadata = activeFilterMetadata[movie.id] || {}
    const imdb = item.rating?.rating ?? movie.imdb_rating ?? movie.gem?.imdb_rating
    if (!matchesGenre(movie.genres, selectedGenres)) return false
    if (country && movie.country !== country) return false
    if (language && movie.lang !== language) return false
    if (releaseYear && String(movie.year || '') !== releaseYear) return false
    if (parsedMinImdb != null && (imdb == null || imdb < parsedMinImdb)) return false
    if (parsedMinLeep != null && (metadata.leep_score == null || metadata.leep_score < parsedMinLeep)) return false
    if (hiddenGemsOnly && !metadata.hidden_gem) return false
    if (releaseEra === 'recent' && (!movie.year || movie.year < new Date().getFullYear() - 5)) return false
    if (releaseEra === 'classic' && (!movie.year || movie.year > new Date().getFullYear() - 25)) return false
    if (sortBy === 'masterpieces' && (metadata.leep_score == null || metadata.leep_score < 95)) return false
    if (sortBy === 'leep-high' && metadata.leep_score == null) return false
    if (sortBy === 'leep-low' && metadata.leep_score == null) return false
    if (releaseMonth !== 'All months' && page === 'upcoming') {
      const month = movie.date
        ? new Date(`${movie.date}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
        : 'Unconfirmed'
      if (month !== releaseMonth) return false
    }
    return true
  })
  const ratingValue = (item: MovieItem) => item.movie.rating
  const imdbValue = (item: MovieItem) => item.rating?.rating ?? item.movie.imdb_rating ?? item.movie.gem?.imdb_rating
  const reviewValue = (item: MovieItem) => activeFilterMetadata[item.movie.id]?.review_count
  const scoreValue = (item: MovieItem) => activeFilterMetadata[item.movie.id]?.leep_score
  const sortedItems = [...visibleItems]
  const sortByValues: Partial<Record<SortValue, (item: MovieItem) => number | null | undefined>> = {
    newest: (item) => item.movie.date ? new Date(`${item.movie.date}T00:00:00`).getTime() : item.movie.year,
    oldest: (item) => item.movie.date ? new Date(`${item.movie.date}T00:00:00`).getTime() : item.movie.year,
    'audience-high': ratingValue,
    'audience-low': ratingValue,
    'reviews-high': reviewValue,
    'reviews-low': reviewValue,
    'imdb-high': imdbValue,
    'imdb-low': imdbValue,
    'leep-high': scoreValue,
    'leep-low': scoreValue,
  }
  const sortValue = sortByValues[sortBy]
  if (sortValue) {
    const descending = ['newest', 'audience-high', 'reviews-high', 'imdb-high', 'leep-high'].includes(sortBy)
    sortedItems.sort((left, right) => {
      const leftValue = sortValue(left)
      const rightValue = sortValue(right)
      if (leftValue == null) return rightValue == null ? 0 : 1
      if (rightValue == null) return -1
      return descending ? rightValue - leftValue : leftValue - rightValue
    })
  }

  function clearFilters() {
    setSelectedGenres([])
    setReleaseMonth('All months')
    setReleaseEra('all')
    setSortBy('default')
    setCountry('')
    setLanguage('')
    setReleaseYear('')
    setMinimumImdb('')
    setMinimumLeep('')
    setHiddenGemsOnly(false)
  }

  const selectedFilterLabels = [
    ...selectedGenres,
    ...(releaseEra !== 'all' ? [releaseEra === 'recent' ? 'Recent movies' : 'Classic movies'] : []),
    ...(country ? [`Country: ${country}`] : []),
    ...(language ? [`Language: ${language}`] : []),
    ...(releaseYear ? [`Year: ${releaseYear}`] : []),
    ...(minimumImdb ? [`IMDb ≥ ${minimumImdb}`] : []),
    ...(minimumLeep ? [`LEEP ≥ ${minimumLeep}`] : []),
    ...(hiddenGemsOnly ? ['Hidden Gems only'] : []),
    ...(releaseMonth !== 'All months' ? [`Release: ${releaseMonth}`] : []),
    ...(sortBy !== 'default' ? [`Sort: ${sortBy.replace('-', ' ')}`] : []),
  ]

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">DISCOVER</p>
        <h1>{content.title}</h1>
        <p>{content.subtitle}</p>
      </header>

      {canShowMovieGrid && (
        <section className="discovery-filters" aria-label="Movie filters">
          <div className="genre-filter">
            <h2>Genres</h2>
            <div className="genre-chips" role="group" aria-label="Filter by genre">
              {genreOptions.map((value) => {
                const selected = selectedGenres.includes(value)
                return (
                  <button
                    className={`filter-chip${selected ? ' selected' : ''}`}
                    type="button"
                    key={value}
                    aria-pressed={selected}
                    onClick={() => setSelectedGenres((current) => selected
                      ? current.filter((genre) => genre !== value)
                      : [...current, value])}
                  >{value}</button>
                )
              })}
            </div>
          </div>
          <div className="advanced-filters">
            <label>Sort by
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value as SortValue)}>
                <option value="default">Recommended order</option>
                <option value="newest">Newest releases</option>
                <option value="oldest">Oldest releases</option>
                <option value="audience-high">Highest audience rating</option>
                <option value="audience-low">Lowest audience rating</option>
                <option value="reviews-high" disabled={!reviewCountsAvailable}>Most reviewed{reviewCountsAvailable ? ' (cached TMDB reviews)' : ' (data unavailable)'}</option>
                <option value="reviews-low" disabled={!reviewCountsAvailable}>Least reviewed{reviewCountsAvailable ? ' (cached TMDB reviews)' : ' (data unavailable)'}</option>
                <option value="imdb-high">Highest IMDb rating</option>
                <option value="imdb-low">Lowest IMDb rating</option>
                <option value="leep-high">Highest LEEP score</option>
                <option value="leep-low">Lowest LEEP score</option>
                <option value="masterpieces">Masterpieces (95+)</option>
              </select>
            </label>
            <label>Release era
              <select value={releaseEra} onChange={(event) => setReleaseEra(event.target.value)}>
                <option value="all">Any release date</option>
                <option value="recent">Recent movies (last 5 years)</option>
                <option value="classic">Classic movies (25+ years)</option>
              </select>
            </label>
            {page === 'upcoming' && (
              <label>Release month
                <select value={releaseMonth} onChange={(event) => setReleaseMonth(event.target.value)}>
                  <option>All months</option>{upcomingMonths.map((value) => <option key={value}>{value}</option>)}
                </select>
              </label>
            )}
            {countries.length > 0 && (
              <label>Country
                <select value={country} onChange={(event) => setCountry(event.target.value)}>
                  <option value="">All countries</option>{countries.map((value) => <option key={value}>{value}</option>)}
                </select>
              </label>
            )}
            {languages.length > 0 && (
              <label>Language
                <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                  <option value="">All languages</option>{languages.map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
                </select>
              </label>
            )}
            {years.length > 0 && (
              <label>Release year
                <select value={releaseYear} onChange={(event) => setReleaseYear(event.target.value)}>
                  <option value="">All years</option>{years.map((value) => <option key={value}>{value}</option>)}
                </select>
              </label>
            )}
            <label>Minimum IMDb rating
              <input type="number" min="0" max="10" step="0.1" value={minimumImdb} onChange={(event) => setMinimumImdb(event.target.value)} placeholder="Any" />
            </label>
            <label>Minimum LEEP score
              <input type="number" min="0" max="100" step="1" value={minimumLeep} onChange={(event) => setMinimumLeep(event.target.value)} placeholder="Any" />
            </label>
            <label className="filter-checkbox">
              <input type="checkbox" checked={hiddenGemsOnly} onChange={(event) => setHiddenGemsOnly(event.target.checked)} />
              Hidden Gems only
            </label>
            {!reviewCountsAvailable && <span className="filter-data-note">Review counts aren’t stored for these movies, so review-volume sorting is unavailable.</span>}
          </div>
          {(isFiltering || selectedFilterLabels.length > 0) && (
            <div className="selected-filters" aria-live="polite">
              <span>{visibleItems.length} matching movies</span>
              {selectedFilterLabels.map((label) => <span className="selected-filter-tag" key={label}>{label}</span>)}
              <button type="button" className="clear-filters-button" onClick={clearFilters}>Clear all filters</button>
            </div>
          )}
          {filterMetadataError && <p className="muted-copy filter-data-note">Saved LEEP and review-volume data could not be loaded; those filters are unavailable.</p>}
        </section>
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
              items={sortedItems.slice(0, limit)}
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
          {(page === 'liked-movies' ? sortedItems.length > limit : items.length > limit && limit < maxLimit) && (
            <button className="show-more-button" type="button" onClick={() => setLimit((current) => Math.min(current + 30, maxLimit))}>Show more</button>
          )}
        </>
      )}
    </section>
  )
}
