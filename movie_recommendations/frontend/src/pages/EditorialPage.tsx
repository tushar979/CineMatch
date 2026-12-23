import { useEffect, useMemo, useState } from 'react'
import { useAppData } from '../api-context'
import MovieGrid from '../components/MovieGrid'
import { PageSkeleton } from '../components/Skeletons'
import { usePageMeta } from '../hooks/usePageMeta'
import type { MovieItem } from '../types'

const content = {
  'editors-choice': {
    title: "Editor's Choice",
    subtitle: 'Hand-picked Bollywood and world cinema recommendations chosen by the Leep editor.',
    metaTitle: "Editor's Choice Movies — Leep",
  },
  'hidden-gems': {
    title: 'Hidden Gems',
    subtitle: 'Well-loved films that fewer people have found, using verified TMDB and IMDb figures.',
    metaTitle: 'Hidden Gem Movies — Leep',
  },
  collection: {
    title: 'The Cinematic Vault Collections',
    subtitle: 'Explore hand-curated film collections from Bollywood and around the world.',
    metaTitle: 'The Cinematic Vault Collections — Leep',
  },
} as const

type EditorialSection = keyof typeof content

export default function EditorialPage({ section }: { section: EditorialSection }) {
  usePageMeta({
    title: content[section].metaTitle,
    description: content[section].subtitle,
    canonicalPath: `/${section}`,
  })
  const { request, industry, openMovie } = useAppData()
  const [collection, setCollection] = useState('World Cinema')
  const [items, setItems] = useState<MovieItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All')
  const [language, setLanguage] = useState('All')
  const [genre, setGenre] = useState('All')
  const [order, setOrder] = useState('Best match')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ industry, limit: '100', collection })
    request<{ items: MovieItem[] }>(`/api/home/${section}?${params}`, { signal: controller.signal })
      .then((response) => setItems(response.items || []))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Collection data could not be loaded.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [collection, industry, request, section])

  const categories = useMemo(() => [...new Set(items.flatMap((item) => item.categories || (item.category ? [item.category] : [])))].sort(), [items])
  const languages = useMemo(() => [...new Set(items.map(({ movie }) => movie.lang).filter((value): value is string => Boolean(value)))].sort(), [items])
  const genres = useMemo(() => [...new Set(items.flatMap(({ movie }) => movie.genres || []))].sort(), [items])
  const shown = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase()
    return items.filter(({ movie, categories: gemCategories = [], category: pickCategory }) => {
      const text = `${movie.title} ${movie.director || ''} ${movie.country || ''}`.toLocaleLowerCase()
      return (!normalized || text.includes(normalized))
        && (category === 'All' || gemCategories.includes(category) || pickCategory === category)
        && (language === 'All' || movie.lang === language)
        && (genre === 'All' || movie.genres?.includes(genre))
    }).sort((a, b) => {
      if (section !== 'hidden-gems') return 0
      if (order === 'IMDb rating') return (b.movie.gem?.imdb_rating || 0) - (a.movie.gem?.imdb_rating || 0)
      if (order === 'Newest') return (b.movie.year || 0) - (a.movie.year || 0)
      if (order === 'Oldest') return (a.movie.year || 0) - (b.movie.year || 0)
      return 0
    })
  }, [category, genre, items, language, order, search, section])

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">LEEP COLLECTIONS</p>
        <h1>{content[section].title}</h1>
        <p>{content[section].subtitle}</p>
      </header>
      {section === 'collection' && (
        <div className="page-controls">
          <label>Collection
            <select value={collection} onChange={(event) => setCollection(event.target.value)}>
              <option>World Cinema</option>
              <option>Indian Cinema</option>
            </select>
          </label>
        </div>
      )}
      {section === 'hidden-gems' && (
        <div className="editorial-filters">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, director or country" aria-label="Search Hidden Gems" />
          <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Filter by category">
            <option>All</option>{categories.map((value) => <option key={value}>{value}</option>)}
          </select>
          <select value={language} onChange={(event) => setLanguage(event.target.value)} aria-label="Filter by language">
            <option>All</option>{languages.map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
          </select>
          <select value={genre} onChange={(event) => setGenre(event.target.value)} aria-label="Filter by genre">
            <option>All</option>{genres.map((value) => <option key={value}>{value}</option>)}
          </select>
          <select value={order} onChange={(event) => setOrder(event.target.value)} aria-label="Sort Hidden Gems">
            {['Best match', 'IMDb rating', 'Newest', 'Oldest'].map((value) => <option key={value}>{value}</option>)}
          </select>
        </div>
      )}
      {error && <p className="error-message" role="alert">{error}</p>}
      {loading ? <PageSkeleton /> : (
        <>
          <p className="muted-copy">{shown.length} film{shown.length === 1 ? '' : 's'}</p>
          <MovieGrid items={shown} onOpen={openMovie} />
        </>
      )}
    </section>
  )
}
