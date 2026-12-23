import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useAppData } from '../api-context'
import MovieGrid from '../components/MovieGrid'
import { PageSkeleton } from '../components/Skeletons'
import { usePageMeta } from '../hooks/usePageMeta'
import type { MovieItem } from '../types'

const GENRE_TITLES: Record<string, string> = {
  action: 'Action Movies',
  comedy: 'Comedy Movies',
  suspense: 'Suspense Movies',
  thriller: 'Thriller Movies',
  drama: 'Drama Movies',
  'sci-fi': 'Sci-Fi Movies',
}

export default function GenrePage() {
  const { slug = 'action' } = useParams<{ slug: string }>()
  const { request, industry, openMovie } = useAppData()
  const [items, setItems] = useState<MovieItem[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [sortBy, setSortBy] = useState<'default' | 'newest' | 'oldest' | 'imdb-high'>('default')
  const [releaseEra, setReleaseEra] = useState<'all' | 'recent' | 'classic'>('all')
  const [minImdb, setMinImdb] = useState('')

  const title = GENRE_TITLES[slug] || `${slug.charAt(0).toUpperCase()}${slug.slice(1)} Movies`

  usePageMeta({
    title: `${title} — Leep`,
    description: `Browse top ${title.toLowerCase()} across Bollywood, Hollywood, and world cinema on Leep.`,
    canonicalPath: `/genre/${slug}`,
  })

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setPage(1)
    const params = new URLSearchParams({ genre: slug, industry, page: '1', limit: '30' })
    request<{ items: MovieItem[]; has_more?: boolean }>(`/api/home/genre?${params}`)
      .then((res) => {
        if (!active) return
        setItems(res.items || [])
        setHasMore(Boolean(res.has_more))
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Unable to load genre movies.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [industry, request, slug])

  async function loadMore() {
    const nextPage = page + 1
    setLoadingMore(true)
    try {
      const params = new URLSearchParams({ genre: slug, industry, page: String(nextPage), limit: '30' })
      const res = await request<{ items: MovieItem[]; has_more?: boolean }>(`/api/home/genre?${params}`)
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.movie.id))
        const added = (res.items || []).filter((i) => !seen.has(i.movie.id))
        return [...prev, ...added]
      })
      setPage(nextPage)
      setHasMore(Boolean(res.has_more))
    } catch {
      // Keep existing items if Load more fails temporarily.
    } finally {
      setLoadingMore(false)
    }
  }

  const filteredAndSorted = useMemo(() => {
    const currentYear = new Date().getFullYear()
    const minRatingNum = minImdb ? Number(minImdb) : null
    const list = items.filter((item) => {
      const y = item.movie.year || 0
      if (releaseEra === 'recent' && y && y < currentYear - 5) return false
      if (releaseEra === 'classic' && y && y > currentYear - 25) return false
      if (minRatingNum !== null && Number.isFinite(minRatingNum)) {
        const r = item.rating?.rating ?? item.movie.rating ?? 0
        if (r < minRatingNum) return false
      }
      return true
    })
    if (sortBy === 'newest') {
      list.sort((a, b) => (b.movie.year || 0) - (a.movie.year || 0))
    } else if (sortBy === 'oldest') {
      list.sort((a, b) => (a.movie.year || 9999) - (b.movie.year || 9999))
    } else if (sortBy === 'imdb-high') {
      list.sort((a, b) => (b.rating?.rating ?? b.movie.rating ?? 0) - (a.rating?.rating ?? a.movie.rating ?? 0))
    }
    return list
  }, [items, minImdb, releaseEra, sortBy])

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">GENRE COLLECTION</p>
        <h1>{title}</h1>
        <p>Curated for your selected industry.</p>
      </header>

      <div className="page-controls" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <label>
          Sort by{' '}
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
            <option value="default">Recommended</option>
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="imdb-high">IMDb high-low</option>
          </select>
        </label>
        <label>
          Release era{' '}
          <select value={releaseEra} onChange={(e) => setReleaseEra(e.target.value as typeof releaseEra)}>
            <option value="all">Any release date</option>
            <option value="recent">Recent (last 5 years)</option>
            <option value="classic">Classic (25+ years)</option>
          </select>
        </label>
        <label>
          Min IMDb{' '}
          <input
            type="number"
            min="0"
            max="10"
            step="0.1"
            value={minImdb}
            onChange={(e) => setMinImdb(e.target.value)}
            placeholder="Any"
            style={{ width: 84 }}
          />
        </label>
      </div>

      {error && <p className="error-message" role="alert">{error}</p>}
      {loading && !items.length ? <PageSkeleton /> : (
        <>
          <MovieGrid items={filteredAndSorted} onOpen={openMovie} emptyMessage="No movies match these filters." />
          {hasMore && (
            <div className="show-more-wrap">
              <button type="button" className="show-more-button" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
