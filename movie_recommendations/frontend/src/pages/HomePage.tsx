import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAppData } from '../api-context'
import {
  fetchHomepageVersion,
  fetchPublicHomepageSnapshot,
} from '../cache/homepageSnapshotClient'
import { scheduleHomePreload } from '../cache/preloader'
import {
  readForYouCache,
  readGenreCache,
  readHomepageSnapshot,
  writeForYouCache,
  writeGenreCache,
  writeHomepageSnapshot,
  type HomepageSectionPayload,
  type HomepageSnapshotData,
} from '../cache/leepDb'
import BrandMark from '../components/BrandMark'
import Icon from '../components/Icon'
import { usePageMeta } from '../hooks/usePageMeta'
import MovieGrid from '../components/MovieGrid'
import { SectionSkeleton } from '../components/Skeletons'
import type { Movie, MovieItem } from '../types'

const sections = [
  { title: 'Trending Movies', section: 'trending', to: '/trending', eager: true },
  { title: 'Movies for You', section: 'for-you', to: '/for-you', eager: true },
  { title: 'Family Movies', section: 'family', to: '/family' },
  { title: 'Upcoming Movies', section: 'upcoming', to: '/upcoming', upcoming: true },
  { title: "Editor's Choice", section: 'editors-choice', to: '/editors-choice' },
  { title: 'Hidden Gems', section: 'hidden-gems', to: '/hidden-gems' },
  { title: 'The Cinematic Vault Collections', section: 'collection', to: '/collection' },
] as const

type PublicSectionKey = 'trending' | 'family' | 'upcoming' | 'editors-choice' | 'hidden-gems' | 'collection'

function PublicHomeSection({
  title,
  section,
  to,
  eager = false,
  upcoming = false,
  collection,
  onCollectionChange,
  snapshotPayload,
  snapshotLoading,
  snapshotError,
}: {
  title: string
  section: PublicSectionKey
  to: string
  eager?: boolean
  upcoming?: boolean
  collection: string
  onCollectionChange: (value: string) => void
  snapshotPayload?: HomepageSectionPayload
  snapshotLoading: boolean
  snapshotError: string
}) {
  const { request, industry, profile, openMovie } = useAppData()
  const [visible, setVisible] = useState(eager)
  const [industryItems, setIndustryItems] = useState<MovieItem[]>([])
  const [industryError, setIndustryError] = useState('')
  const [industryLoading, setIndustryLoading] = useState(false)
  const hasPreferredRestriction = Boolean(profile?.profile?.preferred_industries?.length)
  const useSnapshot = industry === 'All' && !hasPreferredRestriction

  useEffect(() => {
    if (visible) return
    const node = document.getElementById(`home-${section}`)
    if (!node) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '500px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [section, visible])

  useEffect(() => {
    if (useSnapshot || !visible) return
    let active = true
    setIndustryLoading(true)
    setIndustryError('')
    const query = new URLSearchParams({ industry, limit: '30', collection })
    request<{ items: MovieItem[] }>(`/api/home/${section}?${query}`)
      .then((result) => { if (active) setIndustryItems(result.items || []) })
      .catch((reason: unknown) => {
        if (active) setIndustryError(reason instanceof Error ? reason.message : 'This section could not be loaded.')
      })
      .finally(() => { if (active) setIndustryLoading(false) })
    return () => { active = false }
  }, [collection, industry, request, section, useSnapshot, visible])

  const items = useSnapshot ? (snapshotPayload?.items || []) : industryItems
  const error = useSnapshot ? (!items.length ? snapshotError : '') : industryError
  const loading = useSnapshot ? (snapshotLoading && !items.length) : (industryLoading && !items.length)

  return (
    <section className="home-section" id={`home-${section}`} aria-label={title}>
      <div className="section-heading">
        <h2>{title}</h2>
        {section === 'collection' && (
          <label className="collection-select-label">
            <span className="sr-only">Choose collection</span>
            <select value={collection} onChange={(event) => onCollectionChange(event.target.value)}>
              <option>World Cinema</option>
              <option>Indian Cinema</option>
            </select>
          </label>
        )}
        <Link className="view-all-link" to={to}>View all <Icon name="arrow-right" size={18} /></Link>
      </div>
      {error ? <p className="error-message" role="alert">{error}</p>
        : loading ? <SectionSkeleton title={title} to={to} />
          : <MovieGrid
              items={items}
              onOpen={openMovie}
              upcoming={upcoming}
              carousel
              emptyMessage="No movies are available in this section yet."
            />}
    </section>
  )
}

const genreSections: { title: string; slug: string }[] = [
  { title: 'Action Movies', slug: 'action' },
  { title: 'Comedy Movies', slug: 'comedy' },
  { title: 'Suspense Movies', slug: 'suspense' },
  { title: 'Thriller Movies', slug: 'thriller' },
  { title: 'Drama Movies', slug: 'drama' },
  { title: 'Sci-Fi Movies', slug: 'sci-fi' },
]

function HomeGenreSection({ title, slug }: { title: string; slug: string }) {
  const { request, industry, profile, openMovie } = useAppData()
  const [visible, setVisible] = useState(false)
  const [items, setItems] = useState<MovieItem[]>([])
  const [loading, setLoading] = useState(false)
  const [revealCount, setRevealCount] = useState(15)
  const prefKey = (profile?.profile?.preferred_industries || []).join(',')
  const cacheKey = `genre:${slug}:${industry}:${prefKey}`

  useEffect(() => {
    if (visible) return
    const node = document.getElementById(`home-genre-${slug}`)
    if (!node) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '500px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [slug, visible])

  useEffect(() => {
    if (!visible) return
    let active = true
    setRevealCount(15)

    async function loadGenre() {
      const { entry, stale } = await readGenreCache(cacheKey)
      if (!active) return
      if (entry && entry.items.length > 0) {
        setItems(entry.items)
        setLoading(false)
        if (!stale) return
      } else {
        setLoading(true)
      }

      try {
        const params = new URLSearchParams({ genre: slug, industry, page: '1', limit: '30' })
        const res = await request<{ items: MovieItem[] }>(`/api/home/genre?${params}`)
        if (!active) return
        const nextItems = res.items || []
        setItems(nextItems)
        if (nextItems.length > 0) {
          await writeGenreCache(cacheKey, nextItems)
        }
      } catch {
        // Keep cached items if available.
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadGenre()
    return () => { active = false }
  }, [cacheKey, industry, request, slug, visible])

  if (!loading && items.length < 6 && visible) {
    return null
  }

  return (
    <section
      className="home-section"
      id={`home-genre-${slug}`}
      aria-label={title}
      onScrollCapture={(event) => {
        const target = event.target as HTMLElement
        if (target && target.classList?.contains('movie-rail')) {
          if (target.scrollLeft + target.clientWidth >= target.scrollWidth - 220) {
            setRevealCount((count) => Math.min(items.length, count + 15))
          }
        }
      }}
    >
      <div className="section-heading">
        <h2>{title}</h2>
        <Link className="view-all-link" to={`/genre/${slug}`}>View all <Icon name="arrow-right" size={18} /></Link>
      </div>
      {loading && !items.length ? (
        <SectionSkeleton title={title} to={`/genre/${slug}`} />
      ) : (
        <MovieGrid
          items={items.slice(0, revealCount)}
          onOpen={openMovie}
          carousel
          emptyMessage="No movies are available in this section yet."
        />
      )}
    </section>
  )
}

type ActorSpotlight = {
  actor: {
    id: string
    name: string
    photo: string | null
    count: number
  }
  items: MovieItem[]
}

function ActorSpotlightSections() {
  const { request, industry, library, openMovie, profile, session } = useAppData()
  const [spotlights, setSpotlights] = useState<ActorSpotlight[]>([])
  const accountKey = profile?.id || session?.user?.id || 'guest'
  const savedCount = Object.keys(library.liked).length + Object.keys(library.watched).length + Object.keys(library.reminders).length
  const cacheKey = `spotlights:${accountKey}:${industry}:${savedCount}`

  useEffect(() => {
    if (savedCount < 4) {
      setSpotlights([])
      return
    }
    let active = true
    try {
      const raw = localStorage.getItem(cacheKey)
      if (raw) {
        const parsed = JSON.parse(raw) as { expiresAt: number; spotlights: ActorSpotlight[] }
        if (parsed && Array.isArray(parsed.spotlights)) {
          setSpotlights(parsed.spotlights)
          if (parsed.expiresAt > Date.now()) return
        }
      }
    } catch {
      // Ignore corrupt cache.
    }

    const params = new URLSearchParams({ industry, limit: '30' })
    request<{ spotlights: ActorSpotlight[] }>(`/api/home/actor-spotlights?${params}`)
      .then((res) => {
        if (!active) return
        const next = res.spotlights || []
        setSpotlights(next)
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ expiresAt: Date.now() + 30 * 60 * 1000, spotlights: next }))
        } catch {
          // Ignore storage quota errors.
        }
      })
      .catch(() => {
        // Keep existing spotlights on failure.
      })
    return () => { active = false }
  }, [cacheKey, industry, request, savedCount])

  if (!spotlights.length) return null

  return (
    <>
      {spotlights.map((spot) => (
        <section className="home-section" key={spot.actor.id} aria-label={`More of ${spot.actor.name}`}>
          <div className="section-heading">
            <div className="spotlight-heading-group">
              {spot.actor.photo && (
                <img
                  className="spotlight-actor-avatar"
                  src={spot.actor.photo}
                  alt={spot.actor.name}
                  width="36"
                  height="36"
                  loading="lazy"
                />
              )}
              <h2>More of {spot.actor.name}</h2>
            </div>
            <Link className="view-all-link" to="/by-actor">View all <Icon name="arrow-right" size={18} /></Link>
          </div>
          <MovieGrid items={spot.items} onOpen={openMovie} carousel />
        </section>
      ))}
    </>
  )
}

function ForYouHomeSection({
  defaultPayload,
  snapshotLoading,
}: {
  defaultPayload?: HomepageSectionPayload
  snapshotLoading: boolean
}) {
  const { request, industry, library, openMovie, profile, session } = useAppData()
  const accountKey = profile?.id || session?.user?.id || 'guest'
  const [items, setItems] = useState<MovieItem[]>(() => defaultPayload?.items || [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [cacheChecked, setCacheChecked] = useState(false)
  const requestSeqRef = useRef(0)

  const likedIds = useMemo(() => Object.keys(library.liked).sort(), [library.liked])
  const watchedIds = useMemo(() => Object.keys(library.watched).sort(), [library.watched])
  const hasPersonalSignal = likedIds.length > 0 || watchedIds.length > 0
  const savedSignature = useMemo(
    () => `${likedIds.join(',')}|${watchedIds.join(',')}`,
    [likedIds, watchedIds],
  )
  const recommendationLibrary = useMemo(
    () => ({ liked: library.liked, watched: library.watched }),
    [library.liked, library.watched],
  )

  // Keep default For You visible when there are no likes/watched or before personalized cache loads.
  useEffect(() => {
    if (!hasPersonalSignal && industry === 'All' && defaultPayload?.items?.length) {
      setItems(defaultPayload.items)
      setError('')
    }
  }, [defaultPayload, hasPersonalSignal, industry])

  // Load device-cached personalized recommendations for the active account first.
  useEffect(() => {
    let active = true
    setCacheChecked(false)
    readForYouCache(accountKey)
      .then(({ entry }) => {
        if (!active) return
        if (entry && entry.items.length > 0 && hasPersonalSignal) {
          setItems(entry.items)
          setError('')
        } else if (!hasPersonalSignal && industry === 'All' && defaultPayload?.items?.length) {
          setItems(defaultPayload.items)
        }
      })
      .finally(() => {
        if (active) setCacheChecked(true)
      })
    return () => { active = false }
  }, [accountKey, defaultPayload, hasPersonalSignal, industry])

  // Background personalization when user has likes/watched (or non-default industry).
  useEffect(() => {
    if (!cacheChecked) return
    if (!hasPersonalSignal && industry === 'All') return

    let active = true
    const seq = ++requestSeqRef.current
    const timer = window.setTimeout(async () => {
      if (!active || seq !== requestSeqRef.current) return
      if (hasPersonalSignal) {
        const { entry, expired } = await readForYouCache(accountKey)
        if (!active || seq !== requestSeqRef.current) return
        if (entry && !expired && entry.signature === savedSignature && entry.industry === industry && entry.items.length > 0) {
          setItems(entry.items)
          return
        }
      }

      if (!items.length) setLoading(true)
      try {
        const result = await request<{ items: MovieItem[]; note?: string }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({ industry, ...recommendationLibrary, limit: 30 }),
        })
        if (!active || seq !== requestSeqRef.current) return
        const nextItems = Array.isArray(result.items) ? result.items : []
        if (nextItems.length > 0) {
          setItems(nextItems)
          setError('')
          if (hasPersonalSignal) {
            await writeForYouCache(accountKey, savedSignature, industry, nextItems, result.note)
          }
        }
      } catch (reason) {
        if (!active || seq !== requestSeqRef.current) return
        // Preserve previously visible recommendations and cache on failure.
        if (!items.length && defaultPayload?.items?.length) {
          setItems(defaultPayload.items)
        } else if (!items.length) {
          setError(reason instanceof Error ? reason.message : 'Recommendations could not be loaded.')
        }
      } finally {
        if (active && seq === requestSeqRef.current) setLoading(false)
      }
    }, 220)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [
    accountKey,
    cacheChecked,
    defaultPayload,
    hasPersonalSignal,
    industry,
    items.length,
    recommendationLibrary,
    request,
    savedSignature,
  ])

  const showSkeleton = (loading || (snapshotLoading && !hasPersonalSignal)) && !items.length

  return (
    <section className="home-section" id="home-for-you" aria-label="Movies for You">
      <div className="section-heading">
        <h2>Movies for You</h2>
        <Link className="view-all-link" to="/for-you">View all <Icon name="arrow-right" size={18} /></Link>
      </div>
      {error && !items.length ? <p className="error-message" role="alert">{error}</p>
        : showSkeleton ? <SectionSkeleton title="Movies for You" to="/for-you" />
          : <MovieGrid
              items={items}
              onOpen={openMovie}
              carousel
              emptyMessage="No recommendations are available yet. Like or mark films as watched to get started."
            />}
    </section>
  )
}

function SeriesHomeRow({
  title,
  cacheKey,
  endpoint,
}: {
  title: string
  cacheKey: string
  endpoint: string
}) {
  const { request, openMovie } = useAppData()
  const [items, setItems] = useState<MovieItem[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    void readGenreCache(cacheKey).then(({ entry }) => {
      if (active && entry?.items?.length) {
        setItems(entry.items)
        setLoading(false)
      }
    })
    request<{ items: Movie[] }>(endpoint, { signal: controller.signal })
      .then((res) => {
        if (!active || controller.signal.aborted) return
        const mapped: MovieItem[] = (res.items || []).slice(0, 18).map((s) => ({
          movie: { ...s, media_type: 'tv' },
          rating: s.rating != null ? { rating: s.rating, votes: s.votes ?? undefined } : null,
        }))
        setItems(mapped)
        if (mapped.length) void writeGenreCache(cacheKey, mapped)
      })
      .catch(() => { /* Keep cached items on transient failure */ })
      .finally(() => {
        if (active && !controller.signal.aborted) setLoading(false)
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [cacheKey, endpoint, request])

  if (!loading && items.length === 0) return null
  return (
    <section className="home-section">
      <div className="section-heading">
        <h2>{title}</h2>
        <Link className="view-all-link" to="/series">
          <span>View all</span>
          <Icon name="arrow-right" size={14} />
        </Link>
      </div>
      {loading && items.length === 0 ? (
        <SectionSkeleton title={title} to="/series" />
      ) : (
        <MovieGrid items={items} onOpen={openMovie} carousel />
      )}
    </section>
  )
}

export default function HomePage() {
  usePageMeta({
    title: 'Leep — Movie Recommendations by Actor, Plot & Mood',
    description:
      'Discover your next movie to watch on Leep. Browse trending Bollywood and world cinema, or find films by actor, plot description, and mood.',
    canonicalPath: '/',
  })
  const { request, openMovie, session, industry, profile, library } = useAppData()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Movie[]>([])
  const [searchError, setSearchError] = useState('')
  const [searching, setSearching] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [searchFilter, setSearchFilter] = useState<'all' | 'movie' | 'tv'>('all')
  const [collection, setCollection] = useState('World Cinema')
  const [snapshot, setSnapshot] = useState<HomepageSnapshotData | null>(null)
  const [snapshotLoading, setSnapshotLoading] = useState(true)
  const [snapshotError, setSnapshotError] = useState('')

  useEffect(() => {
    let active = true
    async function loadHomepage() {
      const { snapshot: cached, expired } = await readHomepageSnapshot()
      if (!active) return
      if (cached) {
        setSnapshot(cached)
        setSnapshotLoading(false)
        setSnapshotError('')
        try {
          const remoteVersion = await fetchHomepageVersion()
          if (!active) return
          if (expired || (remoteVersion.version > 0 && remoteVersion.version !== cached.version)) {
            const fresh = await fetchPublicHomepageSnapshot()
            if (!active) return
            await writeHomepageSnapshot(fresh)
            setSnapshot(fresh)
          }
        } catch {
          // Backend/Supabase unavailable: keep displaying valid cached snapshot silently.
        }
        return
      }

      setSnapshotLoading(true)
      try {
        const fresh = await fetchPublicHomepageSnapshot()
        if (!active) return
        setSnapshot(fresh)
        setSnapshotError('')
        await writeHomepageSnapshot(fresh)
      } catch (reason) {
        if (!active) return
        setSnapshotError(reason instanceof Error ? reason.message : 'Homepage could not be loaded.')
      } finally {
        if (active) setSnapshotLoading(false)
      }
    }
    void loadHomepage()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (snapshotLoading) return
    return scheduleHomePreload({
      isSignedIn: Boolean(session?.access_token),
      accountKey: profile?.id || session?.user?.id || 'guest',
      industry,
      preferredIndustries: profile?.profile?.preferred_industries || [],
      library,
      request,
    })
  }, [industry, library, profile?.id, profile?.profile?.preferred_industries, request, session?.access_token, session?.user?.id, snapshotLoading])

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!query.trim()) {
      setResults([])
      setSearchError('Enter a movie title to search.')
      setHasSearched(false)
      return
    }
    setSearching(true)
    setSearchError('')
    setHasSearched(false)
    try {
      const params = new URLSearchParams({ q: query.trim() })
      const response = await request<{ items: Movie[] }>(`/api/search?${params}`)
      setResults(response.items || [])
      setSearchFilter('all')
      setHasSearched(true)
    } catch (reason) {
      setSearchError(reason instanceof Error ? reason.message : 'Title search is unavailable.')
      setResults([])
      setHasSearched(true)
    } finally {
      setSearching(false)
    }
  }

  return (
    <>
      <section className="home-hero">
        <BrandMark />
        <p className="eyebrow">{snapshot?.hero?.eyebrow || 'A WORLD OF STORIES'}</p>
        <h1>Find your next <span>favourite film</span></h1>
        <p className="hero-subtitle">{snapshot?.hero?.subtitle || 'Search by title, or explore by actor, story or mood.'}</p>
        <form className="hero-search" onSubmit={submitSearch}>
          <span className="search-icon"><Icon name="search" /></span>
          <input
            aria-label="Search movies"
            type="search"
            placeholder="Type a movie title"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setHasSearched(false)
              setSearchError('')
            }}
          />
          <button type="submit" disabled={searching}>{searching ? 'Searching…' : 'Search'}</button>
        </form>
        <p className="muted-copy search-scope-note">{snapshot?.hero?.search_scope_note || 'Search covers all industries'}</p>
        {searchError && <p className="error-message" role="alert">{searchError}</p>}
        {!searching && hasSearched && query.trim() && !searchError && results.length === 0 && (
          <p className="empty-state" role="status">No title matches that search. Try another title.</p>
        )}
        {results.length > 0 && (() => {
          const filteredResults = results.filter((item) => {
            if (searchFilter === 'all') return true
            const mt = item.media_type === 'tv' ? 'tv' : 'movie'
            return mt === searchFilter
          })
          return (
            <div className="home-search-results">
              <div className="section-heading">
                <h2>Search results</h2>
                <div className="media-segment-filter" role="tablist" aria-label="Filter search results by type">
                  {(['all', 'movie', 'tv'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={searchFilter === tab}
                      className={`media-segment-btn${searchFilter === tab ? ' is-active' : ''}`}
                      onClick={() => setSearchFilter(tab)}
                    >
                      {tab === 'all' ? 'All' : tab === 'movie' ? 'Movies' : 'Series'}
                    </button>
                  ))}
                </div>
              </div>
              <MovieGrid
                items={filteredResults.map((movie) => ({ movie }))}
                onOpen={openMovie}
                emptyMessage={`No ${searchFilter === 'tv' ? 'series' : 'movies'} match that search.`}
              />
            </div>
          )
        })()}
        <div className="hero-actions">
          <Link to="/by-actor"><Icon name="user" size={18} /> <span>Explore by actor</span></Link>
          <Link to="/by-description"><Icon name="message-square" size={18} /> <span>Find by description</span></Link>
        </div>
      </section>

      <div className="home-sections">
        {sections.map((sec) => {
          if (sec.section === 'for-you') {
            return (
              <ForYouHomeSection
                key={sec.section}
                defaultPayload={snapshot?.sections?.['for-you']}
                snapshotLoading={snapshotLoading}
              />
            )
          }
          const payload = sec.section === 'collection'
            ? snapshot?.sections?.collection?.[collection]
            : snapshot?.sections?.[sec.section]
          return (
            <PublicHomeSection
              key={sec.section}
              title={sec.title}
              section={sec.section}
              to={sec.to}
              eager={'eager' in sec ? sec.eager : false}
              upcoming={'upcoming' in sec ? sec.upcoming : false}
              collection={collection}
              onCollectionChange={setCollection}
              snapshotPayload={payload}
              snapshotLoading={snapshotLoading}
              snapshotError={snapshotError}
            />
          )
        })}
        {genreSections.map((sec) => (
          <HomeGenreSection key={sec.slug} title={sec.title} slug={sec.slug} />
        ))}
        <SeriesHomeRow
          title="Trending Web Series"
          cacheKey="series:home:trending:All"
          endpoint="/api/series/trending?industry=All&page=1"
        />
        <SeriesHomeRow
          title={industry && industry !== 'All' ? `Popular Web Series in ${industry}` : 'Popular Web Series'}
          cacheKey={`series:home:popular:${industry || 'All'}`}
          endpoint={`/api/series/discover?${new URLSearchParams({ industry: industry || 'All', sort: 'popularity', page: '1' })}`}
        />
        <ActorSpotlightSections />
      </div>
    </>
  )
}
