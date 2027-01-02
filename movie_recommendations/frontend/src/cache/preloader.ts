import {
  readForYouCache,
  readGenreCache,
  writeForYouCache,
  writeGenreCache,
} from './leepDb'
import type { Library, MovieItem } from '../types'

type NetworkInfo = {
  saveData?: boolean
  effectiveType?: string
}

export function isSaveDataOrSlowConnection(): boolean {
  if (typeof navigator === 'undefined') return false
  const conn = (navigator as Navigator & { connection?: NetworkInfo }).connection
  if (!conn) return false
  if (conn.saveData) return true
  return conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g'
}

const preloadedChunks = new Set<string>()

export function preloadRouteChunk(path: string): void {
  if (isSaveDataOrSlowConnection()) return
  const key = path.startsWith('/genre/') ? 'genre' : path
  if (preloadedChunks.has(key)) return
  preloadedChunks.add(key)

  if (key === '/trending' || key === '/for-you' || key === '/by-actor' || key === '/by-description' || key === '/upcoming' || key === '/liked-movies' || key === '/family') {
    void import('../pages/DiscoveryPage').catch(() => { preloadedChunks.delete(key) })
  } else if (key === '/series') {
    void import('../pages/SeriesPage').catch(() => { preloadedChunks.delete(key) })
  } else if (key === 'genre') {
    void import('../pages/GenrePage').catch(() => { preloadedChunks.delete(key) })
  } else if (key === '/editors-choice' || key === '/hidden-gems' || key === '/collection') {
    void import('../pages/EditorialPage').catch(() => { preloadedChunks.delete(key) })
  } else if (key === '/account') {
    void import('../pages/AccountPage').catch(() => { preloadedChunks.delete(key) })
  }
}

async function runWithConcurrency(tasks: (() => Promise<void>)[], maxConcurrent = 2): Promise<void> {
  let cursor = 0
  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++
      try {
        await tasks[idx]()
      } catch {
        // Non-fatal background preload failure.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxConcurrent, tasks.length) }, () => worker()))
}

const startedPreloads = new Set<string>()

export function scheduleHomePreload({
  isSignedIn,
  accountKey,
  industry,
  preferredIndustries,
  library,
  request,
}: {
  isSignedIn: boolean
  accountKey: string
  industry: string
  preferredIndustries: string[]
  library: Library
  request: <T>(path: string, init?: RequestInit) => Promise<T>
}): () => void {
  if (isSaveDataOrSlowConnection()) return () => {}

  const preloadKey = `${accountKey}|${industry}|${isSignedIn ? '1' : '0'}`
  if (startedPreloads.has(preloadKey)) return () => {}

  let cancelled = false
  const run = async () => {
    if (cancelled || isSaveDataOrSlowConnection()) return
    startedPreloads.add(preloadKey)

    // Preload lazy route chunks quietly.
    preloadRouteChunk('/trending')
    preloadRouteChunk('/series')
    preloadRouteChunk('genre')
    if (isSignedIn) preloadRouteChunk('/account')

    if (!isSignedIn) return

    const likedIds = Object.keys(library.liked).sort()
    const watchedIds = Object.keys(library.watched).sort()
    const savedSignature = `${likedIds.join(',')}|${watchedIds.join(',')}`
    const prefParam = industry === 'All' && preferredIndustries.length ? preferredIndustries.join(',') : ''

    const tasks: (() => Promise<void>)[] = [
      async () => {
        const key = `preload:trending:${industry}`
        const { entry, stale } = await readGenreCache(key)
        if (entry && !stale) return
        const res = await request<{ items: MovieItem[] }>(`/api/home/trending?${new URLSearchParams({ industry, limit: '30' })}`)
        if (!cancelled && res.items?.length) await writeGenreCache(key, res.items)
      },
      async () => {
        const key = `preload:family:${industry}`
        const { entry, stale } = await readGenreCache(key)
        if (entry && !stale) return
        const res = await request<{ items: MovieItem[] }>(`/api/home/family?${new URLSearchParams({ industry, limit: '30' })}`)
        if (!cancelled && res.items?.length) await writeGenreCache(key, res.items)
      },
      async () => {
        const actorKey = `preload:actors:${industry}:${prefParam}`
        try {
          const raw = localStorage.getItem(actorKey)
          if (raw) {
            const parsed = JSON.parse(raw) as { expiresAt: number }
            if (parsed.expiresAt > Date.now()) return
          }
        } catch { /* Ignore */ }
        const params = new URLSearchParams({ q: '', industry })
        if (prefParam) params.set('industries', prefParam)
        const res = await request<{ items: unknown[] }>(`/api/actors?${params}`)
        if (!cancelled && res.items) {
          try {
            localStorage.setItem(actorKey, JSON.stringify({ expiresAt: Date.now() + 15 * 60 * 1000, items: res.items }))
          } catch { /* Ignore */ }
        }
      },
      async () => {
        const { entry, expired } = await readForYouCache(accountKey)
        if (entry && !expired && entry.signature === savedSignature && entry.industry === industry) return
        const res = await request<{ items: MovieItem[]; note?: string }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({ industry, liked: library.liked, watched: library.watched, limit: 30 }),
        })
        if (!cancelled && res.items?.length) {
          await writeForYouCache(accountKey, savedSignature, industry, res.items, res.note)
        }
      },
    ]

    await runWithConcurrency(tasks, 2)
  }

  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
    cancelIdleCallback?: (id: number) => void
  }

  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(() => { void run() }, { timeout: 2500 })
    return () => {
      cancelled = true
      win.cancelIdleCallback?.(id)
    }
  }
  const timer = window.setTimeout(() => { void run() }, 1500)
  return () => {
    cancelled = true
    window.clearTimeout(timer)
  }
}
