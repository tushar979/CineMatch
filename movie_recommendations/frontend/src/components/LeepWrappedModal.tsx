import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toPng } from 'html-to-image'
import BrandMark from './BrandMark'
import Icon from './Icon'

export type WrappedPerson = {
  id: number
  name: string
  photo: string | null
  count: number
  subtitle: string
}

export type GenreBreakdownItem = {
  name: string
  pct: number
  is_top?: boolean
}

export type WrappedData = {
  unlocked: boolean
  unique_count: number
  message?: string
  totals: {
    liked: number
    watched: number
    wishlist: number
  }
  top_genre?: { name: string; pct: number } | null
  genre_breakdown?: GenreBreakdownItem[]
  top_industry?: { name: string; count: number } | null
  favourite_actor?: WrappedPerson | null
  favourite_director?: WrappedPerson | null
  total_watch_time?: {
    minutes: number
    hours: number
    remaining_minutes: number
    days?: number
    movies_with_runtime: number
    total_watched_liked?: number
    formatted: string
    days_text?: string
    based_on_text?: string
  } | null
  personality?: {
    label: string
    based_on: string
  }
}

type SlideDef = {
  id: string
  themeClass: string
  render: () => React.ReactNode
}

const GENRE_BAR_COLORS = ['#f5c451', '#8a4fff', '#38bdf8', '#fb7185', '#94a3b8']

function proxiedPhoto(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.startsWith('https://image.tmdb.org/t/p/')) {
    const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
    return `${apiBase}/api/wrapped/image?url=${encodeURIComponent(url)}`
  }
  return url
}

function PersonAvatar({
  person,
  fallbackLabel,
}: {
  person: WrappedPerson
  fallbackLabel: string
}) {
  const [failed, setFailed] = useState(false)
  const src = !failed ? proxiedPhoto(person.photo) : null
  return (
    <div className="wrapped-person-ring">
      {src ? (
        <img
          src={src}
          alt={person.name}
          crossOrigin="anonymous"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="wrapped-person-fallback" aria-hidden="true">
          {person.name.slice(0, 2).toUpperCase() || fallbackLabel}
        </span>
      )}
    </div>
  )
}

function GenreMixLegend({ items }: { items: GenreBreakdownItem[] }) {
  if (!items.length) return null
  return (
    <div className="wrapped-genre-summary">
      <div className="wrapped-stacked-bar" role="img" aria-label="Genre percentage breakdown">
        {items.map((item, idx) => (
          <span
            key={item.name}
            style={{
              width: `${Math.max(item.pct, 2)}%`,
              backgroundColor: GENRE_BAR_COLORS[idx % GENRE_BAR_COLORS.length],
            }}
          />
        ))}
      </div>
      <div className="wrapped-genre-legend">
        {items.map((item, idx) => (
          <div key={item.name} className="wrapped-legend-item">
            <span
              className="wrapped-legend-dot"
              style={{ backgroundColor: GENRE_BAR_COLORS[idx % GENRE_BAR_COLORS.length] }}
            />
            <span className="wrapped-legend-name">{item.name}</span>
            <strong className="wrapped-legend-pct">{item.pct}%</strong>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function LeepWrappedModal({
  data,
  userName,
  avatarUrl,
  initials,
  onClose,
}: {
  data: WrappedData
  userName: string
  avatarUrl: string | null
  initials: string
  onClose: () => void
}) {
  const [index, setIndex] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [hasTapped, setHasTapped] = useState(false)
  const [paused, setPaused] = useState(false)
  const touchStartX = useRef<number | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const exportCardRef = useRef<HTMLDivElement>(null)

  const canShareFiles = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof File === 'undefined') return false
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false
    try {
      const probe = new File([new Blob([''], { type: 'image/png' })], 'leep-wrapped.png', { type: 'image/png' })
      return navigator.canShare({ files: [probe] })
    } catch {
      return false
    }
  }, [])

  const genreBreakdown = useMemo(() => data.genre_breakdown || [], [data.genre_breakdown])

  const slides: SlideDef[] = useMemo(() => {
    const list: SlideDef[] = [
      {
        id: 'intro',
        themeClass: 'wrapped-theme-intro',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">YOUR YEAR IN FILM</span>
            <div className="wrapped-user-ring">
              {avatarUrl ? (
                <img src={avatarUrl} alt={userName} crossOrigin="anonymous" referrerPolicy="no-referrer" />
              ) : (
                <span className="wrapped-person-fallback">{initials}</span>
              )}
            </div>
            <h2>Your Leep Wrapped</h2>
            <p className="wrapped-subcopy">{userName}</p>
          </div>
        ),
      },
      {
        id: 'totals',
        themeClass: 'wrapped-theme-totals',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">YOUR LIBRARY</span>
            <div className="wrapped-big-number">{data.unique_count}</div>
            <p className="wrapped-subcopy">movies in your world</p>
            <div className="wrapped-mini-stats">
              <div><strong className="wrapped-arcade-stat">{data.totals.liked}</strong><span>Liked</span></div>
              <div><strong className="wrapped-arcade-stat">{data.totals.watched}</strong><span>Watched</span></div>
              <div><strong className="wrapped-arcade-stat">{data.totals.wishlist}</strong><span>Wishlist</span></div>
            </div>
          </div>
        ),
      },
    ]

    if (genreBreakdown.length > 0) {
      const top = genreBreakdown[0]
      list.push({
        id: 'genre-mix',
        themeClass: 'wrapped-theme-genre',
        render: () => (
          <div className="wrapped-slide-body wrapped-genre-slide">
            <span className="wrapped-arcade-label">GENRE BREAKDOWN</span>
            <h2>Your genre mix</h2>
            <p className="wrapped-subcopy wrapped-days-highlight">
              {top.pct}% of your movies are {top.name}
            </p>
            <div className="wrapped-genre-bars">
              {genreBreakdown.map((item, idx) => (
                <div key={item.name} className={`wrapped-genre-bar-row${idx === 0 ? ' is-top' : ''}`}>
                  <div className="wrapped-genre-bar-head">
                    <span>{item.name}</span>
                    <strong>{item.pct}%</strong>
                  </div>
                  <div className="wrapped-genre-track">
                    <div
                      className="wrapped-genre-fill"
                      style={{
                        width: `${item.pct}%`,
                        backgroundColor: GENRE_BAR_COLORS[idx % GENRE_BAR_COLORS.length],
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ),
      })
    }

    if (data.top_industry) {
      list.push({
        id: 'top-industry',
        themeClass: 'wrapped-theme-industry',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">TOP INDUSTRY</span>
            <h2>{data.top_industry!.name}</h2>
            <div className="wrapped-big-number">{data.top_industry!.count}</div>
            <p className="wrapped-subcopy">saved films from here</p>
          </div>
        ),
      })
    }

    if (data.total_watch_time) {
      list.push({
        id: 'watch-time',
        themeClass: 'wrapped-theme-watch',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">TOTAL WATCH TIME</span>
            <div className="wrapped-big-number">{data.total_watch_time!.formatted}</div>
            {data.total_watch_time!.days_text && (
              <p className="wrapped-subcopy wrapped-days-highlight">{data.total_watch_time!.days_text}</p>
            )}
            <p className="wrapped-subcopy">
              {data.total_watch_time!.based_on_text || `based on ${data.total_watch_time!.movies_with_runtime} movies`}
            </p>
          </div>
        ),
      })
    }

    if (data.favourite_actor) {
      list.push({
        id: 'fav-actor',
        themeClass: 'wrapped-theme-actor',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">TOP ACTOR</span>
            <PersonAvatar person={data.favourite_actor!} fallbackLabel="AC" />
            <h2>{data.favourite_actor!.name}</h2>
            <p className="wrapped-subcopy">{data.favourite_actor!.subtitle}</p>
          </div>
        ),
      })
    }

    if (data.favourite_director) {
      list.push({
        id: 'fav-director',
        themeClass: 'wrapped-theme-director',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">TOP DIRECTOR</span>
            <PersonAvatar person={data.favourite_director!} fallbackLabel="DR" />
            <h2>{data.favourite_director!.name}</h2>
            <p className="wrapped-subcopy">{data.favourite_director!.subtitle}</p>
          </div>
        ),
      })
    }

    if (data.personality) {
      list.push({
        id: 'personality',
        themeClass: 'wrapped-theme-personality',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">YOUR MOVIE PERSONALITY</span>
            <h2>{data.personality!.label}</h2>
            <p className="wrapped-subcopy">Driven by your love for {data.personality!.based_on}</p>
          </div>
        ),
      })
    }

    const hasPeople = Boolean(data.favourite_actor || data.favourite_director)

    list.push({
      id: 'summary',
      themeClass: 'wrapped-theme-summary',
      render: () => (
        <div className="wrapped-summary-slide">
          <div className="wrapped-summary-header">
            <div className="wrapped-summary-user">
              <div className="wrapped-summary-avatar">
                {avatarUrl ? (
                  <img src={avatarUrl} alt={userName} crossOrigin="anonymous" referrerPolicy="no-referrer" />
                ) : (
                  <span className="wrapped-person-fallback">{initials}</span>
                )}
              </div>
              <div>
                <span className="wrapped-arcade-label">MY LEEP WRAPPED</span>
                <h3>{userName}</h3>
              </div>
            </div>
            <BrandMark />
          </div>

          {data.total_watch_time && (
            <div className="wrapped-summary-hero-stat">
              <span className="wrapped-arcade-label">TOTAL WATCH TIME</span>
              <strong>{data.total_watch_time.formatted}</strong>
              {data.total_watch_time.days_text && (
                <small>{data.total_watch_time.days_text}</small>
              )}
              {data.total_watch_time.based_on_text && (
                <small className="wrapped-based-on-tiny">{data.total_watch_time.based_on_text}</small>
              )}
            </div>
          )}

          {hasPeople && (
            <div className="wrapped-summary-people">
              {data.favourite_actor && (
                <div className="wrapped-summary-person">
                  <PersonAvatar person={data.favourite_actor} fallbackLabel="AC" />
                  <span className="wrapped-arcade-label">TOP ACTOR</span>
                  <strong>{data.favourite_actor.name}</strong>
                  <small>{data.favourite_actor.subtitle}</small>
                </div>
              )}
              {data.favourite_director && (
                <div className="wrapped-summary-person">
                  <PersonAvatar person={data.favourite_director} fallbackLabel="DR" />
                  <span className="wrapped-arcade-label">TOP DIRECTOR</span>
                  <strong>{data.favourite_director.name}</strong>
                  <small>{data.favourite_director.subtitle}</small>
                </div>
              )}
            </div>
          )}

          <div className="wrapped-summary-grid">
            <div className="wrapped-summary-box wrapped-summary-box-wide">
              <span className="wrapped-arcade-label">GENRE MIX</span>
              <GenreMixLegend items={genreBreakdown} />
            </div>
            <div className="wrapped-summary-box">
              <span className="wrapped-arcade-label">TOP INDUSTRY</span>
              <p>{data.top_industry?.name || 'Mixed'}</p>
            </div>
          </div>

          <div className="wrapped-summary-totals">
            <div><strong className="wrapped-arcade-stat">{data.totals.liked}</strong><span>Liked</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.watched}</strong><span>Watched</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.wishlist}</strong><span>Wishlist</span></div>
          </div>

          <div className="wrapped-summary-brand-footer">
            <span>leep</span>
            <span>leep.website</span>
          </div>
        </div>
      ),
    })

    return list
  }, [avatarUrl, data, genreBreakdown, initials, userName])

  const goNext = useCallback(() => {
    setIndex((i) => Math.min(slides.length - 1, i + 1))
  }, [slides.length])

  const goPrev = useCallback(() => {
    setIndex((i) => Math.max(0, i - 1))
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowRight') goNext()
      else if (event.key === 'ArrowLeft') goPrev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goNext, goPrev, onClose])

  async function waitForAssets(node: HTMLElement) {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => undefined)
    }
    const imgs = Array.from(node.querySelectorAll('img'))
    await Promise.all(
      imgs.map((img) => {
        if (img.complete) return Promise.resolve()
        return new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true })
          img.addEventListener('error', () => resolve(), { once: true })
        })
      }),
    )
  }

  async function renderSummaryPng(): Promise<string> {
    if (!exportCardRef.current) throw new Error('Summary card is not ready.')
    await waitForAssets(exportCardRef.current)
    const options = {
      width: 1080,
      height: 1920,
      pixelRatio: 1,
      imagePlaceholder:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    }
    try {
      return await toPng(exportCardRef.current, options)
    } catch {
      return toPng(exportCardRef.current, { ...options, skipFonts: true })
    }
  }

  async function handleDownload() {
    setExporting(true)
    setExportError('')
    try {
      const dataUrl = await renderSummaryPng()
      const link = document.createElement('a')
      link.download = 'leep-wrapped.png'
      link.href = dataUrl
      link.click()
    } catch {
      setExportError('Could not export image right now.')
    } finally {
      setExporting(false)
    }
  }

  async function handleShare() {
    setExporting(true)
    setExportError('')
    try {
      const dataUrl = await renderSummaryPng()
      const blob = await (await fetch(dataUrl)).blob()
      const file = new File([blob], 'leep-wrapped.png', { type: 'image/png' })
      await navigator.share({
        title: 'My Leep Wrapped',
        text: 'My year in film on Leep',
        files: [file],
      })
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'AbortError') return
      setExportError('Could not share image on this device.')
    } finally {
      setExporting(false)
    }
  }

  const activeSlide = slides[index] || slides[0]
  const isLastSlide = index === slides.length - 1
  const hasPeople = Boolean(data.favourite_actor || data.favourite_director)

  const modal = (
    <div className="wrapped-overlay" role="dialog" aria-modal="true" aria-label="Leep Wrapped story viewer">
      <div
        className={`wrapped-stage ${activeSlide.themeClass}${paused ? ' is-paused' : ''}`}
        onPointerDown={() => {
          longPressTimer.current = window.setTimeout(() => setPaused(true), 260)
        }}
        onPointerUp={() => {
          if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
          setPaused(false)
        }}
        onPointerLeave={() => {
          if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
          setPaused(false)
        }}
        onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null }}
        onTouchEnd={(event) => {
          const startX = touchStartX.current
          const endX = event.changedTouches[0]?.clientX ?? null
          touchStartX.current = null
          if (startX !== null && endX !== null) {
            if (startX - endX > 45) { setHasTapped(true); goNext() }
            else if (endX - startX > 45) { setHasTapped(true); goPrev() }
          }
        }}
      >
        <div className="wrapped-ambient-glow" aria-hidden="true" />
        <div className="wrapped-progress-bar" aria-label="Story progress">
          {slides.map((s, i) => (
            <span
              key={s.id}
              className={`wrapped-progress-seg${i <= index ? ' active' : ''}`}
            />
          ))}
        </div>

        <button type="button" className="wrapped-close" aria-label="Close Leep Wrapped" onClick={onClose}>
          <Icon name="close" size={20} />
        </button>

        <div className="wrapped-tap-zones" aria-hidden="true">
          <button type="button" className="wrapped-tap-left" onClick={() => { setHasTapped(true); goPrev() }} tabIndex={-1} />
          <button type="button" className="wrapped-tap-right" onClick={() => { setHasTapped(true); goNext() }} tabIndex={-1} />
        </div>

        <div className="wrapped-slide-frame" key={activeSlide.id}>
          {activeSlide.render()}
        </div>

        {!isLastSlide && (
          <p className={`wrapped-tap-hint${hasTapped ? ' is-hidden' : ''}`} aria-hidden="true">
            Tap to continue
          </p>
        )}

        {isLastSlide && (
          <div className="wrapped-export-actions">
            <button
              type="button"
              className="primary-link wrapped-action-btn"
              disabled={exporting}
              onClick={() => void handleDownload()}
            >
              {exporting ? 'Preparing PNG…' : 'Download image'}
            </button>
            {canShareFiles && (
              <button
                type="button"
                className="secondary-button wrapped-action-btn"
                disabled={exporting}
                onClick={() => void handleShare()}
              >
                Share
              </button>
            )}
            {exportError && <p className="error-message" role="alert">{exportError}</p>}
          </div>
        )}
      </div>

      {/* Hidden 1080x1920 Instagram Story export card (250px top/bottom safe zones) */}
      <div className="wrapped-offscreen-host" aria-hidden="true">
        <div className="wrapped-export-canvas" ref={exportCardRef}>
          <div className="wrapped-summary-header">
            <div className="wrapped-summary-user">
              <div className="wrapped-summary-avatar">
                {avatarUrl ? (
                  <img src={avatarUrl} alt={userName} crossOrigin="anonymous" referrerPolicy="no-referrer" />
                ) : (
                  <span className="wrapped-person-fallback">{initials}</span>
                )}
              </div>
              <div>
                <span className="wrapped-arcade-label">MY LEEP WRAPPED</span>
                <h3>{userName}</h3>
              </div>
            </div>
            <BrandMark />
          </div>

          <div className="wrapped-export-hero">
            <span className="wrapped-arcade-label">
              {data.total_watch_time ? 'TOTAL WATCH TIME' : 'MOVIE PERSONALITY'}
            </span>
            <h2>
              {data.total_watch_time
                ? data.total_watch_time.formatted
                : (data.personality?.label || 'The Eclectic Cinephile')}
            </h2>
            {data.total_watch_time?.days_text && (
              <p className="wrapped-days-highlight">{data.total_watch_time.days_text}</p>
            )}
            {data.total_watch_time?.based_on_text && (
              <p className="wrapped-based-on-tiny">{data.total_watch_time.based_on_text}</p>
            )}
          </div>

          {hasPeople && (
            <div className="wrapped-summary-people">
              {data.favourite_actor && (
                <div className="wrapped-summary-person">
                  <PersonAvatar person={data.favourite_actor} fallbackLabel="AC" />
                  <span className="wrapped-arcade-label">TOP ACTOR</span>
                  <strong>{data.favourite_actor.name}</strong>
                  <small>{data.favourite_actor.subtitle}</small>
                </div>
              )}
              {data.favourite_director && (
                <div className="wrapped-summary-person">
                  <PersonAvatar person={data.favourite_director} fallbackLabel="DR" />
                  <span className="wrapped-arcade-label">TOP DIRECTOR</span>
                  <strong>{data.favourite_director.name}</strong>
                  <small>{data.favourite_director.subtitle}</small>
                </div>
              )}
            </div>
          )}

          <div className="wrapped-summary-grid">
            <div className="wrapped-summary-box wrapped-summary-box-wide">
              <span className="wrapped-arcade-label">GENRE MIX</span>
              <GenreMixLegend items={genreBreakdown} />
            </div>
            <div className="wrapped-summary-box">
              <span className="wrapped-arcade-label">TOP INDUSTRY</span>
              <p>{data.top_industry?.name || 'Mixed'}</p>
            </div>
          </div>

          <div className="wrapped-summary-totals">
            <div><strong className="wrapped-arcade-stat">{data.totals.liked}</strong><span>Liked</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.watched}</strong><span>Watched</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.wishlist}</strong><span>Wishlist</span></div>
          </div>

          <div className="wrapped-export-footer">
            <span className="wrapped-export-brand">leep</span>
            <span className="wrapped-export-site">leep.website</span>
          </div>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
