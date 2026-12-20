import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAppData } from '../api-context'
import BrandMark from '../components/BrandMark'
import Icon from '../components/Icon'
import MovieGrid from '../components/MovieGrid'
import { SectionSkeleton } from '../components/Skeletons'
import type { Movie, MovieItem } from '../types'

const sections = [
  { title: 'Trending Movies', section: 'trending', to: '/trending', eager: true },
  { title: 'Movies for You', section: 'for-you', to: '/for-you' },
  { title: 'Family Movies', section: 'family', to: '/family' },
  { title: 'Upcoming Movies', section: 'upcoming', to: '/upcoming', upcoming: true },
  { title: "Editor's Choice", section: 'editors-choice', to: '/editors-choice' },
  { title: 'Hidden Gems', section: 'hidden-gems', to: '/hidden-gems' },
  { title: 'The Cinematic Vault Collections', section: 'collection', to: '/collection' },
]

function HomeSection({
  title,
  section,
  to,
  eager = false,
  upcoming = false,
  collection,
  onCollectionChange,
}: {
  title: string
  section: string
  to: string
  eager?: boolean
  upcoming?: boolean
  collection: string
  onCollectionChange: (value: string) => void
}) {
  const { request, industry, library, openMovie } = useAppData()
  const [visible, setVisible] = useState(eager)
  const [items, setItems] = useState<MovieItem[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const savedSignature = section === 'for-you'
    ? `${Object.keys(library.liked).sort().join(',')}|${Object.keys(library.watched).sort().join(',')}`
    : ''
  const recommendationLibrary = useMemo(
    () => section === 'for-you' ? { liked: library.liked, watched: library.watched } : null,
    [library.liked, library.watched, section],
  )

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
    if (!visible) return
    let active = true
    setLoading(true)
    setError('')
    const query = new URLSearchParams({ industry, limit: '30', collection })
    const requestData = section === 'for-you'
      ? request<{ items: MovieItem[]; note?: string }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({ industry, ...recommendationLibrary, limit: 30 }),
        })
      : request<{ items: MovieItem[] }>(`/api/home/${section}?${query}`)
    requestData
      .then((result) => { if (active) setItems(result.items || []) })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'This section could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [collection, industry, recommendationLibrary, request, savedSignature, section, visible])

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
        : loading && !items.length ? <SectionSkeleton title={title} to={to} />
          : <MovieGrid
              items={items}
              onOpen={openMovie}
              upcoming={upcoming}
              carousel
              emptyMessage={section === 'for-you' ? 'No recommendations are available yet. Like or mark films as watched to get started.' : 'No movies are available in this section yet.'}
            />}
    </section>
  )
}

export default function HomePage() {
  const { request, industry, setIndustry, profile, openMovie } = useAppData()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Movie[]>([])
  const [searchError, setSearchError] = useState('')
  const [searching, setSearching] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [collection, setCollection] = useState('World Cinema')
  const [industrySheetOpen, setIndustrySheetOpen] = useState(false)
  const industryOptions = profile?.industries?.length ? profile.industries : ['All']

  useEffect(() => {
    if (!industrySheetOpen) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIndustrySheetOpen(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [industrySheetOpen])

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
      const response = await request<{ items: Movie[] }>(`/api/search/title?${params}`)
      setResults(response.items || [])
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
        <p className="eyebrow">A WORLD OF STORIES</p>
        <h1>Find your next <span>favourite film</span></h1>
        <p className="hero-subtitle">Search by title, or explore by actor, story or mood.</p>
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
        <p className="muted-copy search-scope-note">Search covers all industries</p>
        {searchError && <p className="error-message" role="alert">{searchError}</p>}
        {!searching && hasSearched && query.trim() && !searchError && results.length === 0 && (
          <p className="empty-state" role="status">No title matches that search. Try another title.</p>
        )}
        {results.length > 0 && (
          <div className="home-search-results">
            <div className="section-heading"><h2>Search results</h2></div>
            <MovieGrid items={results.map((movie) => ({ movie }))} onOpen={openMovie} />
          </div>
        )}
        <div className="hero-actions">
          <Link to="/by-actor"><Icon name="user" size={18} /> <span>Explore by actor</span></Link>
          <Link to="/by-description"><Icon name="message-square" size={18} /> <span>Find by description</span></Link>
        </div>
      </section>

      <div className="mobile-industry-row">
        <button
          type="button"
          className="mobile-industry-chip"
          aria-haspopup="dialog"
          aria-expanded={industrySheetOpen}
          onClick={() => setIndustrySheetOpen(true)}
        >
          <span>Industry: <strong>{industry}</strong></span>
          <Icon name="chevron-down" size={16} />
        </button>
      </div>

      {industrySheetOpen && (
        <div
          className="bottom-sheet-backdrop"
          role="presentation"
          onClick={() => setIndustrySheetOpen(false)}
        >
          <div
            className="bottom-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Select film industry"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="bottom-sheet-handle" aria-hidden="true" />
            <div className="bottom-sheet-header">
              <h2>Select Industry</h2>
              <button
                type="button"
                className="bottom-sheet-close"
                aria-label="Close industry selector"
                onClick={() => setIndustrySheetOpen(false)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="bottom-sheet-options" role="listbox" aria-label="Film industries">
              {industryOptions.map((option) => {
                const selected = option === industry
                return (
                  <button
                    key={option}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`bottom-sheet-option${selected ? ' selected' : ''}`}
                    onClick={() => {
                      setIndustry(option)
                      setIndustrySheetOpen(false)
                    }}
                  >
                    <span>{option}</span>
                    {selected && <Icon name="check" size={18} />}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <div className="home-sections">
        {sections.map((section) => (
          <HomeSection
            key={section.section}
            {...section}
            collection={collection}
            onCollectionChange={setCollection}
          />
        ))}
      </div>
    </>
  )
}
