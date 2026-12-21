import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import MovieDetailsDialog from './components/MovieDetailsDialog'
import { sanitizeAvatarUrl, supabase } from './supabase'
import type { Library, Movie, Profile, UserProfile } from './types'

type ApiRequest = <T>(path: string, init?: RequestInit) => Promise<T>

type AppData = {
  request: ApiRequest
  session: Session | null
  authLoading: boolean
  signOut: () => Promise<void>
  profile: Profile | null
  profileLoading: boolean
  profileError: string
  syncError: string
  library: Library
  toggleLibrary: (collection: keyof Library, movie: Library['liked'][string]) => void
  openMovie: (movie: Movie) => void
  industry: string
  setIndustry: (industry: string) => void
  applyUserProfile: (userProfile: UserProfile) => void
  forYouStale: boolean
  clearForYouStale: () => void
  pageResetKey: number
  resetActiveSection: () => void
}

const emptyLibrary = (): Library => ({ liked: {}, watched: {}, reminders: {} })
const AppDataContext = createContext<AppData | null>(null)

function readDeviceLikes(accountId: string): Library['liked'] {
  if (!accountId) return {}
  try {
    const raw = localStorage.getItem(`leep-likes:${accountId}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      localStorage.removeItem(`leep-likes:${accountId}`)
      return {}
    }
    return parsed as Library['liked']
  } catch {
    try { localStorage.removeItem(`leep-likes:${accountId}`) } catch { /* Ignore */ }
    return {}
  }
}

function writeDeviceLikes(accountId: string, liked: Library['liked']): boolean {
  if (!accountId) return false
  try {
    localStorage.setItem(`leep-likes:${accountId}`, JSON.stringify(liked))
    return true
  } catch {
    return false
  }
}

export function AppDataProvider({
  children,
  session,
  authLoading,
  signOut,
}: {
  children: React.ReactNode
  session: Session | null
  authLoading: boolean
  signOut: () => Promise<void>
}) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileLoading, setProfileLoading] = useState(Boolean(session))
  const [profileError, setProfileError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [library, setLibrary] = useState<Library>(emptyLibrary)
  const [libraryReady, setLibraryReady] = useState(false)
  const [forYouStale, setForYouStale] = useState(false)
  const [pageResetKey, setPageResetKey] = useState(0)
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null)
  const [industry, setIndustryState] = useState(() => {
    try { return localStorage.getItem('leep-industry') || 'All' } catch { return 'All' }
  })
  const prefSaveTimer = useRef<number | undefined>(undefined)
  const lastSavedLibraryRef = useRef<Library>(emptyLibrary())

  const request = useCallback<ApiRequest>(async (path, init = {}) => {
    let activeToken = session?.access_token
    if (!activeToken && supabase) {
      const { data } = await supabase.auth.getSession()
      activeToken = data.session?.access_token
    }
    if (!activeToken) {
      throw new Error('Sign in to continue.')
    }
    const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${activeToken}`)
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }
    const response = await fetch(`${apiBase}${path}`, { ...init, headers })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const message = typeof data.detail === 'string' ? data.detail : `Request failed (${response.status}).`
      throw new Error(message)
    }
    return data as never
  }, [session?.access_token])

  useEffect(() => {
    if (!session?.access_token) {
      setProfile(null)
      setProfileLoading(false)
      setLibrary(emptyLibrary())
      setLibraryReady(false)
      return
    }
    let active = true
    const sessionUserId = session.user?.id || ''
    const initialLikes = readDeviceLikes(sessionUserId)
    setLibrary((current) => ({ ...current, liked: initialLikes }))
    setProfileLoading(true)
    setProfileError('')
    const googleAvatar = sanitizeAvatarUrl(
      (session.user?.user_metadata?.avatar_url as string | undefined)
      || (session.user?.user_metadata?.picture as string | undefined),
    )

    request<Profile>('/api/me')
      .then((result) => {
        if (!active) return
        const resolvedAvatar = sanitizeAvatarUrl(result.avatar_url || result.profile?.avatar_url) || googleAvatar
        const mergedProfile: Profile = {
          ...result,
          avatar_url: resolvedAvatar,
        }
        setProfile(mergedProfile)
        if (result.storage_warning) setSyncError(result.storage_warning)
        if (result.profile?.default_industry) {
          const allowed = new Set(['All', ...(result.profile.preferred_industries || [])])
          const nextDefault = result.profile.preferred_industries?.length && !allowed.has(result.profile.default_industry)
            ? 'All'
            : result.profile.default_industry
          setIndustryState(nextDefault)
          try { localStorage.setItem('leep-industry', nextDefault) } catch { /* Ignore */ }
        }
        const remote = result.library || emptyLibrary()
        if (result.storage_enabled) {
          setLibrary(remote)
          lastSavedLibraryRef.current = remote
        } else {
          try {
            const local = localStorage.getItem(`leep-library:${result.id}`)
            const resolved = local ? { ...emptyLibrary(), ...JSON.parse(local) } : remote
            setLibrary(resolved)
            lastSavedLibraryRef.current = resolved
          } catch {
            setLibrary(remote)
            lastSavedLibraryRef.current = remote
          }
        }
        setLibraryReady(true)

        // Refresh Google avatar_url in profiles on each Google login when available.
        if (googleAvatar && result.storage_enabled && result.profile && result.profile.avatar_url !== googleAvatar) {
          void request<{ profile: UserProfile | null }>('/api/preferences', {
            method: 'PUT',
            body: JSON.stringify({ avatar_url: googleAvatar }),
          }).catch(() => { /* Non-fatal avatar refresh */ })
        }
      })
      .catch((error: unknown) => {
        if (active) setProfileError(error instanceof Error ? error.message : 'Account details could not be loaded.')
      })
      .finally(() => {
        if (active) setProfileLoading(false)
      })
    return () => { active = false }
  }, [request, session?.access_token, session?.user?.id, session?.user?.user_metadata?.avatar_url, session?.user?.user_metadata?.picture])

  useEffect(() => {
    const accountId = profile?.id || session?.user?.id || ''
    if (!accountId) return
    if (!writeDeviceLikes(accountId, library.liked)) {
      setSyncError('Browser storage is unavailable; liked movies may not survive a reload.')
    }
    if (!profile || !libraryReady) return
    const key = `leep-library:${profile.id}`
    try {
      localStorage.setItem(key, JSON.stringify(library))
    } catch {
      setSyncError('Browser storage is unavailable; saved movies may not survive a reload.')
    }
    if (!profile.storage_enabled) return
    const sig = JSON.stringify(library)
    if (sig === JSON.stringify(lastSavedLibraryRef.current)) return
    const timer = window.setTimeout(() => {
      request<{ saved: boolean; library: Library }>('/api/me/library', {
        method: 'PUT',
        body: sig,
      })
        .then((result) => {
          lastSavedLibraryRef.current = result.library || library
          setSyncError(result.saved ? '' : 'Saved on this browser only; Supabase is not configured.')
        })
        .catch((error: unknown) => {
          setLibrary(lastSavedLibraryRef.current)
          setSyncError(error instanceof Error ? error.message : 'Saved movies could not be synchronized; change reverted.')
        })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [library, libraryReady, profile, request, session?.user?.id])

  const setIndustry = useCallback((nextIndustry: string) => {
    setIndustryState(nextIndustry)
    try { localStorage.setItem('leep-industry', nextIndustry) } catch { /* Ignore */ }
    if (!profile?.storage_enabled || profile.profile_schema_ready === false || !profile.profile) return
    if (prefSaveTimer.current !== undefined) window.clearTimeout(prefSaveTimer.current)
    prefSaveTimer.current = window.setTimeout(() => {
      request<{ profile: UserProfile | null }>('/api/preferences', {
        method: 'PUT',
        body: JSON.stringify({ default_industry: nextIndustry }),
      })
        .then((result) => {
          if (result.profile) {
            setProfile((current) => (current ? { ...current, profile: result.profile } : current))
          }
        })
        .catch(() => {
          // Keep selected industry locally even if background sync fails temporarily.
        })
    }, 450)
  }, [profile, request])

  const applyUserProfile = useCallback((userProfile: UserProfile) => {
    setProfile((current) => {
      if (!current) return current
      const nextPreferred = userProfile.preferred_industries || []
      const nextIndustries = nextPreferred.length > 0 ? ['All', ...nextPreferred] : current.industries
      return {
        ...current,
        profile: userProfile,
        industries: nextIndustries,
      }
    })
    if (userProfile.default_industry) {
      setIndustryState(userProfile.default_industry)
      try { localStorage.setItem('leep-industry', userProfile.default_industry) } catch { /* Ignore */ }
    }
  }, [])

  const toggleLibrary = useCallback((collection: keyof Library, movie: Library['liked'][string]) => {
    if (!session) {
      setSyncError('Please log in to save movies to your library.')
      return
    }
    if (collection !== 'liked' && !profile) {
      setSyncError('Account is still loading; please try again in a moment.')
      return
    }
    setSyncError('')
    if (collection === 'liked' || collection === 'watched') {
      setForYouStale(true)
    }
    setLibrary((current) => {
      const updated = { ...current[collection] }
      if (updated[movie.id]) delete updated[movie.id]
      else updated[movie.id] = movie
      const next = { ...current, [collection]: updated }
      if (collection === 'liked') {
        const accountId = profile?.id || session.user?.id || ''
        writeDeviceLikes(accountId, updated)
      }
      return next
    })
  }, [profile, session])

  const clearForYouStale = useCallback(() => setForYouStale(false), [])

  const resetActiveSection = useCallback(() => {
    setSelectedMovie(null)
    setPageResetKey((k) => k + 1)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' })
  }, [])

  const openMovie = useCallback((movie: Movie) => setSelectedMovie(movie), [])

  const value = useMemo(() => ({
    request, session, authLoading, signOut, profile, profileLoading, profileError, syncError,
    library, toggleLibrary, openMovie, industry, setIndustry, applyUserProfile, forYouStale, clearForYouStale,
    pageResetKey, resetActiveSection,
  }), [request, session, authLoading, signOut, profile, profileLoading, profileError, syncError, library, toggleLibrary, openMovie, industry, setIndustry, applyUserProfile, forYouStale, clearForYouStale, pageResetKey, resetActiveSection])

  return (
    <AppDataContext.Provider value={value}>
      {children}
      {selectedMovie && (
        <MovieDetailsDialog
          key={selectedMovie.id}
          movie={selectedMovie}
          onClose={() => setSelectedMovie(null)}
          onOpen={setSelectedMovie}
        />
      )}
    </AppDataContext.Provider>
  )
}

export function useAppData() {
  const value = useContext(AppDataContext)
  if (!value) throw new Error('useAppData must be used inside AppDataProvider.')
  return value
}
