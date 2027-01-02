import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAppData } from '../api-context'
import { readGenreCache } from '../cache/leepDb'
import { ActorAvatar } from '../components/ActorCard'
import ByActorBrowse from '../components/ByActorView'
import MovieGrid from '../components/MovieGrid'
import curatedActorsData from '../data/curated_actors.json'
import { PageSkeleton } from '../components/Skeletons'
import { usePageMeta } from '../hooks/usePageMeta'
import type { Movie, MovieFilterMetadata, MovieItem } from '../types'

const genreOptions = [
  'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Drama', 'Fantasy',
  'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller', 'War', 'History', 'Documentary',
]

type SortValue =
  | 'default'
  | 'newest'
  | 'oldest'
  | 'reviews-high'
  | 'reviews-low'
  | 'imdb-high'
  | 'imdb-low'
  | 'leep-high'
  | 'leep-low'
  | 'masterpieces'

type ActorItem = {
  id: string
  name: string
  image: string
  industry?: string
}

type CachedFilterPayload = {
  expiresAt: number
  items: MovieItem[]
  hasMore: boolean
  exhausted: boolean
  metadata: Record<string, MovieFilterMetadata>
}

const FILTER_CACHE_TTL_MS = 15 * 60 * 1000
const filterResponseCache = new Map<string, CachedFilterPayload>()
const actorSuggestionCache = new Map<string, { expiresAt: number; items: ActorItem[] }>()

const SORT_LABELS: Record<SortValue, string> = {
  default: 'Recommended',
  newest: 'Newest',
  oldest: 'Oldest',
  'reviews-high': 'Most reviewed',
  'reviews-low': 'Least reviewed',
  'imdb-high': 'IMDb high-low',
  'imdb-low': 'IMDb low-high',
  'leep-high': 'LEEP high-low',
  'leep-low': 'LEEP low-high',
  masterpieces: 'Masterpieces',
}

const SORT_METRICS: Array<
  | { key: string; label: string; paired: false; value: SortValue }
  | { key: string; label: string; paired: true; high: SortValue; low: SortValue }
> = [
  { key: 'default', label: 'Recommended', paired: false, value: 'default' },
  { key: 'date', label: 'Release date', paired: true, high: 'newest', low: 'oldest' },
  { key: 'imdb', label: 'IMDb rating', paired: true, high: 'imdb-high', low: 'imdb-low' },
  { key: 'leep', label: 'LEEP score', paired: true, high: 'leep-high', low: 'leep-low' },
  { key: 'reviews', label: 'Reviews', paired: true, high: 'reviews-high', low: 'reviews-low' },
  { key: 'masterpieces', label: 'Masterpieces (95+)', paired: false, value: 'masterpieces' },
]

function SortSelector({
  value,
  onChange,
  reviewCountsAvailable,
}: {
  value: SortValue
  onChange: (next: SortValue) => void
  reviewCountsAvailable: boolean
}) {
  const activeMetric = SORT_METRICS.find((metric) => (
    metric.paired ? metric.high === value || metric.low === value : metric.value === value
  )) || SORT_METRICS[0]
  const isDescending = activeMetric.paired ? value === activeMetric.high : true

  return (
    <div className="sort-selector-group">
      <label className="sort-selector-label" htmlFor="sort-by-select">Sort by</label>
      <div className="sort-controls">
        <select
          id="sort-by-select"
          value={activeMetric.key}
          onChange={(event) => {
            const nextMetric = SORT_METRICS.find((metric) => metric.key === event.target.value)
            if (!nextMetric) return
            onChange(nextMetric.paired ? nextMetric.high : nextMetric.value)
          }}
        >
          {SORT_METRICS.map((metric) => (
            <option
              key={metric.key}
              value={metric.key}
              disabled={metric.key === 'reviews' && !reviewCountsAvailable}
            >
              {metric.label}
            </option>
          ))}
        </select>
        {activeMetric.paired && (
          <button
            type="button"
            className="sort-direction-toggle"
            aria-label={`Sort direction: ${isDescending ? 'Highest first' : 'Lowest first'}`}
            aria-pressed={isDescending}
            onClick={() => onChange(isDescending ? activeMetric.low : activeMetric.high)}
          >
            {isDescending ? '↓ High → Low' : '↑ Low → High'}
          </button>
        )}
      </div>
    </div>
  )
}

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
  trending: {
    title: 'Trending',
    subtitle: 'Discover the Bollywood and world cinema films people are watching and talking about.',
    metaTitle: 'Trending Movies — Leep',
    metaDescription: 'Browse trending Bollywood, Hollywood, and world cinema movies on Leep with verified ratings and filters.',
  },
  'for-you': {
    title: 'For You',
    subtitle: 'Personalized movie recommendations shaped around the films and industries you like.',
    metaTitle: 'Personalized Movie Picks — Leep',
    metaDescription: 'Get personalized Bollywood and world cinema movie recommendations tailored to your taste on Leep.',
  },
  family: {
    title: 'Family Movies',
    subtitle: 'Popular family-friendly films across your favourite industries.',
    metaTitle: 'Family Movies — Leep',
    metaDescription: 'Explore popular family-friendly movies across Bollywood, Hollywood, and world cinema on Leep.',
  },
  'by-actor': {
    title: 'By Actor',
    subtitle: 'Find films by searching your favourite actors across Bollywood, Hollywood, and world cinema.',
    metaTitle: 'Find Movies by Actor — Leep',
    metaDescription: 'Search actors and explore their complete filmography across Bollywood and world cinema on Leep.',
  },
  'by-description': {
    title: 'By Description',
    subtitle: 'Describe a plot, scene, genre, or mood to find a matching movie.',
    metaTitle: 'Find a Movie by Plot Description — Leep',
    metaDescription: 'Find movies by plot description, scene, or mood on Leep across Bollywood and world cinema.',
  },
  upcoming: {
    title: 'Upcoming',
    subtitle: 'Keep track of upcoming Bollywood and world cinema films expected to arrive soon.',
    metaTitle: 'Upcoming Movies — Leep',
    metaDescription: 'Discover upcoming movie releases across Bollywood, Hollywood, and world cinema on Leep.',
  },
  'liked-movies': {
    title: 'Liked Movies',
    subtitle: 'Your personal collection of saved films.',
    metaTitle: 'Liked Movies — Leep',
    metaDescription: 'View and filter your saved liked movies on Leep.',
  },
} as const

type DiscoveryPageId = keyof typeof pages

export default function DiscoveryPage({ page }: { page: DiscoveryPageId }) {
  usePageMeta({
    title: pages[page].metaTitle,
    description: pages[page].metaDescription,
    canonicalPath: `/${page}`,
  })
  const { request, profile, industry, library, openMovie, forYouStale, clearForYouStale } = useAppData()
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
  const [actor, setActor] = useState<ActorItem | null>(null)
  const [actors, setActors] = useState<ActorItem[]>([])
  const [industryActorsMap, setIndustryActorsMap] = useState<Record<string, ActorItem[]>>({})
  const [actorChipIndustry, setActorChipIndustry] = useState<string>('All')
  const [actorSearching, setActorSearching] = useState(false)
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [limit, setLimit] = useState(30)
  const [batch, setBatch] = useState(0)
  const [serverHasMore, setServerHasMore] = useState(false)
  const [serverExhausted, setServerExhausted] = useState(false)
  const [actorTotalMatching, setActorTotalMatching] = useState<number | null>(null)
  const [actorNearestSuggestion, setActorNearestSuggestion] = useState<string | null>(null)
  const [nextPageCursor, setNextPageCursor] = useState<number | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const maxLimit = page === 'for-you' ? 60 : 100
  const fetchLimit = Math.min(limit + 1, maxLimit)

  const showGenreFilter = page !== 'for-you'
  const showSortControl = page !== 'by-actor' && page !== 'by-description'
  const effectiveGenres = useMemo(
    () => (showGenreFilter ? selectedGenres : []),
    [selectedGenres, showGenreFilter],
  )
  const effectiveSortBy: SortValue = showSortControl ? sortBy : 'default'

  const isFiltering = effectiveGenres.length > 0
    || releaseMonth !== 'All months'
    || releaseEra !== 'all'
    || effectiveSortBy !== 'default'
    || Boolean(country || language || releaseYear || minimumImdb || minimumLeep)
    || hiddenGemsOnly

  const serverFiltersActive = isFiltering && (page === 'trending' || page === 'upcoming' || page === 'for-you' || page === 'family' || (page === 'by-actor' && Boolean(actor)))

  const savedSignature = page === 'for-you'
    ? `${Object.keys(library.liked).sort().join(',')}|${Object.keys(library.watched).sort().join(',')}`
    : page === 'liked-movies' ? Object.keys(library.liked).sort().join(',') : ''
  const recommendationLibrary = useMemo(
    () => page === 'for-you' ? { liked: library.liked, watched: library.watched } : null,
    [library.liked, library.watched, page],
  )
  const filterKey = useMemo(() => JSON.stringify({
    page,
    industry: page === 'by-actor' ? 'All' : industry,
    actorId: actor?.id || '',
    selectedGenres: [...effectiveGenres].sort(),
    releaseMonth,
    releaseEra,
    sortBy: effectiveSortBy,
    country,
    language,
    releaseYear,
    minimumImdb,
    minimumLeep,
    hiddenGemsOnly,
    savedSignature,
    batch,
    limit,
  }), [actor?.id, batch, country, effectiveGenres, effectiveSortBy, hiddenGemsOnly, industry, language, limit, minimumImdb, minimumLeep, page, releaseEra, releaseMonth, releaseYear, savedSignature])

  const filterQueryParams = useMemo(() => {
    const params = new URLSearchParams()
    if (effectiveGenres.length) params.set('genres', effectiveGenres.join(','))
    if (releaseEra !== 'all') params.set('era', releaseEra)
    if (releaseYear) params.set('year', releaseYear)
    if (language) params.set('language', language)
    if (country) params.set('country', country)
    if (releaseMonth !== 'All months') params.set('release_month', releaseMonth)
    if (minimumImdb && Number.isFinite(Number(minimumImdb))) params.set('min_imdb', minimumImdb)
    if (minimumLeep && Number.isFinite(Number(minimumLeep))) params.set('min_leep', minimumLeep)
    if (hiddenGemsOnly) params.set('hidden_gems_only', 'true')
    if (effectiveSortBy !== 'default') params.set('sort_by', effectiveSortBy)
    if (batch > 0) params.set('batch', String(batch))
    return params
  }, [batch, country, effectiveGenres, effectiveSortBy, hiddenGemsOnly, language, minimumImdb, minimumLeep, releaseEra, releaseMonth, releaseYear])

  useEffect(() => {
    if (page === 'liked-movies' || page === 'by-actor' || page === 'by-description') return

    if (page === 'for-you' && forYouStale) {
      for (const key of filterResponseCache.keys()) {
        if (key.includes('"page":"for-you"')) filterResponseCache.delete(key)
      }
      clearForYouStale()
    }

    const cached = filterResponseCache.get(filterKey)
    if (cached && cached.expiresAt > Date.now()) {
      setItems((prev) => {
        if (batch === 0) return cached.items
        const existing = new Map(prev.map((row) => [row.movie.id, row]))
        for (const row of cached.items) existing.set(row.movie.id, row)
        return [...existing.values()]
      })
      if (Object.keys(cached.metadata).length > 0) {
        setFilterMetadata((prev) => ({ ...prev, ...cached.metadata }))
      }
      setServerHasMore(cached.hasMore)
      setServerExhausted(cached.exhausted)
      setError('')
      setLoading(false)
      return
    }

    const controller = new AbortController()
    let hasPreloaded = false
    if (!serverFiltersActive && batch === 0 && (page === 'trending' || page === 'family')) {
      void readGenreCache(`preload:${page}:${industry}`).then(({ entry }) => {
        if (!controller.signal.aborted && entry && entry.items.length > 0) {
          hasPreloaded = true
          setItems(entry.items)
          setLoading(false)
        }
      })
    }
    setLoading(true)
    if (batch === 0 && !hasPreloaded) {
      setItems([])
      setNextPageCursor(null)
    }
    const requestLimit = serverFiltersActive ? Math.max(15, Math.min(limit, maxLimit)) : fetchLimit
    const params = new URLSearchParams({ industry, limit: String(requestLimit) })
    if (serverFiltersActive) {
      filterQueryParams.forEach((val, key) => params.set(key, val))
    }

    const trendingParams = new URLSearchParams({
      industry,
      limit: String(requestLimit),
      page: String(batch === 0 ? 1 : (nextPageCursor ?? batch * 5 + 1)),
    })
    filterQueryParams.forEach((val, key) => {
      if (key !== 'batch') trendingParams.set(key, val)
    })

    const load = page === 'for-you'
      ? request<{ items: MovieItem[]; has_more?: boolean; exhausted?: boolean; next_page?: number | null; filter_metadata?: Record<string, MovieFilterMetadata> }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({
            industry,
            ...recommendationLibrary,
            limit: requestLimit,
            ...(serverFiltersActive ? Object.fromEntries(filterQueryParams.entries()) : {}),
            ...(serverFiltersActive && minimumImdb ? { min_imdb: Number(minimumImdb) } : {}),
            ...(serverFiltersActive && minimumLeep ? { min_leep: Number(minimumLeep) } : {}),
            ...(serverFiltersActive && releaseYear ? { year: Number(releaseYear) } : {}),
            hidden_gems_only: hiddenGemsOnly,
            batch,
          }),
          signal: controller.signal,
        })
      : page === 'trending' && serverFiltersActive
        ? request<{ items: MovieItem[]; has_more?: boolean; exhausted?: boolean; next_page?: number | null; filter_metadata?: Record<string, MovieFilterMetadata> }>(`/api/trending?${trendingParams}`, { signal: controller.signal })
        : request<{ items: MovieItem[]; has_more?: boolean; exhausted?: boolean; next_page?: number | null; filter_metadata?: Record<string, MovieFilterMetadata> }>(`/api/home/${page}?${params}`, { signal: controller.signal })
    load
      .then((response) => {
        const nextItems = response.items || []
        const hasMore = Boolean(response.has_more)
        const exhausted = Boolean(response.exhausted)
        const meta = response.filter_metadata || {}
        setNextPageCursor(response.next_page ?? null)
        filterResponseCache.set(filterKey, {
          expiresAt: Date.now() + FILTER_CACHE_TTL_MS,
          items: nextItems,
          hasMore,
          exhausted,
          metadata: meta,
        })
        setItems((prev) => {
          if (batch === 0) return nextItems
          const existing = new Map(prev.map((row) => [row.movie.id, row]))
          for (const row of nextItems) existing.set(row.movie.id, row)
          return [...existing.values()]
        })
        if (Object.keys(meta).length > 0) {
          setFilterMetadata((prev) => ({ ...prev, ...meta }))
        }
        setServerHasMore(hasMore)
        setServerExhausted(exhausted)
        setError('')
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : "We couldn't load this right now.")
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [batch, clearForYouStale, fetchLimit, filterKey, filterQueryParams, forYouStale, hiddenGemsOnly, industry, limit, maxLimit, minimumImdb, minimumLeep, nextPageCursor, page, recommendationLibrary, releaseYear, request, retryKey, savedSignature, serverFiltersActive])

  const sourceItems = useMemo<MovieItem[]>(
    () => page === 'liked-movies'
      ? Object.values(library.liked).map((movie) => ({ movie }))
      : serverFiltersActive ? items : items.slice(0, limit),
    [items, library.liked, limit, page, serverFiltersActive],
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
    if (!filterMovieIdsKey) return
    const missingIds = filterMovieIdsKey.split(',').filter((id) => filterMetadata[id] === undefined)
    if (!missingIds.length) return
    const controller = new AbortController()
    request<{ items: Record<string, MovieFilterMetadata> }>('/api/movies/filter-metadata', {
      method: 'POST',
      body: JSON.stringify({ movie_ids: missingIds }),
      signal: controller.signal,
    })
      .then((response) => {
        if (!controller.signal.aborted) {
          setFilterMetadata((prev) => ({ ...prev, ...(response.items || {}) }))
          setFilterMetadataError('')
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setFilterMetadataError(reason instanceof Error ? reason.message : 'Saved filter data is unavailable.')
        }
      })
    return () => controller.abort()
  }, [filterMetadata, filterMovieIdsKey, request])

  // Load full per-industry curated actor lists with TMDB IDs & photos (bypasses multi-industry 24-cap)
  useEffect(() => {
    if (page !== 'by-actor' || actor) return
    const curatedIndustries = Object.keys(curatedActorsData)
    const targets = actorChipIndustry === 'All'
      ? curatedIndustries
      : curatedIndustries.includes(actorChipIndustry) ? [actorChipIndustry] : []

    let active = true
    const controller = new AbortController()

    // Hydrate cached per-industry lists immediately
    const initial: Record<string, ActorItem[]> = {}
    const toFetch: string[] = []
    for (const ind of targets) {
      const cacheKey = `${ind}|`
      const mem = actorSuggestionCache.get(cacheKey)
      if (mem && mem.expiresAt > Date.now() && mem.items.length > 0) {
        initial[ind] = mem.items
        continue
      }
      try {
        const raw = localStorage.getItem(`preload:actors:${ind}:`)
        if (raw) {
          const parsed = JSON.parse(raw) as { expiresAt: number; items: ActorItem[] }
          if (Array.isArray(parsed.items) && parsed.items.length > 0) {
            initial[ind] = parsed.items
            if (parsed.expiresAt > Date.now()) continue
          }
        }
      } catch { /* Ignore */ }
      toFetch.push(ind)
    }
    if (Object.keys(initial).length > 0) {
      setIndustryActorsMap((prev) => ({ ...prev, ...initial }))
    }

    if (!toFetch.length) return () => { active = false; controller.abort() }

    // Fetch missing/stale industries with limited concurrency
    const fetchIndustry = async (ind: string) => {
      try {
        const params = new URLSearchParams({ q: '', industry: ind })
        const response = await request<{ items: ActorItem[] }>(`/api/actors?${params}`, { signal: controller.signal })
        if (!active || controller.signal.aborted) return
        const nextItems = response.items || []
        if (nextItems.length > 0) {
          actorSuggestionCache.set(`${ind}|`, { expiresAt: Date.now() + FILTER_CACHE_TTL_MS, items: nextItems })
          try {
            localStorage.setItem(
              `preload:actors:${ind}:`,
              JSON.stringify({ expiresAt: Date.now() + FILTER_CACHE_TTL_MS, items: nextItems }),
            )
          } catch { /* Ignore */ }
          setIndustryActorsMap((prev) => ({ ...prev, [ind]: nextItems }))
        }
      } catch {
        // Keep curated placeholder list visible if this industry request fails
      }
    }

    void (async () => {
      const concurrency = 3
      for (let i = 0; i < toFetch.length; i += concurrency) {
        if (!active || controller.signal.aborted) break
        await Promise.all(toFetch.slice(i, i + concurrency).map(fetchIndustry))
      }
    })()

    return () => {
      active = false
      controller.abort()
    }
  }, [actor, actorChipIndustry, page, request, retryKey])

  // Debounced all-industry actor search (only when query is non-empty)
  useEffect(() => {
    if (page !== 'by-actor' || actor) return
    const trimmed = query.trim()
    if (!trimmed) {
      setActorSearching(false)
      setActors([])
      return
    }
    setActorSearching(true)
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed })
      request<{ items: ActorItem[] }>(`/api/actors?${params}`, { signal: controller.signal })
        .then((response) => {
          setActors(response.items || [])
          setError('')
        })
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) {
            setError(reason instanceof Error ? reason.message : "We couldn't load this right now.")
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setActorSearching(false)
        })
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [actor, page, query, request, retryKey])

  useEffect(() => {
    if (page !== 'by-actor' || !actor) return

    const cached = filterResponseCache.get(filterKey)
    if (cached && cached.expiresAt > Date.now()) {
      setItems((prev) => {
        if (batch === 0) return cached.items
        const existing = new Map(prev.map((row) => [row.movie.id, row]))
        for (const row of cached.items) existing.set(row.movie.id, row)
        return [...existing.values()]
      })
      setServerHasMore(cached.hasMore)
      setServerExhausted(cached.exhausted)
      setError('')
      setLoading(false)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    const requestLimit = serverFiltersActive ? Math.max(15, Math.min(limit, maxLimit)) : fetchLimit
    const params = new URLSearchParams({
      name: actor.name,
      image: actor.image,
      industry: 'All',
      limit: String(requestLimit),
    })
    filterQueryParams.forEach((val, key) => params.set(key, val))
    request<{
      items: Movie[]
      movie_items?: MovieItem[]
      total_matching?: number
      nearest_suggestion?: string | null
      has_more?: boolean
      exhausted?: boolean
      filter_metadata?: Record<string, MovieFilterMetadata>
    }>(
      `/api/actors/${encodeURIComponent(actor.id)}/movies?${params}`,
      { signal: controller.signal },
    )
      .then((response) => {
        if (controller.signal.aborted) return
        const nextItems = response.movie_items || (response.items || []).map((movie) => ({ movie }))
        const hasMore = Boolean(response.has_more)
        const exhausted = Boolean(response.exhausted)
        const meta = response.filter_metadata || {}
        setActorTotalMatching(typeof response.total_matching === 'number' ? response.total_matching : nextItems.length)
        setActorNearestSuggestion(response.nearest_suggestion || null)
        filterResponseCache.set(filterKey, {
          expiresAt: Date.now() + FILTER_CACHE_TTL_MS,
          items: nextItems,
          hasMore,
          exhausted,
          metadata: meta,
        })
        setItems((prev) => {
          if (batch === 0) return nextItems
          const existing = new Map(prev.map((row) => [row.movie.id, row]))
          for (const row of nextItems) existing.set(row.movie.id, row)
          return [...existing.values()]
        })
        if (Object.keys(meta).length > 0) {
          setFilterMetadata((prev) => ({ ...prev, ...meta }))
        }
        setServerHasMore(hasMore)
        setServerExhausted(exhausted)
        setError('')
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Actor movies are unavailable.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [actor, batch, fetchLimit, filterKey, filterQueryParams, industry, limit, maxLimit, page, request, serverFiltersActive])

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
        body: JSON.stringify({ query: description.trim() }),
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
  const reviewCountsAvailable = sourceItems.some(({ movie }) =>
    activeFilterMetadata[movie.id]?.review_count != null || movie.votes != null,
  )
  const parsedMinImdb = minimumImdb && Number.isFinite(Number(minimumImdb)) ? Number(minimumImdb) : null
  const parsedMinLeep = minimumLeep && Number.isFinite(Number(minimumLeep)) ? Number(minimumLeep) : null

  const visibleItems = sourceItems.filter((item) => {
    const { movie } = item
    const metadata = activeFilterMetadata[movie.id] || {}
    const imdb = item.rating?.rating ?? movie.imdb_rating ?? movie.gem?.imdb_rating
    const genresForClientCheck = (page === 'trending' && serverFiltersActive)
      ? selectedGenres.filter((g) => g !== 'Biography')
      : selectedGenres
    if (!matchesGenre(movie.genres, genresForClientCheck)) return false
    if (country && movie.country !== country) return false
    if (language && movie.lang !== language) return false
    if (releaseYear && String(movie.year || '') !== releaseYear) return false
    if (parsedMinImdb != null && (imdb == null || imdb < parsedMinImdb)) return false
    if (parsedMinLeep != null && (metadata.leep_score == null || metadata.leep_score < parsedMinLeep)) return false
    if (hiddenGemsOnly && !metadata.hidden_gem) return false
    if (releaseEra === 'recent' && (!movie.year || movie.year < new Date().getFullYear() - 5)) return false
    if (releaseEra === 'classic' && (!movie.year || movie.year > new Date().getFullYear() - 25)) return false
    if (sortBy === 'masterpieces' && (
      metadata.leep_score == null
      || metadata.leep_score < 95
      || (metadata.leep_status || 'Verified') !== 'Verified'
    )) return false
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
  const imdbValue = (item: MovieItem) => item.rating?.rating ?? item.movie.imdb_rating ?? item.movie.gem?.imdb_rating
  const reviewValue = (item: MovieItem) => activeFilterMetadata[item.movie.id]?.review_count ?? item.movie.votes
  const scoreValue = (item: MovieItem) => activeFilterMetadata[item.movie.id]?.leep_score
  const sortedItems = [...visibleItems]
  const sortByValues: Partial<Record<SortValue, (item: MovieItem) => number | null | undefined>> = {
    newest: (item) => item.movie.date ? new Date(`${item.movie.date}T00:00:00`).getTime() : item.movie.year,
    oldest: (item) => item.movie.date ? new Date(`${item.movie.date}T00:00:00`).getTime() : item.movie.year,
    'reviews-high': reviewValue,
    'reviews-low': reviewValue,
    'imdb-high': imdbValue,
    'imdb-low': imdbValue,
    'leep-high': scoreValue,
    'leep-low': scoreValue,
  }
  const sortValue = sortByValues[effectiveSortBy]
  if (sortValue) {
    const descending = ['newest', 'reviews-high', 'imdb-high', 'leep-high'].includes(effectiveSortBy)
    sortedItems.sort((left, right) => {
      const leftValue = sortValue(left)
      const rightValue = sortValue(right)
      if (leftValue == null) return rightValue == null ? 0 : 1
      if (rightValue == null) return -1
      return descending ? rightValue - leftValue : leftValue - rightValue
    })
  }

  function resetPagination(nextGenreCount?: number) {
    const genreCount = nextGenreCount ?? selectedGenres.length
    setBatch(0)
    setLimit(page === 'trending' && genreCount > 0 ? 20 : 30)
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
    resetPagination()
  }

  const selectedFilterLabels = [
    ...effectiveGenres,
    ...(releaseEra !== 'all' ? [releaseEra === 'recent' ? 'Recent movies' : releaseEra === '2010s' ? '2010s' : 'Classic movies'] : []),
    ...(country ? [`Country: ${country}`] : []),
    ...(language ? [`Language: ${language}`] : []),
    ...(releaseYear ? [`Year: ${releaseYear}`] : []),
    ...(minimumImdb ? [`IMDb ≥ ${minimumImdb}`] : []),
    ...(minimumLeep ? [`LEEP ≥ ${minimumLeep}`] : []),
    ...(hiddenGemsOnly ? ['Hidden Gems only'] : []),
    ...(releaseMonth !== 'All months' ? [`Release: ${releaseMonth}`] : []),
    ...(effectiveSortBy !== 'default' ? [`Sort: ${effectiveSortBy.replace('-', ' ')}`] : []),
  ]

  const [sortSheetOpen, setSortSheetOpen] = useState(false)
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false)
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)
  const mobileGenreRowRef = useRef<HTMLDivElement>(null)
  const sheetTouchStartY = useRef<number | null>(null)

  const advancedFilterCount =
    (releaseEra !== 'all' ? 1 : 0)
    + (country ? 1 : 0)
    + (language ? 1 : 0)
    + (releaseYear ? 1 : 0)
    + (minimumImdb ? 1 : 0)
    + (minimumLeep ? 1 : 0)
    + (hiddenGemsOnly ? 1 : 0)
    + (releaseMonth !== 'All months' ? 1 : 0)

  const removableFilterTags: { key: string; label: string; onRemove: () => void }[] = [
    ...effectiveGenres.map((genre) => ({
      key: `g:${genre}`,
      label: genre,
      onRemove: () => {
        const next = selectedGenres.filter((g) => g !== genre)
        resetPagination(next.length)
        setSelectedGenres(next)
      },
    })),
    ...(releaseEra !== 'all' ? [{
      key: 'era',
      label: releaseEra === 'recent' ? 'Recent movies' : releaseEra === '2010s' ? '2010s' : 'Classic movies',
      onRemove: () => { resetPagination(); setReleaseEra('all') },
    }] : []),
    ...(country ? [{ key: 'country', label: `Country: ${country}`, onRemove: () => { resetPagination(); setCountry('') } }] : []),
    ...(language ? [{ key: 'lang', label: `Language: ${language}`, onRemove: () => { resetPagination(); setLanguage('') } }] : []),
    ...(releaseYear ? [{ key: 'year', label: `Year: ${releaseYear}`, onRemove: () => { resetPagination(); setReleaseYear('') } }] : []),
    ...(minimumImdb ? [{ key: 'imdb', label: `IMDb ≥ ${minimumImdb}`, onRemove: () => { resetPagination(); setMinimumImdb('') } }] : []),
    ...(minimumLeep ? [{ key: 'leep', label: `LEEP ≥ ${minimumLeep}`, onRemove: () => { resetPagination(); setMinimumLeep('') } }] : []),
    ...(hiddenGemsOnly ? [{ key: 'gems', label: 'Hidden Gems', onRemove: () => { resetPagination(); setHiddenGemsOnly(false) } }] : []),
    ...(releaseMonth !== 'All months' ? [{ key: 'month', label: releaseMonth, onRemove: () => { resetPagination(); setReleaseMonth('All months') } }] : []),
    ...(effectiveSortBy !== 'default' ? [{ key: 'sort', label: `Sort: ${SORT_LABELS[effectiveSortBy]}`, onRemove: () => { resetPagination(); setSortBy('default') } }] : []),
  ]

  useEffect(() => {
    const row = mobileGenreRowRef.current
    if (!row) return
    const selected = row.querySelector<HTMLElement>('.filter-chip.selected')
    selected?.scrollIntoView({ inline: 'center', behavior: 'smooth', block: 'nearest' })
  }, [selectedGenres])

  const displayedItems = (serverFiltersActive ? sortedItems : sortedItems.slice(0, limit)).map((item) => {
    const meta = activeFilterMetadata[item.movie.id]
    if (meta?.leep_score != null && !item.movie.score) {
      return {
        ...item,
        movie: {
          ...item.movie,
          score: {
            final: meta.leep_score,
            classification: null,
            parameters: {},
            explanation: '',
            provisional: meta.leep_status !== 'Verified',
            audience_confidence: meta.leep_status === 'Verified' ? 'established' : 'provisional',
            audience_confidence_details: {},
          },
        },
      }
    }
    return item
  })
  const canShowMore = serverFiltersActive
    ? serverHasMore
    : (page === 'liked-movies' ? sortedItems.length > limit : items.length > limit && limit < maxLimit)
  const fewerThanFifteenNotice = isFiltering
    && !loading
    && canShowMovieGrid
    && !error
    && displayedItems.length > 0
    && displayedItems.length < 15
    && (serverExhausted || !serverFiltersActive)

  return (
    <section className={`content-page${page === 'by-actor' ? ' ba-content-page' : ''}`}>
      {page !== 'by-actor' && (
        <header className="page-heading">
          <p className="eyebrow">DISCOVER</p>
          <h1>{content.title}</h1>
          <p>{content.subtitle}</p>
        </header>
      )}
      {page === 'by-actor' && actor && (
        <header className="ba-profile-header">
          <ActorAvatar name={actor.name} image={actor.image} size={96} />
          <div className="ba-profile-info">
            <p className="eyebrow ba-eyebrow">FILMOGRAPHY</p>
            <h1 className="ba-profile-name">{actor.name}</h1>
            <div className="ba-profile-meta">
              {actor.industry && <span className="ba-actor-pill">{actor.industry}</span>}
              {!loading && actorTotalMatching !== null && (
                <span className="ba-movie-count" aria-live="polite">
                  {actorTotalMatching} {actorTotalMatching === 1 ? 'movie' : 'movies'}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            className="ba-back-btn"
            onClick={() => { setActor(null); setItems([]); resetPagination(); setActorTotalMatching(null); setError('') }}
          >
            Back to actors
          </button>
        </header>
      )}

      {canShowMovieGrid && (
        <>
          {/* Compact phone-only filter bar (<= 768px) */}
          <section className="mobile-filter-bar" aria-label="Compact movie filters">
            {showGenreFilter && (
              <div className="mobile-genre-scroll" ref={mobileGenreRowRef} role="group" aria-label="Filter by genre">
                <button
                  type="button"
                  className={`filter-chip${selectedGenres.length === 0 ? ' selected' : ''}`}
                  aria-pressed={selectedGenres.length === 0}
                  onClick={() => {
                    resetPagination(0)
                    setSelectedGenres([])
                  }}
                >
                  All
                </button>
                {genreOptions.map((value) => {
                  const selected = selectedGenres.includes(value)
                  return (
                    <button
                      className={`filter-chip${selected ? ' selected' : ''}`}
                      type="button"
                      key={value}
                      aria-pressed={selected}
                      onClick={() => {
                        const nextGenres = selected
                          ? selectedGenres.filter((genre) => genre !== value)
                          : [...selectedGenres, value]
                        resetPagination(nextGenres.length)
                        setSelectedGenres(nextGenres)
                      }}
                    >
                      {value}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="mobile-filter-actions-row">
              {showSortControl && (
                <button
                  type="button"
                  className="mobile-filter-pill"
                  aria-haspopup="dialog"
                  aria-expanded={sortSheetOpen}
                  onClick={() => setSortSheetOpen(true)}
                >
                  <span>Sort: {SORT_LABELS[effectiveSortBy]}</span>
                  <span aria-hidden="true">▾</span>
                </button>
              )}
              <button
                type="button"
                className={`mobile-filter-pill${advancedFilterCount > 0 ? ' has-active' : ''}`}
                aria-haspopup="dialog"
                aria-expanded={filtersSheetOpen}
                onClick={() => setFiltersSheetOpen(true)}
              >
                <span>Filters</span>
                {advancedFilterCount > 0 && <span className="mobile-filter-badge">{advancedFilterCount}</span>}
              </button>
            </div>

            {removableFilterTags.length > 0 && (
              <div className="mobile-active-tags" aria-live="polite">
                {removableFilterTags.map((tag) => (
                  <button
                    key={tag.key}
                    type="button"
                    className="selected-filter-tag removable-filter-tag"
                    onClick={tag.onRemove}
                    aria-label={`Remove ${tag.label} filter`}
                  >
                    <span>{tag.label}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {sortSheetOpen && typeof document !== 'undefined' && createPortal(
            <div className="bottom-sheet-backdrop" role="presentation" onClick={() => setSortSheetOpen(false)}>
              <div
                className="bottom-sheet"
                role="dialog"
                aria-modal="true"
                aria-label="Sort movies"
                onClick={(event) => event.stopPropagation()}
                onTouchStart={(event) => { sheetTouchStartY.current = event.touches[0]?.clientY ?? null }}
                onTouchEnd={(event) => {
                  const startY = sheetTouchStartY.current
                  const endY = event.changedTouches[0]?.clientY ?? null
                  sheetTouchStartY.current = null
                  if (startY !== null && endY !== null && endY - startY > 55) setSortSheetOpen(false)
                }}
              >
                <div className="bottom-sheet-handle" aria-hidden="true" />
                <div className="bottom-sheet-header">
                  <h2>Sort by</h2>
                  <button type="button" className="bottom-sheet-close" aria-label="Close sort" onClick={() => setSortSheetOpen(false)}>
                    ×
                  </button>
                </div>
                <div className="bottom-sheet-options">
                  {(Object.keys(SORT_LABELS) as SortValue[]).map((opt) => {
                    const disabled = (opt === 'reviews-high' || opt === 'reviews-low') && !reviewCountsAvailable
                    const selected = sortBy === opt
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={disabled}
                        className={`bottom-sheet-option${selected ? ' selected' : ''}`}
                        onClick={() => {
                          resetPagination()
                          setSortBy(opt)
                          setSortSheetOpen(false)
                        }}
                      >
                        <span>{SORT_LABELS[opt]}</span>
                        {selected && <span aria-hidden="true">✓</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>,
            document.body,
          )}

          {filtersSheetOpen && typeof document !== 'undefined' && createPortal(
            <div className="bottom-sheet-backdrop" role="presentation" onClick={() => setFiltersSheetOpen(false)}>
              <div
                className="bottom-sheet"
                role="dialog"
                aria-modal="true"
                aria-label="Filter movies"
                onClick={(event) => event.stopPropagation()}
                onTouchStart={(event) => { sheetTouchStartY.current = event.touches[0]?.clientY ?? null }}
                onTouchEnd={(event) => {
                  const startY = sheetTouchStartY.current
                  const endY = event.changedTouches[0]?.clientY ?? null
                  sheetTouchStartY.current = null
                  if (startY !== null && endY !== null && endY - startY > 55) setFiltersSheetOpen(false)
                }}
              >
                <div className="bottom-sheet-handle" aria-hidden="true" />
                <div className="bottom-sheet-header">
                  <h2>Filters</h2>
                  <button type="button" className="bottom-sheet-close" aria-label="Close filters" onClick={() => setFiltersSheetOpen(false)}>
                    ×
                  </button>
                </div>
                <div className="mobile-filters-sheet-fields">
                  <label>Release era
                    <select value={releaseEra} onChange={(event) => { resetPagination(); setReleaseEra(event.target.value) }}>
                      <option value="all">Any release date</option>
                      <option value="recent">Recent movies (last 5 years)</option>
                      <option value="2010s">2010s (2010–2019)</option>
                      <option value="classic">Classic movies (25+ years)</option>
                    </select>
                  </label>
                  {page === 'upcoming' && (
                    <label>Release month
                      <select value={releaseMonth} onChange={(event) => { resetPagination(); setReleaseMonth(event.target.value) }}>
                        <option>All months</option>{upcomingMonths.map((value) => <option key={value}>{value}</option>)}
                      </select>
                    </label>
                  )}
                  {countries.length > 0 && (
                    <label>Country
                      <select value={country} onChange={(event) => { resetPagination(); setCountry(event.target.value) }}>
                        <option value="">All countries</option>{countries.map((value) => <option key={value}>{value}</option>)}
                      </select>
                    </label>
                  )}
                  {languages.length > 0 && (
                    <label>Language
                      <select value={language} onChange={(event) => { resetPagination(); setLanguage(event.target.value) }}>
                        <option value="">All languages</option>{languages.map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
                      </select>
                    </label>
                  )}
                  {years.length > 0 && (
                    <label>Release year
                      <select value={releaseYear} onChange={(event) => { resetPagination(); setReleaseYear(event.target.value) }}>
                        <option value="">All years</option>{years.map((value) => <option key={value}>{value}</option>)}
                      </select>
                    </label>
                  )}
                  <label>Minimum IMDb rating
                    <input type="number" min="0" max="10" step="0.1" value={minimumImdb} onChange={(event) => { resetPagination(); setMinimumImdb(event.target.value) }} placeholder="e.g. 7.5" />
                  </label>
                  <label>Minimum LEEP score
                    <input type="number" min="0" max="100" step="1" value={minimumLeep} onChange={(event) => { resetPagination(); setMinimumLeep(event.target.value) }} placeholder="e.g. 80" />
                  </label>
                  <label className="filter-checkbox">
                    <input type="checkbox" checked={hiddenGemsOnly} onChange={(event) => { resetPagination(); setHiddenGemsOnly(event.target.checked) }} />
                    Hidden Gems only
                  </label>
                </div>
                <div className="mobile-filters-sheet-footer">
                  <button type="button" className="secondary-button" onClick={clearFilters}>Reset</button>
                  <button type="button" className="primary-link" onClick={() => setFiltersSheetOpen(false)}>Show results</button>
                </div>
              </div>
            </div>,
            document.body,
          )}

          {/* Desktop & tablet filter panel (>= 769px) */}
          <section className="discovery-filters desktop-filters-panel" aria-label="Movie filters">
            {showGenreFilter && (
              <div className="genre-filter">
                <h2>Genres</h2>
                <div className="genre-chips" role="group" aria-label="Filter by genre">
                  <button
                    type="button"
                    className={`filter-chip${selectedGenres.length === 0 ? ' selected' : ''}`}
                    aria-pressed={selectedGenres.length === 0}
                    onClick={() => {
                      resetPagination(0)
                      setSelectedGenres([])
                    }}
                  >
                    All
                  </button>
                  {genreOptions.map((value) => {
                    const selected = selectedGenres.includes(value)
                    return (
                      <button
                        className={`filter-chip${selected ? ' selected' : ''}`}
                        type="button"
                        key={value}
                        aria-pressed={selected}
                        onClick={() => {
                          const nextGenres = selected
                            ? selectedGenres.filter((genre) => genre !== value)
                            : [...selectedGenres, value]
                          resetPagination(nextGenres.length)
                          setSelectedGenres(nextGenres)
                        }}
                      >{value}</button>
                    )
                  })}
                </div>
              </div>
            )}
          <div className="filter-toolbar">
            {showSortControl && (
              <SortSelector
                value={effectiveSortBy}
                onChange={(nextSort) => { resetPagination(); setSortBy(nextSort) }}
                reviewCountsAvailable={reviewCountsAvailable}
              />
            )}
            <button
              type="button"
              className="filters-disclosure-summary"
              aria-expanded={moreFiltersOpen}
              aria-controls="advanced-filters-panel"
              onClick={() => setMoreFiltersOpen((open) => !open)}
            >
              <span>More filters</span>
              {advancedFilterCount > 0 && <span className="mobile-filter-badge">{advancedFilterCount}</span>}
              <span className="filters-disclosure-chevron" aria-hidden="true">▾</span>
            </button>
          </div>
          {moreFiltersOpen && (
            <div id="advanced-filters-panel" className="advanced-filters">
              <label>Release era
                <select value={releaseEra} onChange={(event) => { resetPagination(); setReleaseEra(event.target.value) }}>
                  <option value="all">Any release date</option>
                  <option value="recent">Recent movies (last 5 years)</option>
                  <option value="2010s">2010s (2010–2019)</option>
                  <option value="classic">Classic movies (25+ years)</option>
                </select>
              </label>
              {page === 'upcoming' && (
                <label>Release month
                  <select value={releaseMonth} onChange={(event) => { resetPagination(); setReleaseMonth(event.target.value) }}>
                    <option>All months</option>{upcomingMonths.map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
              )}
              {countries.length > 0 && (
                <label>Country
                  <select value={country} onChange={(event) => { resetPagination(); setCountry(event.target.value) }}>
                    <option value="">All countries</option>{countries.map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
              )}
              {languages.length > 0 && (
                <label>Language
                  <select value={language} onChange={(event) => { resetPagination(); setLanguage(event.target.value) }}>
                    <option value="">All languages</option>{languages.map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
                  </select>
                </label>
              )}
              {years.length > 0 && (
                <label>Release year
                  <select value={releaseYear} onChange={(event) => { resetPagination(); setReleaseYear(event.target.value) }}>
                    <option value="">All years</option>{years.map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
              )}
              <label htmlFor="min-imdb-filter">
                <span>Minimum IMDb rating</span>
                <input
                  id="min-imdb-filter"
                  type="number"
                  min="0"
                  max="10"
                  step="0.1"
                  value={minimumImdb}
                  onChange={(event) => { resetPagination(); setMinimumImdb(event.target.value) }}
                  placeholder="e.g. 7.5"
                />
              </label>
              <label htmlFor="min-leep-filter">
                <span>Minimum LEEP score</span>
                <input
                  id="min-leep-filter"
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={minimumLeep}
                  onChange={(event) => { resetPagination(); setMinimumLeep(event.target.value) }}
                  placeholder="e.g. 80"
                />
              </label>
              <label className="filter-checkbox-field" htmlFor="hidden-gems-filter">
                <span>Curation</span>
                <span className="filter-checkbox-box">
                  <input
                    id="hidden-gems-filter"
                    type="checkbox"
                    checked={hiddenGemsOnly}
                    onChange={(event) => { resetPagination(); setHiddenGemsOnly(event.target.checked) }}
                  />
                  <span>Hidden Gems only</span>
                </span>
              </label>
            </div>
          )}
          {(isFiltering || selectedFilterLabels.length > 0 || (page === 'by-actor' && actorTotalMatching !== null)) && !loading && (
            <div className="selected-filters" aria-live="polite">
              <span>
                {page === 'by-actor' && actorTotalMatching !== null
                  ? `${actorTotalMatching} movie${actorTotalMatching === 1 ? '' : 's'}`
                  : `${displayedItems.length} matching movies`}
              </span>
              {selectedFilterLabels.map((label) => <span className="selected-filter-tag" key={label}>{label}</span>)}
              {(isFiltering || selectedFilterLabels.length > 0) && (
                <button type="button" className="clear-filters-button" onClick={clearFilters}>Clear all filters</button>
              )}
            </div>
          )}
          {fewerThanFifteenNotice && (
            <p className="muted-copy filter-data-note" role="status">
              Only {displayedItems.length} movie{displayedItems.length === 1 ? '' : 's'} match these filters.
            </p>
          )}
          {filterMetadataError && <p className="muted-copy filter-data-note">Saved LEEP and review-volume data could not be loaded; those filters are unavailable.</p>}
        </section>
        </>
      )}
      {page === 'by-actor' && !actor && (
        <ByActorBrowse
          query={query}
          onQueryChange={(val) => setQuery(val)}
          searchResults={actors}
          industryActorsMap={industryActorsMap}
          suggestionsLoading={actorSearching}
          activeIndustry={actorChipIndustry}
          onIndustryChange={(ind) => setActorChipIndustry(ind)}
          preferredIndustries={profile?.profile?.preferred_industries || []}
          onSelectActor={(person) => {
            setItems([])
            resetPagination()
            setActorTotalMatching(null)
            setError('')
            if (person.id.startsWith('curated:')) {
              setLoading(true)
              const params = new URLSearchParams({ q: person.name })
              void request<{ items: ActorItem[] }>(`/api/actors?${params}`)
                .then((res) => {
                  const match = (res.items || []).find(
                    (a) => a.name.toLowerCase() === person.name.toLowerCase(),
                  ) || res.items?.[0]
                  if (match) {
                    setActor({ ...match, industry: match.industry || person.industry })
                  } else {
                    setError("We couldn't load this right now.")
                  }
                })
                .catch(() => setError("We couldn't load this right now."))
                .finally(() => setLoading(false))
              return
            }
            setActor(person)
          }}
          error={error}
          onRetry={() => { setError(''); setRetryKey((k) => k + 1) }}
          requestSearch={(val) => {
            setQuery(val)
            setRetryKey((k) => k + 1)
          }}
        />
      )}
      {page === 'by-description' && (
        <form className="description-form" onSubmit={searchDescription}>
          <label htmlFor="description-query">Your request</label>
          <textarea id="description-query" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} placeholder="A heist thriller directed by Christopher Nolan" />
          <button className="primary-link" type="submit" disabled={loading}>{loading ? 'Searching…' : 'Find matching films'}</button>
          <p className="muted-copy search-scope-note">Search covers all industries</p>
        </form>
      )}
      {page === 'for-you' && !Object.keys(library.liked).length && !Object.keys(library.watched).length && items.length > 0 && (
        <p className="empty-state">Like a movie or mark it watched to personalize these popular picks.</p>
      )}
      {caption && <p className="muted-copy">{caption}</p>}
      {error && (page !== 'by-actor' || Boolean(actor)) && (
        <div className="error-message" role="alert">
          <span>{error}</span>{' '}
          <button type="button" className="secondary-button" onClick={() => { setError(''); setRetryKey((k) => k + 1) }}>
            Try again
          </button>
        </div>
      )}
      {loading && !items.length ? <PageSkeleton /> : (
        <>
          {canShowMovieGrid && (!error || displayedItems.length > 0) && (
            <>
              <MovieGrid
                items={displayedItems}
                onOpen={openMovie}
                upcoming={page === 'upcoming'}
                emptyMessage={page === 'liked-movies'
                  ? 'No liked movies yet. Save a film with the heart button to see it here.'
                  : page === 'for-you'
                    ? 'No recommendations are available yet. Like or mark films as watched, then try again.'
                    : isFiltering
                      ? 'No movies match these filters.'
                      : 'No movies are available here yet.'}
              />
              {displayedItems.length === 0 && isFiltering && (
                <div className="show-more-wrap">
                  {page === 'by-actor' && actorNearestSuggestion && (
                    <p className="muted-copy" style={{ marginBottom: 8 }}>Suggestion: {actorNearestSuggestion}</p>
                  )}
                  <button type="button" className="secondary-button" onClick={clearFilters}>
                    Reset filters
                  </button>
                </div>
              )}
            </>
          )}
          {series.length > 0 && (
            <section className="related-series">
              <h2>More from the same series</h2>
              <p className="muted-copy">From TMDB collections. Spin-offs or linked universes may be missing.</p>
              <MovieGrid items={series} onOpen={openMovie} />
            </section>
          )}
          {canShowMore && (
            <button
              className="show-more-button"
              type="button"
              disabled={loading}
              onClick={() => {
                if (serverFiltersActive) {
                  setBatch((current) => current + 1)
                } else {
                  setLimit((current) => Math.min(current + 30, maxLimit))
                }
              }}
            >
              {loading ? 'Loading…' : 'Show more'}
            </button>
          )}
        </>
      )}
    </section>
  )
}
