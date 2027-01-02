import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useAppData } from '../api-context'
import Icon, { type IconName } from './Icon'
import MovieCard from './MovieCard'
import MovieGrid from './MovieGrid'
import type { Movie, MovieItem } from '../types'

const MAX_CHARS = 400
const STORAGE_KEY = 'leep-by-description-state'

const ROTATING_PLACEHOLDERS = [
  'A heist thriller with a twist ending…',
  'A heartwarming road trip movie with great music…',
  'A detective solving a cold case in a snowy town…',
  'A sci-fi movie about memory and identity…',
  'An underdog sports drama based on true events…',
]

const LOADING_MESSAGES = [
  'Reading your description…',
  'Matching plots…',
  'Picking the best films…',
]

const EXAMPLE_PROMPTS: { label: string; subtitle: string; icon: IconName }[] = [
  {
    label: 'A heist thriller directed by Christopher Nolan',
    subtitle: 'Smart twists, high stakes, and taut pacing',
    icon: 'flame',
  },
  {
    label: 'Feel-good family movie for a rainy day',
    subtitle: 'Warm, funny, and easy to watch together',
    icon: 'heart',
  },
  {
    label: 'Slow-burn mystery in a small town',
    subtitle: 'Secrets, atmosphere, and gripping clues',
    icon: 'search',
  },
  {
    label: 'Mind-bending sci-fi about time',
    subtitle: 'Big ideas, paradoxes, and wild visuals',
    icon: 'sparkles',
  },
  {
    label: 'Romantic comedy set in a wedding',
    subtitle: 'Charming chaos, laughs, and chemistry',
    icon: 'star',
  },
  {
    label: 'A revenge story with a strong hero',
    subtitle: 'Intense action and unforgettable payoffs',
    icon: 'gem',
  },
]

type SavedState = {
  query: string
  searchedQuery: string
  items: MovieItem[]
  caption: string
  series: MovieItem[]
  hasSearched: boolean
}

function readSavedState(): SavedState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SavedState>
    if (!parsed || typeof parsed !== 'object') return null
    return {
      query: typeof parsed.query === 'string' ? parsed.query : '',
      searchedQuery: typeof parsed.searchedQuery === 'string' ? parsed.searchedQuery : '',
      items: Array.isArray(parsed.items) ? parsed.items : [],
      caption: typeof parsed.caption === 'string' ? parsed.caption : '',
      series: Array.isArray(parsed.series) ? parsed.series : [],
      hasSearched: Boolean(parsed.hasSearched),
    }
  } catch {
    return null
  }
}

function writeSavedState(state: SavedState) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* Ignore storage errors */
  }
}

export default function ByDescriptionView({
  onOpenMovie,
}: {
  onOpenMovie: (movie: Movie) => void
}) {
  const { request } = useAppData()
  const [initialSaved] = useState<SavedState | null>(() => readSavedState())

  const [query, setQuery] = useState(() => initialSaved?.query || '')
  const [searchedQuery, setSearchedQuery] = useState(() => initialSaved?.searchedQuery || '')
  const [items, setItems] = useState<MovieItem[]>(() => initialSaved?.items || [])
  const [caption, setCaption] = useState(() => initialSaved?.caption || '')
  const [series, setSeries] = useState<MovieItem[]>(() => initialSaved?.series || [])
  const [hasSearched, setHasSearched] = useState(() => Boolean(initialSaved?.hasSearched))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [placeholderIndex, setPlaceholderIndex] = useState(0)
  const [loadingMsgIndex, setLoadingMsgIndex] = useState(0)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const searchCardRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Rotate placeholder every 4s while textarea is empty
  useEffect(() => {
    if (query.length > 0) return
    const timer = window.setInterval(() => {
      setPlaceholderIndex((idx) => (idx + 1) % ROTATING_PLACEHOLDERS.length)
    }, 4000)
    return () => window.clearInterval(timer)
  }, [query.length])

  // Rotate loading message while searching
  useEffect(() => {
    if (!loading) {
      setLoadingMsgIndex(0)
      return
    }
    const timer = window.setInterval(() => {
      setLoadingMsgIndex((idx) => (idx + 1) % LOADING_MESSAGES.length)
    }, 2200)
    return () => window.clearInterval(timer)
  }, [loading])

  // Auto-grow textarea between 3 and 8 lines
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const lineHeight = 24
    const minHeight = lineHeight * 3 + 24
    const maxHeight = lineHeight * 8 + 24
    el.style.height = `${Math.min(maxHeight, Math.max(minHeight, el.scrollHeight))}px`
  }, [query])

  // Persist state in sessionStorage
  useEffect(() => {
    writeSavedState({ query, searchedQuery, items, caption, series, hasSearched })
  }, [caption, hasSearched, items, query, searchedQuery, series])

  useEffect(() => () => abortRef.current?.abort(), [])

  const trimmed = query.trim()
  const canSearch = trimmed.length >= 3 && !loading

  const runSearch = useCallback(async (text?: string) => {
    const target = (text ?? query).trim()
    if (target.length < 3) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setLoading(true)
    setError('')
    setHasSearched(true)
    setSearchedQuery(target)

    try {
      const response = await request<{
        items: MovieItem[]
        caption?: string
        series?: MovieItem[]
      }>('/api/search/description', {
        method: 'POST',
        body: JSON.stringify({ query: target }),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setItems(response.items || [])
      setCaption(response.caption || '')
      setSeries(response.series || [])
      setError('')
    } catch (reason) {
      if (controller.signal.aborted || (reason instanceof DOMException && reason.name === 'AbortError')) return
      setError("We couldn't search right now.")
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [query, request])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void runSearch()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && canSearch) {
      event.preventDefault()
      void runSearch()
    }
  }

  const fillExample = (example: string) => {
    setQuery(example)
    setError('')
    window.setTimeout(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(example.length, example.length)
      }
    }, 10)
  }

  const handleEditQuery = () => {
    searchCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    window.setTimeout(() => textareaRef.current?.focus(), 200)
  }

  return (
    <div className="bd-page">
      {/* Hero Header */}
      <header className="bd-hero">
        <div className="bd-hero-pattern" aria-hidden="true" />
        <p className="eyebrow bd-eyebrow">DISCOVER</p>
        <h1 className="bd-title">By Description</h1>
        <p className="bd-subtitle">
          Describe a plot, scene, genre, or mood to find a matching movie.
        </p>
      </header>

      <div className="bd-container">
        {/* Centered Glass Search Card */}
        <div className="bd-search-card" ref={searchCardRef}>
          <form className="bd-form" onSubmit={handleSubmit}>
            <div className="bd-label-row">
              <label htmlFor="description-query" className="bd-label">
                What do you feel like watching?
              </label>
            </div>

            <textarea
              ref={textareaRef}
              id="description-query"
              className="bd-textarea"
              value={query}
              onChange={(event) => setQuery(event.target.value.slice(0, MAX_CHARS))}
              onKeyDown={handleKeyDown}
              maxLength={MAX_CHARS}
              rows={3}
              placeholder={ROTATING_PLACEHOLDERS[placeholderIndex]}
              aria-describedby="bd-search-hint"
            />

            <div className="bd-meta-controls">
              <span className="bd-counter" aria-live="polite">
                {query.length} / {MAX_CHARS}
              </span>
              {query.length > 0 && (
                <button
                  type="button"
                  className="bd-clear-btn"
                  onClick={() => {
                    setQuery('')
                    setError('')
                    textareaRef.current?.focus()
                  }}
                >
                  Clear
                </button>
              )}
            </div>

            {/* Example Chips */}
            <div className="bd-chips-wrap">
              <div className="bd-chips" role="group" aria-label="Example descriptions">
                {EXAMPLE_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="bd-chip"
                    onClick={() => fillExample(item.label)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Submit Row */}
            <div className="bd-submit-row">
              <button
                type="submit"
                className="bd-submit-btn"
                disabled={!canSearch}
              >
                {loading ? (
                  <>
                    <span className="bd-spinner" aria-hidden="true" />
                    <span>Finding films…</span>
                  </>
                ) : (
                  <>
                    <Icon name="sparkles" size={18} />
                    <span>Find matching films</span>
                  </>
                )}
              </button>
            </div>

            <p id="bd-search-hint" className="bd-hint">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z" />
              </svg>
              <span>Search covers all industries</span>
            </p>
          </form>
        </div>

        {/* Error State */}
        {error && (
          <div className="error-message bd-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void runSearch()}
            >
              Try again
            </button>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <section className="bd-results" aria-live="polite">
            <p className="bd-loading-text">{LOADING_MESSAGES[loadingMsgIndex]}</p>
            <div className="bd-skeleton-grid" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div className="bd-skeleton-card" key={idx} />
              ))}
            </div>
          </section>
        )}

        {/* Results State */}
        {!loading && hasSearched && items.length > 0 && (
          <section className="bd-results" aria-live="polite">
            <div className="bd-results-header">
              <div>
                <h2 className="bd-section-title">
                  Films matching your description
                  <span className="bd-count"> · {items.length}</span>
                </h2>
                {searchedQuery && (
                  <p className="bd-quoted-query">
                    &ldquo;{searchedQuery}&rdquo;{' '}
                    <button type="button" className="bd-edit-link" onClick={handleEditQuery}>
                      Edit
                    </button>
                  </p>
                )}
                {caption && <p className="bd-caption">{caption}</p>}
              </div>
            </div>

            <div className="movie-grid">
              {items.map((item, idx) => (
                <div className="bd-result-item" key={item.movie.id}>
                  <MovieCard
                    movie={item.movie}
                    rating={item.rating}
                    onOpen={onOpenMovie}
                    eager={idx < 12}
                  />
                  {item.reason && (
                    <p className="bd-reason">{item.reason}</p>
                  )}
                </div>
              ))}
            </div>

            {series.length > 0 && (
              <section className="bd-series-section">
                <h3 className="bd-section-title">More from the same series</h3>
                <p className="bd-caption">From TMDB collections. Spin-offs or linked universes may be missing.</p>
                <MovieGrid items={series} onOpen={onOpenMovie} />
              </section>
            )}
          </section>
        )}

        {/* Empty Results State */}
        {!loading && hasSearched && !error && items.length === 0 && (
          <section className="bd-empty-card" aria-live="polite">
            <h2>No films found for that description.</h2>
            <ul className="bd-tips">
              <li>Try adding a genre (thriller, drama, sci-fi, comedy)</li>
              <li>Mention a mood (heartwarming, tense, funny, dark)</li>
              <li>Name an actor, director, or setting</li>
            </ul>
            <div className="bd-chips bd-chips-centered" role="group" aria-label="Try an example description">
              {EXAMPLE_PROMPTS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="bd-chip"
                  onClick={() => fillExample(item.label)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Initial "Try these" Cards Section */}
        {!loading && !hasSearched && (
          <section className="bd-try-section">
            <h2 className="bd-section-title">Try these</h2>
            <div className="bd-try-grid">
              {EXAMPLE_PROMPTS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="bd-try-card"
                  onClick={() => fillExample(item.label)}
                >
                  <span className="bd-try-icon" aria-hidden="true">
                    <Icon name={item.icon} size={20} />
                  </span>
                  <strong className="bd-try-title">{item.label}</strong>
                  <span className="bd-try-sub">{item.subtitle}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
