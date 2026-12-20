import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAppData } from '../api-context'
import MovieGrid from '../components/MovieGrid'
import type { Movie } from '../types'

type AdminTab = 'scores' | 'editors-choice' | 'hidden-gems' | 'collections' | 'movies' | 'bug-reports' | 'statistics'
type ScoreParameter = {
  name: string
  label: string
  weight: number
}
type ScoreBand = {
  min: number
  label: string
}
type Row = {
  id?: number
  movie_id?: number
  action?: string
  position?: number
  category?: string
  status?: string
  is_published?: boolean
  is_featured?: boolean
  audience_provisional?: boolean
  final_score?: number | null
  explanation?: string | null
  eligibility?: number | null
  categories?: string[]
  release_year?: number | null
  title?: string
  movies?: { title?: string; app_id?: string; details?: Movie } | null
  [key: string]: unknown
}
const tabs: { id: AdminTab; label: string }[] = [
  { id: 'scores', label: 'LEEP Scores' },
  { id: 'editors-choice', label: "Editor's Choice" },
  { id: 'hidden-gems', label: 'Hidden Gems' },
  { id: 'collections', label: 'Collections' },
  { id: 'movies', label: 'Movies' },
  { id: 'bug-reports', label: 'Bug reports' },
  { id: 'statistics', label: 'Statistics' },
]

export default function AdminPage() {
  const { request } = useAppData()
  const [tab, setTab] = useState<AdminTab>('editors-choice')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    let active = true
    request('/api/admin-access')
      .then(() => { if (active) setChecking(false) })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : 'Administrator access is unavailable.')
          setChecking(false)
        }
      })
    return () => { active = false }
  }, [request])

  const action = useCallback(async (name: string, payload: Row = {}) => {
    setError('')
    setMessage('')
    try {
      const result = await request<{ message?: string }>('/api/admin/actions', {
        method: 'POST',
        body: JSON.stringify({ action: name, payload }),
      })
      setMessage(result.message || 'Saved.')
      setRefreshKey((key) => key + 1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The administrator action failed.')
    }
  }, [request])

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">LEEP</p>
        <h1>Administration</h1>
        <p>Manage editorial content, collections, movie visibility and site statistics.</p>
      </header>
      {checking && <p className="muted-copy">Verifying administrator access…</p>}
      {!checking && error && <p className="error-message" role="alert">{error}</p>}
      {!checking && !error && (
        <>
          <nav className="admin-tabs" aria-label="Admin sections">
            {tabs.map((item) => (
              <button className={`admin-tab${tab === item.id ? ' selected' : ''}`} key={item.id} type="button" onClick={() => { setTab(item.id); setError(''); setMessage('') }}>
                {item.label}
              </button>
            ))}
          </nav>
          {message && <p className="success-message" role="status">{message}</p>}
          {tab === 'scores' && <ScoresTab key={refreshKey} request={request} action={action} onError={setError} />}
          {tab === 'editors-choice' && <EditorsTab key={refreshKey} request={request} action={action} onError={setError} />}
          {tab === 'hidden-gems' && <GemsTab key={refreshKey} request={request} action={action} onError={setError} />}
          {tab === 'collections' && <CollectionsTab key={refreshKey} request={request} action={action} onError={setError} />}
          {tab === 'movies' && <MoviesTab key={refreshKey} request={request} action={action} onError={setError} />}
          {tab === 'bug-reports' && <BugReportsTab key={refreshKey} request={request} action={action} onError={setError} />}
          {tab === 'statistics' && <StatisticsTab key={refreshKey} request={request} onError={setError} />}
        </>
      )}
    </section>
  )
}

type TabProps = {
  request: <T>(path: string, init?: RequestInit) => Promise<T>
  action: (name: string, payload?: Row) => Promise<void>
  onError: (message: string) => void
}

function useAdminData<T>(path: string, request: TabProps['request'], onError: TabProps['onError']) {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    request<T>(path, { signal: controller.signal })
      .then((result) => { if (active) setData(result) })
      .catch((reason: unknown) => {
        if (active && !controller.signal.aborted) onError(reason instanceof Error ? reason.message : 'Admin data could not be loaded.')
      })
    return () => { active = false; controller.abort() }
  }, [onError, path, request])
  return data
}

function BugReportsTab({ request, action, onError }: TabProps) {
  const data = useAdminData<{ items: Row[] }>('/api/admin/bug-reports', request, onError)
  if (!data) return <p className="muted-copy">Loading bug reports…</p>
  return (
    <div className="admin-panel">
      <h2>Bug reports ({data.items.length})</h2>
      {data.items.length === 0 ? (
        <p className="muted-copy">No bug reports submitted yet.</p>
      ) : (
        <div className="admin-list">
          {data.items.map((item) => (
            <div className="admin-row" key={String(item.id)}>
              <div>
                <strong>[{String(item.category || 'Other')}] {String(item.title || '')}</strong>
                <p className="muted-copy" style={{ margin: '4px 0' }}>{String(item.description || '')}</p>
                <p className="muted-copy" style={{ margin: 0, fontSize: 11 }}>
                  Page: {String(item.page_url || '/')} · Screen: {String(item.screen_size || 'unknown')} · {String(item.created_at || '').slice(0, 16)}
                </p>
              </div>
              <select
                aria-label={`Status for bug report ${String(item.id)}`}
                value={String(item.status || 'new')}
                onChange={(event) => void action('bug_report_status', { id: Number(item.id), status: event.target.value })}
              >
                <option value="new">new</option>
                <option value="seen">seen</option>
                <option value="fixed">fixed</option>
              </select>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ScoresTab({ request, action, onError }: TabProps) {
  const data = useAdminData<{ items: Row[]; parameters: ScoreParameter[]; bands: ScoreBand[] }>('/api/admin/scores', request, onError)
  const { openMovie } = useAppData()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Movie[]>([])
  const [selected, setSelected] = useState<Movie | null>(null)
  const [values, setValues] = useState<Record<string, number>>({
    story: 0,
    direction: 0,
    cinematography: 0,
    acting: 0,
    originality: 0,
    audience: 0,
    impact: 0,
  })
  const [explanation, setExplanation] = useState('')
  const [provisional, setProvisional] = useState(true)
  const [published, setPublished] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      if (!query.trim()) { setFound([]); return }
      request<{ items: Movie[] }>(`/api/search/title?q=${encodeURIComponent(query)}&industry=All`, { signal: controller.signal })
        .then((result) => setFound(result.items || []))
        .catch((error: unknown) => { if (!controller.signal.aborted) onError(error instanceof Error ? error.message : 'Movie search failed.') })
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [onError, query, request])

  const parameters = data?.parameters || [
    { name: 'story', label: 'Story & Screenplay', weight: 2 },
    { name: 'direction', label: 'Direction', weight: 2 },
    { name: 'cinematography', label: 'Cinematography', weight: 1.5 },
    { name: 'acting', label: 'Acting & Performances', weight: 1.5 },
    { name: 'originality', label: 'Originality & Creativity', weight: 1 },
    { name: 'audience', label: 'Audience Appreciation', weight: 1 },
    { name: 'impact', label: 'Emotional & Intellectual Impact', weight: 1 },
  ]
  const bands = data?.bands || [
    { min: 95, label: 'All-Time Masterpiece' },
    { min: 90, label: 'Exceptional Cinema' },
    { min: 85, label: 'Outstanding Film' },
    { min: 80, label: 'Highly Recommended' },
    { min: 70, label: 'Good Cinema' },
    { min: 60, label: 'Average Cinema' },
    { min: 50, label: 'Below Average' },
    { min: 0, label: 'Poor Cinema' },
  ]

  function loadScoreForMovie(movie: Movie) {
    const existing = (data?.items || []).find((row) => row.movies?.app_id === movie.id)
    setSelected(movie)
    if (existing) {
      setValues({
        story: Number(existing.story ?? 0),
        direction: Number(existing.direction ?? 0),
        cinematography: Number(existing.cinematography ?? 0),
        acting: Number(existing.acting ?? 0),
        originality: Number(existing.originality ?? 0),
        audience: Number(existing.audience ?? 0),
        impact: Number(existing.impact ?? 0),
      })
      setExplanation(String(existing.explanation || ''))
      setProvisional(Boolean(existing.audience_provisional))
      setPublished(Boolean(existing.is_published))
    } else {
      setValues({ story: 0, direction: 0, cinematography: 0, acting: 0, originality: 0, audience: 0, impact: 0 })
      setExplanation('')
      setProvisional(true)
      setPublished(false)
    }
  }

  const finalScore = Math.round(
    parameters.reduce((sum, param) => sum + (Number(values[param.name]) || 0) * param.weight, 0) * 100,
  ) / 100
  const classification = bands.find((band) => finalScore >= band.min)?.label || 'Poor Cinema'
  const existingRow = selected ? (data?.items || []).find((row) => row.movies?.app_id === selected.id) : undefined

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!selected) return
    await action('save-score', {
      movie: selected,
      values,
      explanation: explanation.trim(),
      audience_provisional: provisional,
      is_published: published,
    })
    setSelected(null)
    setQuery('')
  }

  return (
    <div className="admin-panel">
      <h2>LEEP Cinematic Excellence Scores</h2>
      <form className="admin-form" onSubmit={save}>
        <label>Search for a movie<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a title" /></label>
        {found.length > 0 && (
          <div className="admin-search-results">
            {found.slice(0, 8).map((movie) => (
              <button type="button" key={movie.id} onClick={() => loadScoreForMovie(movie)}>
                {movie.title} ({movie.year || 'year unknown'})
              </button>
            ))}
          </div>
        )}
        {selected && (
          <>
            <p>Selected: <button type="button" className="text-button" onClick={() => openMovie(selected)}>{selected.title}</button></p>
            <div className="threshold-grid">
              {parameters.map((param) => (
                <label key={param.name}>{param.label} (×{param.weight})
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={values[param.name] ?? 0}
                    onChange={(event) => setValues((current) => ({ ...current, [param.name]: Number(event.target.value) }))}
                  />
                </label>
              ))}
            </div>
            <p className="detail-badge">Final score: {finalScore}/100 · {classification}</p>
            <label>Editorial explanation<textarea value={explanation} onChange={(event) => setExplanation(event.target.value)} maxLength={2000} /></label>
            <div className="admin-inline-fields">
              <label><input type="checkbox" checked={provisional} onChange={(event) => setProvisional(event.target.checked)} /> Audience Appreciation is provisional</label>
              <label><input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} /> Publish this score</label>
            </div>
            <div className="admin-row-actions">
              <button className="primary-link" type="submit">Save score</button>
              {existingRow?.movie_id != null && (
                <button type="button" onClick={() => { void action('delete-score', { movie_id: existingRow.movie_id }); setSelected(null) }}>
                  Delete score
                </button>
              )}
            </div>
          </>
        )}
      </form>
      <h3>Scored movies</h3>
      <div className="admin-list">
        {(data?.items || []).map((row) => {
          const score = row.final_score != null ? Number(row.final_score) : null
          const band = score != null ? (bands.find((item) => score >= item.min)?.label || 'Poor Cinema') : 'Pending'
          const movieDetails = row.movies?.details
          return (
            <article className="admin-row" key={row.movie_id}>
              <div>
                <strong>{row.movies?.title || 'Unknown movie'}</strong>
                <p>
                  {score != null ? `${score}/100 · ${band}` : 'No final score'} · {row.is_published ? 'Published' : 'Draft'}
                  {row.audience_provisional ? ' · Provisional audience' : ''}
                </p>
              </div>
              <div className="admin-row-actions">
                {movieDetails && (
                  <button type="button" onClick={() => loadScoreForMovie(movieDetails)}>Edit</button>
                )}
                <button type="button" onClick={() => void action('delete-score', { movie_id: row.movie_id })}>Delete</button>
              </div>
            </article>
          )
        })}
        {!data?.items?.length && <p className="muted-copy">No scores yet. Search for a movie above to add the first.</p>}
      </div>
    </div>
  )
}

function EditorsTab({ request, action, onError }: TabProps) {
  const data = useAdminData<{ items: Row[]; categories: string[] }>('/api/admin/editors-choice', request, onError)
  const { openMovie } = useAppData()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Movie[]>([])
  const [selected, setSelected] = useState<Movie | null>(null)
  const [category, setCategory] = useState("Editor's Pick")
  const [intro, setIntro] = useState('')
  const [reason, setReason] = useState('')
  const [featured, setFeatured] = useState(false)
  const [published, setPublished] = useState(true)
  const [position, setPosition] = useState(1)
  const [dated, setDated] = useState(false)
  const [publishDate, setPublishDate] = useState(() => new Date().toISOString().slice(0, 10))

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      if (!query.trim()) { setFound([]); return }
      request<{ items: Movie[] }>(`/api/search/title?q=${encodeURIComponent(query)}&industry=All`, { signal: controller.signal })
        .then((result) => setFound(result.items || []))
        .catch((error: unknown) => { if (!controller.signal.aborted) onError(error instanceof Error ? error.message : 'Movie search failed.') })
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [onError, query, request])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!selected) return
    await action('save-editor-choice', {
      movie: selected,
      fields: {
        category, introduction: intro.trim() || null, reason: reason.trim() || null,
        publish_date: dated ? publishDate : null, is_featured: featured, is_published: published, position,
      },
    })
    setSelected(null)
    setQuery('')
    setIntro('')
    setReason('')
  }

  return (
    <div className="admin-panel">
      <h2>Editor's Choice selections</h2>
      <form className="admin-form" onSubmit={save}>
        <label>Search for a movie<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a title" /></label>
        {found.length > 0 && (
          <div className="admin-search-results">
            {found.slice(0, 8).map((movie) => <button type="button" key={movie.id} onClick={() => setSelected(movie)}>{movie.title} ({movie.year || 'year unknown'})</button>)}
          </div>
        )}
        {selected && <p>Selected: <button type="button" className="text-button" onClick={() => openMovie(selected)}>{selected.title}</button></p>}
        <label>Category<select value={category} onChange={(event) => setCategory(event.target.value)}>{(data?.categories || []).map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Short introduction<textarea value={intro} onChange={(event) => setIntro(event.target.value)} maxLength={600} /></label>
        <label>Why selected<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} /></label>
        <div className="admin-inline-fields">
          <label><input type="checkbox" checked={featured} onChange={(event) => setFeatured(event.target.checked)} /> Feature on homepage</label>
          <label><input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} /> Publish</label>
          <label>Display order<input type="number" min={1} max={999} value={position} onChange={(event) => setPosition(Number(event.target.value))} /></label>
          <label><input type="checkbox" checked={dated} onChange={(event) => setDated(event.target.checked)} /> Set publication date</label>
          <label>Publication date<input type="date" disabled={!dated} value={publishDate} onChange={(event) => setPublishDate(event.target.value)} /></label>
        </div>
        <button className="primary-link" type="submit" disabled={!selected}>Save selection</button>
      </form>
      <h3>Current selections</h3>
      <div className="admin-list">
        {(data?.items || []).map((row) => (
          <article className="admin-row" key={row.id}>
            <div><strong>{row.movies?.title || 'Unknown movie'}</strong><p>{row.category} · {row.is_published ? 'Published' : 'Not published'} · order {row.position}</p></div>
            <div className="admin-row-actions">
              <button type="button" onClick={() => void action('update-editor-choice', { id: row.id, fields: { position: Math.max(1, (row.position || 1) - 1) } })}>↑</button>
              <button type="button" onClick={() => void action('update-editor-choice', { id: row.id, fields: { position: (row.position || 1) + 1 } })}>↓</button>
              <button type="button" onClick={() => void action('update-editor-choice', { id: row.id, fields: { is_published: !row.is_published } })}>{row.is_published ? 'Unpublish' : 'Publish'}</button>
              <button type="button" onClick={() => void action('delete-editor-choice', { id: row.id })}>Remove</button>
            </div>
          </article>
        ))}
        {!data?.items?.length && <p className="muted-copy">No selections yet.</p>}
      </div>
    </div>
  )
}

function GemsTab({ request, action, onError }: TabProps) {
  const data = useAdminData<{
    items: Row[]
    thresholds: Record<string, number>
    refresh: { at?: string; checked?: number; added?: number }
  }>(
    '/api/admin/hidden-gems', request, onError,
  )
  const [thresholds, setThresholds] = useState<Record<string, number>>({})
  useEffect(() => { if (data?.thresholds) setThresholds(data.thresholds) }, [data?.thresholds])
  return (
    <div className="admin-panel">
      <h2>Hidden Gems discovery</h2>
      {data?.refresh?.at && <p className="muted-copy">Last refreshed {String(data.refresh.at).slice(0, 16).replace('T', ' ')} UTC · checked {data.refresh.checked ?? 0}, added {data.refresh.added ?? 0}</p>}
      <div className="admin-form">
        <h3>Eligibility thresholds</h3>
        <div className="threshold-grid">
          {Object.entries(thresholds).map(([key, value]) => (
            <label key={key}>{key.replaceAll('_', ' ')}
              <input type="number" min={0} step={key.includes('rating') ? 0.1 : 1} value={value}
                onChange={(event) => setThresholds((current) => ({ ...current, [key]: Number(event.target.value) }))} />
            </label>
          ))}
        </div>
        <div className="admin-row-actions">
          <button type="button" onClick={() => void action('save-gem-thresholds', { thresholds })}>Save thresholds</button>
          <button className="primary-link" type="button" onClick={() => void action('refresh-gems')}>Refresh now</button>
        </div>
      </div>
      <h3>Hidden Gems</h3>
      <div className="admin-list">
        {(data?.items || []).map((row) => (
          <article className="admin-row" key={row.movie_id}>
            <div><strong>{row.movies?.title || 'Unknown movie'}</strong><p>{(row.categories || []).join(', ')} · rank {row.eligibility ?? '—'}</p></div>
            <div className="admin-row-actions">
              <select value={row.status} aria-label={`Set status for ${row.movies?.title}`} onChange={(event) => void action('update-gem', { movie_id: row.movie_id, fields: { status: event.target.value } })}>
                {['auto', 'featured', 'excluded'].map((value) => <option key={value}>{value}</option>)}
              </select>
              <button type="button" onClick={() => void action('update-gem', { movie_id: row.movie_id, fields: { is_published: !row.is_published } })}>{row.is_published ? 'Hide' : 'Publish'}</button>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}

function CollectionsTab({ request, action, onError }: TabProps) {
  const { openMovie } = useAppData()
  const [collection, setCollection] = useState('World Cinema')
  const data = useAdminData<{ items: Row[]; automatic: Movie[] }>(
    `/api/admin/collections?collection=${encodeURIComponent(collection)}`, request, onError,
  )
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Movie[]>([])
  const [position, setPosition] = useState(1)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      if (!query.trim()) { setFound([]); return }
      request<{ items: Movie[] }>(`/api/search/title?q=${encodeURIComponent(query)}&industry=All`, { signal: controller.signal })
        .then((result) => setFound(result.items || []))
        .catch((error: unknown) => { if (!controller.signal.aborted) onError(error instanceof Error ? error.message : 'Movie search failed.') })
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [onError, query, request])
  const added = data?.items?.filter((row) => row.action === 'add') || []
  const hidden = data?.items?.filter((row) => row.action === 'hide') || []
  return (
    <div className="admin-panel">
      <label>Collection<select value={collection} onChange={(event) => setCollection(event.target.value)}><option>World Cinema</option><option>Indian Cinema</option></select></label>
      <p className="muted-copy">Collections fill automatically with top-rated TMDB movies. Add films or hide entries from the automatic list.</p>
      <form className="admin-form" onSubmit={(event) => event.preventDefault()}>
        <label>Search a film to add or hide<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a title" /></label>
        {found.slice(0, 8).map((movie) => (
          <div className="admin-row" key={movie.id}>
            <span>{movie.title}</span>
            <div className="admin-row-actions">
              <button type="button" onClick={() => void action('set-collection', { collection, movie, action: 'add', position })}>Add at order {position}</button>
              <button type="button" onClick={() => void action('set-collection', { collection, movie, action: 'hide' })}>Hide</button>
            </div>
          </div>
        ))}
        <label>Display order<input type="number" min={1} value={position} onChange={(event) => setPosition(Number(event.target.value))} /></label>
      </form>
      <h3>Added by you</h3>
      <div className="admin-list">
        {added.map((row, index) => (
          <article className="admin-row" key={row.id}>
            <span>{row.movies?.title} · order {row.position}</span>
            <div className="admin-row-actions">
              <button type="button" disabled={index === 0} onClick={() => void action('move-collection-item', { id: row.id, position: Math.max(1, (row.position || 1) - 1) })}>↑</button>
              <button type="button" disabled={index === added.length - 1} onClick={() => void action('move-collection-item', { id: row.id, position: (row.position || 1) + 1 })}>↓</button>
              <button type="button" onClick={() => void action('remove-collection-item', { id: row.id })}>Remove</button>
            </div>
          </article>
        ))}
        {!added.length && <p className="muted-copy">Nothing added yet.</p>}
      </div>
      <h3>Hidden automatic films</h3>
      <div className="admin-list">
        {hidden.map((row) => <article className="admin-row" key={row.id}>
          <span>{row.movies?.title}</span>
          <button type="button" onClick={() => void action('remove-collection-item', { id: row.id })}>Show again</button>
        </article>)}
        {!hidden.length && <p className="muted-copy">Nothing hidden.</p>}
      </div>
      <h3>Automatic collection sample</h3>
      <MovieGrid items={(data?.automatic || []).slice(0, 12).map((movie) => ({ movie }))} onOpen={openMovie} />
    </div>
  )
}

function MoviesTab({ request, action, onError }: TabProps) {
  const [query, setQuery] = useState('')
  const data = useAdminData<{ items: Row[] }>(`/api/admin/movies?q=${encodeURIComponent(query)}`, request, onError)
  return (
    <div className="admin-panel">
      <label>Search saved movies<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search title" /></label>
      <p className="muted-copy">Hiding a movie removes it from public Editor's Choice, Hidden Gems and collections; the movie itself is kept.</p>
      <div className="admin-list">
        {(data?.items || []).map((row) => <article className="admin-row" key={row.id}>
          <span><strong>{row.title}</strong> ({row.release_year || 'year unknown'}) {row.is_published ? '' : '· hidden'}</span>
          <button type="button" onClick={() => void action('publish-movie', { id: row.id, published: !row.is_published })}>{row.is_published ? 'Hide' : 'Show'}</button>
        </article>)}
      </div>
    </div>
  )
}

type AdminStats = {
  users: number
  admins: number
  likes: number
  watched: number
  reminders: number
  picks: number
  gems?: { auto: number; featured: number; excluded: number }
  search_count: number
  search_average_ms: number
  search_median_ms: number
  search_cache_hit_rate: number
  indexed_movies: number
  pending_jobs: number
  failed_jobs: number
  index_pending: number
  index_failed: number
  search_failed_requests: number
  api_usage: Record<string, { requests: number; failed: number; cache_hits: number }>
  top_liked: [string, number][]
}

function StatisticsTab({ request, onError }: Pick<TabProps, 'request' | 'onError'>) {
  const data = useAdminData<AdminStats>('/api/admin/statistics', request, onError)
  if (!data) return <p className="muted-copy">Loading statistics…</p>
  const metrics: [string, string | number][] = [
    ['Users', data.users], ['Admins', data.admins], ['Likes', data.likes], ['Watched', data.watched],
    ['Reminders', data.reminders], ["Editor's Choice", data.picks],
    ['Hidden Gems (auto / featured)', `${data.gems?.auto ?? 0} / ${data.gems?.featured ?? 0}`],
    ['Hidden Gems excluded', data.gems?.excluded ?? 0],
    ['Searches', data.search_count],
    ['Average search', `${data.search_average_ms} ms`], ['Median search', `${data.search_median_ms} ms`],
    ['Search cache hits', `${data.search_cache_hit_rate}%`], ['Indexed movies', data.indexed_movies],
    ['Pending jobs', data.pending_jobs], ['Failed jobs', data.failed_jobs],
    ['Pending index', data.index_pending], ['Failed index', data.index_failed],
  ]
  return (
    <div className="admin-panel">
      <div className="stat-grid">{metrics.map(([label, value]) => <div className="stat-card" key={label}><span>{label}</span><strong>{value ?? 0}</strong></div>)}</div>
      <h3>API usage</h3>
      <div className="admin-list">
        {Object.entries(data.api_usage || {}).map(([provider, usage]) => (
          <article className="admin-row" key={provider}><strong>{provider.toUpperCase()}</strong><span>{usage.requests} requests · {usage.failed} failed · {usage.cache_hits} cache hits</span></article>
        ))}
      </div>
      <p className="muted-copy">Latest {data.search_count} searches recorded · {data.search_failed_requests} failed search requests</p>
      <h3>Most liked movies</h3>
      {(data.top_liked || []).map(([title, likes]) => <p key={title}>{title} · {likes} likes</p>)}
    </div>
  )
}
