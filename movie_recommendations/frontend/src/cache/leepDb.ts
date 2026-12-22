import type { MovieItem } from '../types'

const DB_NAME = 'leep-cache-v1'
const DB_VERSION = 2
const HOMEPAGE_STORE = 'homepage_snapshots'
const FOR_YOU_STORE = 'for_you_cache'
const GENRE_STORE = 'genre_cache'

export const HOMEPAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000
export const FOR_YOU_CACHE_TTL_MS = 6 * 60 * 60 * 1000
export const GENRE_CACHE_STALE_MS = 30 * 60 * 1000

export type HomepageSectionPayload = {
  items: MovieItem[]
  note?: string
}

export type HomepageSnapshotData = {
  id: string
  version: number
  generated_at: string | null
  section_updated_at: Record<string, string>
  hero?: {
    eyebrow?: string
    title?: string
    subtitle?: string
    search_scope_note?: string
  }
  sections: {
    trending?: HomepageSectionPayload
    'for-you'?: HomepageSectionPayload
    family?: HomepageSectionPayload
    upcoming?: HomepageSectionPayload
    'editors-choice'?: HomepageSectionPayload
    'hidden-gems'?: HomepageSectionPayload
    collection?: Record<string, HomepageSectionPayload>
  }
  cached_at?: number
  expires_at?: number
}

export type ForYouCacheEntry = {
  account_key: string
  signature: string
  industry: string
  items: MovieItem[]
  note?: string
  updated_at: number
  expires_at: number
}

export type GenreCacheEntry = {
  cache_key: string
  items: MovieItem[]
  updated_at: number
}

let dbPromise: Promise<IDBDatabase | null> | null = null
let persistRequested = false

export function ensurePersistentStorage(): void {
  if (persistRequested || typeof navigator === 'undefined') return
  persistRequested = true
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      void navigator.storage.persist().catch(() => false)
    }
  } catch {
    // Unsupported browser or restricted context; fail silently.
  }
}

export function isValidHomepageSnapshot(value: unknown): value is HomepageSnapshotData {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (typeof record.version !== 'number' || !Number.isFinite(record.version) || record.version <= 0) {
    return false
  }
  if (!record.sections || typeof record.sections !== 'object') return false
  const sections = record.sections as Record<string, unknown>
  const hasAnySection = ['trending', 'for-you', 'family', 'upcoming', 'editors-choice', 'hidden-gems', 'collection']
    .some((key) => Boolean(sections[key]))
  return hasAnySection
}

export function isValidForYouCache(value: unknown): value is ForYouCacheEntry {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.account_key === 'string'
    && typeof record.signature === 'string'
    && Array.isArray(record.items)
    && typeof record.updated_at === 'number'
  )
}

function openLeepDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(HOMEPAGE_STORE)) {
          db.createObjectStore(HOMEPAGE_STORE, { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains(FOR_YOU_STORE)) {
          db.createObjectStore(FOR_YOU_STORE, { keyPath: 'account_key' })
        }
        if (!db.objectStoreNames.contains(GENRE_STORE)) {
          db.createObjectStore(GENRE_STORE, { keyPath: 'cache_key' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => {
        dbPromise = null
        resolve(null)
      }
      req.onblocked = () => {
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })
  return dbPromise
}

function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  return openLeepDb().then((db) => {
    if (!db) return null
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly')
        const store = tx.objectStore(storeName)
        const req = store.get(key)
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  })
}

function idbPut<T>(storeName: string, value: T): Promise<boolean> {
  return openLeepDb().then((db) => {
    if (!db) return false
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite')
        const store = tx.objectStore(storeName)
        const req = store.put(value)
        req.onsuccess = () => resolve(true)
        req.onerror = () => resolve(false)
      } catch {
        resolve(false)
      }
    })
  })
}

function idbDelete(storeName: string, key: string): Promise<void> {
  return openLeepDb().then((db) => {
    if (!db) return
    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite')
        tx.objectStore(storeName).delete(key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      } catch {
        resolve()
      }
    })
  })
}

export async function readHomepageSnapshot(): Promise<{
  snapshot: HomepageSnapshotData | null
  expired: boolean
}> {
  ensurePersistentStorage()
  const raw = await idbGet<unknown>(HOMEPAGE_STORE, 'public_home')
  if (!raw) return { snapshot: null, expired: false }
  if (!isValidHomepageSnapshot(raw)) {
    await idbDelete(HOMEPAGE_STORE, 'public_home')
    return { snapshot: null, expired: false }
  }
  const expired = typeof raw.expires_at === 'number' && Date.now() > raw.expires_at
  return { snapshot: raw, expired }
}

export async function writeHomepageSnapshot(snapshot: HomepageSnapshotData): Promise<boolean> {
  if (!isValidHomepageSnapshot(snapshot)) return false
  ensurePersistentStorage()
  const now = Date.now()
  const payload: HomepageSnapshotData = {
    ...snapshot,
    id: 'public_home',
    cached_at: now,
    expires_at: now + HOMEPAGE_CACHE_TTL_MS,
  }
  return idbPut(HOMEPAGE_STORE, payload)
}

export async function readForYouCache(accountKey: string): Promise<{
  entry: ForYouCacheEntry | null
  expired: boolean
}> {
  ensurePersistentStorage()
  const raw = await idbGet<unknown>(FOR_YOU_STORE, accountKey)
  if (!raw) return { entry: null, expired: false }
  if (!isValidForYouCache(raw)) {
    await idbDelete(FOR_YOU_STORE, accountKey)
    return { entry: null, expired: false }
  }
  const expired = Date.now() > raw.expires_at
  return { entry: raw, expired }
}

export async function writeForYouCache(
  accountKey: string,
  signature: string,
  industry: string,
  items: MovieItem[],
  note?: string,
): Promise<boolean> {
  if (!accountKey || !Array.isArray(items)) return false
  ensurePersistentStorage()
  const now = Date.now()
  const entry: ForYouCacheEntry = {
    account_key: accountKey,
    signature,
    industry,
    items,
    note,
    updated_at: now,
    expires_at: now + FOR_YOU_CACHE_TTL_MS,
  }
  if (!isValidForYouCache(entry)) return false
  return idbPut(FOR_YOU_STORE, entry)
}

export async function readGenreCache(cacheKey: string): Promise<{
  entry: GenreCacheEntry | null
  stale: boolean
}> {
  ensurePersistentStorage()
  const raw = await idbGet<unknown>(GENRE_STORE, cacheKey)
  if (!raw || typeof raw !== 'object') return { entry: null, stale: false }
  const rec = raw as Record<string, unknown>
  if (typeof rec.cache_key !== 'string' || !Array.isArray(rec.items) || typeof rec.updated_at !== 'number') {
    await idbDelete(GENRE_STORE, cacheKey)
    return { entry: null, stale: false }
  }
  const stale = Date.now() - rec.updated_at > GENRE_CACHE_STALE_MS
  return { entry: raw as GenreCacheEntry, stale }
}

export async function writeGenreCache(cacheKey: string, items: MovieItem[]): Promise<boolean> {
  if (!cacheKey || !Array.isArray(items)) return false
  ensurePersistentStorage()
  return idbPut(GENRE_STORE, {
    cache_key: cacheKey,
    items,
    updated_at: Date.now(),
  })
}
