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

export type WrappedData = {
  unlocked: boolean
  unique_count: number
  message?: string
  totals: {
    liked: number
    watched: number
    wishlist: number
  }
  top_genre?: { name: string; count: number } | null
  top_genres?: { name: string; count: number }[]
  top_industry?: { name: string; count: number } | null
  favourite_actor?: WrappedPerson | null
  favourite_director?: WrappedPerson | null
  total_watch_time?: {
    minutes: number
    hours: number
    remaining_minutes: number
    movies_with_runtime: number
    formatted: string
  } | null
  personality?: {
    label: string
    based_on: string
  }
}

type SlideDef = {
  id: string
  render: () => React.ReactNode
}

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
  const touchStartX = useRef<number | null>(null)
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

  const slides: SlideDef[] = useMemo(() => {
    const list: SlideDef[] = [
      {
        id: 'intro',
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

    if (data.top_genre) {
      list.push({
        id: 'top-genre',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">TOP GENRE</span>
            <h2>{data.top_genre!.name}</h2>
            <div className="wrapped-big-number">{data.top_genre!.count}</div>
            <p className="wrapped-subcopy">films in this genre</p>
          </div>
        ),
      })
    }

    if (data.top_industry) {
      list.push({
        id: 'top-industry',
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

    if (data.favourite_actor) {
      list.push({
        id: 'fav-actor',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">FAVOURITE ACTOR</span>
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
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">FAVOURITE DIRECTOR</span>
            <PersonAvatar person={data.favourite_director!} fallbackLabel="DR" />
            <h2>{data.favourite_director!.name}</h2>
            <p className="wrapped-subcopy">{data.favourite_director!.subtitle}</p>
          </div>
        ),
      })
    }

    if (data.total_watch_time) {
      list.push({
        id: 'watch-time',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">TOTAL WATCH TIME</span>
            <div className="wrapped-big-number">{data.total_watch_time!.formatted}</div>
            <p className="wrapped-subcopy">
              across {data.total_watch_time!.movies_with_runtime} films with runtime data
            </p>
          </div>
        ),
      })
    }

    if (data.personality) {
      list.push({
        id: 'personality',
        render: () => (
          <div className="wrapped-slide-body">
            <span className="wrapped-arcade-label">YOUR MOVIE PERSONALITY</span>
            <h2>{data.personality!.label}</h2>
            <p className="wrapped-subcopy">Driven by your love for {data.personality!.based_on}</p>
          </div>
        ),
      })
    }

    list.push({
      id: 'summary',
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
                <span className="wrapped-arcade-label">LEEP WRAPPED</span>
                <h3>{userName}</h3>
              </div>
            </div>
            <BrandMark />
          </div>

          <div className="wrapped-summary-grid">
            <div className="wrapped-summary-box">
              <span className="wrapped-arcade-label">TOP GENRES</span>
              <ul>
                {(data.top_genres || []).slice(0, 3).map((g) => (
                  <li key={g.name}>{g.name} ({g.count})</li>
                ))}
              </ul>
            </div>
            <div className="wrapped-summary-box">
              <span className="wrapped-arcade-label">TOP INDUSTRY</span>
              <p>{data.top_industry?.name || 'Mixed'}</p>
            </div>
          </div>

          <div className="wrapped-summary-people">
            {data.favourite_actor && (
              <div className="wrapped-summary-person">
                <PersonAvatar person={data.favourite_actor} fallbackLabel="AC" />
                <span className="wrapped-arcade-label">ACTOR</span>
                <strong>{data.favourite_actor.name}</strong>
              </div>
            )}
            {data.favourite_director && (
              <div className="wrapped-summary-person">
                <PersonAvatar person={data.favourite_director} fallbackLabel="DR" />
                <span className="wrapped-arcade-label">DIRECTOR</span>
                <strong>{data.favourite_director.name}</strong>
              </div>
            )}
          </div>

          <div className="wrapped-summary-totals">
            <div><strong className="wrapped-arcade-stat">{data.totals.liked}</strong><span>Liked</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.watched}</strong><span>Watched</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.wishlist}</strong><span>Wishlist</span></div>
          </div>
        </div>
      ),
    })

    return list
  }, [avatarUrl, data, initials, userName])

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

  async function renderSummaryPng(): Promise<string> {
    if (!exportCardRef.current) throw new Error('Summary card is not ready.')
    return toPng(exportCardRef.current, {
      width: 1080,
      height: 1920,
      pixelRatio: 1,
      cacheBust: true,
    })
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

  const modal = (
    <div className="wrapped-overlay" role="dialog" aria-modal="true" aria-label="Leep Wrapped story viewer">
      <div
        className="wrapped-stage"
        onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null }}
        onTouchEnd={(event) => {
          const startX = touchStartX.current
          const endX = event.changedTouches[0]?.clientX ?? null
          touchStartX.current = null
          if (startX !== null && endX !== null) {
            if (startX - endX > 45) goNext()
            else if (endX - startX > 45) goPrev()
          }
        }}
      >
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
          <button type="button" className="wrapped-tap-left" onClick={goPrev} tabIndex={-1} />
          <button type="button" className="wrapped-tap-right" onClick={goNext} tabIndex={-1} />
        </div>

        <div className="wrapped-slide-frame" key={activeSlide.id}>
          {activeSlide.render()}
        </div>

        {isLastSlide && (
          <div className="wrapped-export-actions">
            <button type="button" className="primary-link" disabled={exporting} onClick={() => void handleDownload()}>
              {exporting ? 'Preparing PNG…' : 'Download'}
            </button>
            {canShareFiles && (
              <button type="button" className="secondary-button" disabled={exporting} onClick={() => void handleShare()}>
                Share
              </button>
            )}
            {exportError && <p className="error-message" role="alert">{exportError}</p>}
          </div>
        )}
      </div>

      {/* Hidden 1080x1920 9:16 export card rendered with html-to-image */}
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
                <span className="wrapped-arcade-label">LEEP WRAPPED</span>
                <h3>{userName}</h3>
              </div>
            </div>
            <BrandMark />
          </div>

          <div className="wrapped-export-hero">
            <span className="wrapped-arcade-label">MOVIE PERSONALITY</span>
            <h2>{data.personality?.label || 'The Eclectic Cinephile'}</h2>
          </div>

          <div className="wrapped-summary-grid">
            <div className="wrapped-summary-box">
              <span className="wrapped-arcade-label">TOP GENRES</span>
              <ul>
                {(data.top_genres || []).slice(0, 3).map((g) => (
                  <li key={g.name}>{g.name} ({g.count})</li>
                ))}
              </ul>
            </div>
            <div className="wrapped-summary-box">
              <span className="wrapped-arcade-label">TOP INDUSTRY</span>
              <p>{data.top_industry?.name || 'Mixed'}</p>
            </div>
          </div>

          <div className="wrapped-summary-people">
            {data.favourite_actor && (
              <div className="wrapped-summary-person">
                <PersonAvatar person={data.favourite_actor} fallbackLabel="AC" />
                <span className="wrapped-arcade-label">FAVOURITE ACTOR</span>
                <strong>{data.favourite_actor.name}</strong>
              </div>
            )}
            {data.favourite_director && (
              <div className="wrapped-summary-person">
                <PersonAvatar person={data.favourite_director} fallbackLabel="DR" />
                <span className="wrapped-arcade-label">FAVOURITE DIRECTOR</span>
                <strong>{data.favourite_director.name}</strong>
              </div>
            )}
          </div>

          <div className="wrapped-summary-totals">
            <div><strong className="wrapped-arcade-stat">{data.totals.liked}</strong><span>Liked</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.watched}</strong><span>Watched</span></div>
            <div><strong className="wrapped-arcade-stat">{data.totals.wishlist}</strong><span>Wishlist</span></div>
          </div>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
