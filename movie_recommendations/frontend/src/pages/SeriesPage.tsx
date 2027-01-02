import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAppData } from '../api-context'
import MovieGrid from '../components/MovieGrid'
import { PageSkeleton } from '../components/Skeletons'
import { usePageMeta } from '../hooks/usePageMeta'
import type { Movie, MovieItem } from '../types'

const SERIES_GENRES = [
  'All',
  'Action & Adventure',
  'Comedy',
  'Crime',
  'Drama',
  'Mystery',
  'Sci-Fi & Fantasy',
  'Animation',
  'Documentary',
  'Reality',
  'Kids',
]

const LANGUAGES = [
  { value: '', label: 'All languages' },
  { value: 'hi', label: 'Hindi' },
  { value: 'en', label: 'English' },
  { value: 'ko', label: 'Korean' },
  { value: 'ja', label: 'Japanese' },
  { value: 'te', label: 'Telugu' },
  { value: 'ta', label: 'Tamil' },
  { value: 'ml', label: 'Malayalam' },
  { value: 'kn', label: 'Kannada' },
  { value: 'mr', label: 'Marathi' },
]

export default function SeriesPage() {
  usePageMeta({
    title: 'Web Series — Leep',
    description: 'Discover trending and top-rated web series across Hindi, Korean, Hollywood, Japanese, and world cinema.',
    canonicalPath: '/series',
  })

  const { request, industry, openMovie } = useAppData()
  const [genre, setGenre] = useState('All')
  const [sort, setSort] = useState<'popularity' | 'newest'>('popularity')
  const [year, setYear] = useState('')
  const [language, setLanguage] = useState('')
  const [minRating, setMinRating] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [items, setItems] = useState<MovieItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false)
  const [sortSheetOpen, setSortSheetOpen] = useState(false)
  const sheetTouchStartY = useRef<number | null>(null)

  const hasFilters = Boolean(year || language || minRating)
  const filterCount = [year, language, minRating].filter(Boolean).length
  const usingDiscover = sort !== 'popularity' || hasFilters

  const resetPagination = () => {
    setPage(1)
    setItems([])
  }

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setLoading(true)
    setError('')

    const params = new URLSearchParams({
      industry,
      page: String(page),
    })
    if (genre !== 'All') params.set('genre', genre)

    let endpoint = `/api/series/trending?${params}`
    if (usingDiscover) {
      params.set('sort', sort)
      if (year) params.set('year', year)
      if (language) params.set('language', language)
      if (minRating && Number.isFinite(Number(minRating))) params.set('min_imdb', minRating)
      endpoint = `/api/series/discover?${params}`
    }

    request<{ items: Movie[]; total_pages?: number }>(endpoint, { signal: controller.signal })
      .then((res) => {
        if (!active || controller.signal.aborted) return
        const mapped: MovieItem[] = (res.items || []).map((s) => ({
          movie: { ...s, media_type: 'tv' },
          rating: s.rating != null ? { rating: s.rating, votes: s.votes ?? undefined } : null,
        }))
        setItems((prev) => {
          if (page === 1) return mapped
          const seen = new Map(prev.map((row) => [row.movie.id, row]))
          for (const row of mapped) seen.set(row.movie.id, row)
          return [...seen.values()]
        })
        setTotalPages(Math.max(1, res.total_pages || 1))
        setError('')
      })
      .catch((reason: unknown) => {
        if (!active || controller.signal.aborted) return
        setError(reason instanceof Error ? reason.message : "We couldn't load this right now.")
      })
      .finally(() => {
        if (active && !controller.signal.aborted) setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [genre, industry, language, minRating, page, request, retryKey, sort, usingDiscover, year])

  const clearFilters = () => {
    setYear('')
    setLanguage('')
    setMinRating('')
    resetPagination()
  }

  const removableTags = useMemo(() => {
    const tags: { key: string; label: string; onRemove: () => void }[] = []
    if (year) tags.push({ key: 'year', label: `Year: ${year}`, onRemove: () => { setYear(''); resetPagination() } })
    if (language) {
      const langLabel = LANGUAGES.find((l) => l.value === language)?.label || language.toUpperCase()
      tags.push({ key: 'lang', label: langLabel, onRemove: () => { setLanguage(''); resetPagination() } })
    }
    if (minRating) tags.push({ key: 'rating', label: `Rating ${minRating}+`, onRemove: () => { setMinRating(''); resetPagination() } })
    return tags
  }, [language, minRating, year])

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">DISCOVER</p>
        <h1>Web Series</h1>
        <p>Trending and top-rated shows across every cinema industry.</p>
      </header>

      {/* Phone-only compact filter bar (<= 768px) */}
      <section className="mobile-filter-bar" aria-label="Compact series filters">
        <div className="mobile-genre-scroll" role="group" aria-label="Filter series by genre">
          {SERIES_GENRES.map((value) => {
            const selected = genre === value
            return (
              <button
                key={value}
                type="button"
                className={`filter-chip${selected ? ' selected' : ''}`}
                aria-pressed={selected}
                onClick={() => {
                  resetPagination()
                  setGenre(value)
                }}
              >
                {value}
              </button>
            )
          })}
        </div>

        <div className="mobile-filter-actions-row">
          <button
            type="button"
            className="mobile-filter-pill"
            onClick={() => setSortSheetOpen(true)}
            aria-haspopup="dialog"
          >
            Sort: {sort === 'newest' ? 'Newest' : 'Popularity'}
          </button>
          <button
            type="button"
            className="mobile-filter-pill"
            onClick={() => setFiltersSheetOpen(true)}
            aria-haspopup="dialog"
          >
            Filters{filterCount > 0 ? ` (${filterCount})` : ''}
          </button>
        </div>

        {removableTags.length > 0 && (
          <div className="mobile-active-tags" aria-live="polite">
            {removableTags.map((tag) => (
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

      {/* Phone Sort bottom sheet */}
      {sortSheetOpen && typeof document !== 'undefined' && createPortal(
        <div className="bottom-sheet-backdrop" role="presentation" onClick={() => setSortSheetOpen(false)}>
          <div
            className="bottom-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Sort series"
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
              <button type="button" className="bottom-sheet-close" aria-label="Close sort" onClick={() => setSortSheetOpen(false)}>×</button>
            </div>
            <div className="bottom-sheet-options">
              {(['popularity', 'newest'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`bottom-sheet-option${sort === option ? ' selected' : ''}`}
                  onClick={() => {
                    setSort(option)
                    resetPagination()
                    setSortSheetOpen(false)
                  }}
                >
                  <span>{option === 'newest' ? 'Newest' : 'Popularity'}</span>
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Phone Filters bottom sheet */}
      {filtersSheetOpen && typeof document !== 'undefined' && createPortal(
        <div className="bottom-sheet-backdrop" role="presentation" onClick={() => setFiltersSheetOpen(false)}>
          <div
            className="bottom-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Filter series"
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
              <button type="button" className="bottom-sheet-close" aria-label="Close filters" onClick={() => setFiltersSheetOpen(false)}>×</button>
            </div>
            <div className="mobile-filters-sheet-fields">
              <label>
                Release year
                <input
                  type="number"
                  min="1950"
                  max="2030"
                  placeholder="e.g. 2024"
                  value={year}
                  onChange={(event) => { setYear(event.target.value); resetPagination() }}
                />
              </label>
              <label>
                Language
                <select value={language} onChange={(event) => { setLanguage(event.target.value); resetPagination() }}>
                  {LANGUAGES.map((lang) => (
                    <option key={lang.value} value={lang.value}>{lang.label}</option>
                  ))}
                </select>
              </label>
              <label>
                Minimum rating
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.5"
                  placeholder="e.g. 7.5"
                  value={minRating}
                  onChange={(event) => { setMinRating(event.target.value); resetPagination() }}
                />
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
      <section className="discovery-filters desktop-filters-panel" aria-label="Series filters">
        <div className="genre-filter">
          <h2>Genres</h2>
          <div className="genre-chips" role="group" aria-label="Filter series by genre">
            {SERIES_GENRES.map((value) => {
              const selected = genre === value
              return (
                <button
                  key={value}
                  type="button"
                  className={`filter-chip${selected ? ' selected' : ''}`}
                  aria-pressed={selected}
                  onClick={() => {
                    resetPagination()
                    setGenre(value)
                  }}
                >
                  {value}
                </button>
              )
            })}
          </div>
        </div>

        <div className="advanced-filters">
          <label>
            Sort by
            <select value={sort} onChange={(event) => { setSort(event.target.value as 'popularity' | 'newest'); resetPagination() }}>
              <option value="popularity">Popularity</option>
              <option value="newest">Newest</option>
            </select>
          </label>
          <label>
            Release year
            <input
              type="number"
              min="1950"
              max="2030"
              placeholder="e.g. 2024"
              value={year}
              onChange={(event) => { setYear(event.target.value); resetPagination() }}
            />
          </label>
          <label>
            Language
            <select value={language} onChange={(event) => { setLanguage(event.target.value); resetPagination() }}>
              {LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>{lang.label}</option>
              ))}
            </select>
          </label>
          <label>
            Min rating
            <input
              type="number"
              min="0"
              max="10"
              step="0.5"
              placeholder="e.g. 7.5"
              value={minRating}
              onChange={(event) => { setMinRating(event.target.value); resetPagination() }}
            />
          </label>
        </div>

        {removableTags.length > 0 && (
          <div className="selected-filters" aria-live="polite">
            {removableTags.map((tag) => (
              <span className="selected-filter-tag" key={tag.key}>{tag.label}</span>
            ))}
            <button type="button" className="clear-filters-button" onClick={clearFilters}>Clear all filters</button>
          </div>
        )}
      </section>

      {error && (
        <div className="error-message" role="alert">
          <span>{error}</span>{' '}
          <button type="button" className="secondary-button" onClick={() => { setError(''); setRetryKey((k) => k + 1) }}>
            Try again
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <PageSkeleton />
      ) : (
        <>
          <MovieGrid
            items={items}
            onOpen={openMovie}
            emptyMessage="No web series match these filters."
          />
          {page < totalPages && items.length > 0 && (
            <button
              type="button"
              className="show-more-button"
              disabled={loading}
              onClick={() => setPage((p) => p + 1)}
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </section>
  )
}
