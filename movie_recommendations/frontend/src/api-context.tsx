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
          setIndustryState(result.profile.default_industry)
          try { localStorage.setItem('leep-industry', result.profile.default_industry) } catch { /* Ignore */ }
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
    if (!profile || !libraryReady) return
    const key = `leep-library:${profile.id}`
    try {
      localStorage.setItem(key, JSON.stringify(library))
    } catch {
      setSyncError('Browser storage is unavailable; saved movies may not survive a reload.')
    }
    if (!profile.storage_enabled) return
    const timer = window.setTimeout(() => {
      request<{ saved: boolean; library: Library }>('/api/me/library', {
        method: 'PUT',
        body: JSON.stringify(library),
      })
        .then((result) => {
          if (result.library) {
            lastSavedLibraryRef.current = result.library
            if (JSON.stringify(result.library) !== JSON.stringify(library)) {
              setLibrary(result.library)
            }
          } else {
            lastSavedLibraryRef.current = library
          }
          setSyncError(result.saved ? '' : 'Saved on this browser only; Supabase is not configured.')
        })
        .catch((error: unknown) => {
          setLibrary(lastSavedLibraryRef.current)
          setSyncError(error instanceof Error ? error.message : 'Saved movies could not be synchronized; change reverted.')
        })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [library, libraryReady, profile, request])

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
    setProfile((current) => (current ? { ...current, profile: userProfile } : current))
    if (userProfile.default_industry) {
      setIndustryState(userProfile.default_industry)
      try { localStorage.setItem('leep-industry', userProfile.default_industry) } catch { /* Ignore */ }
    }
  }, [])

  const toggleLibrary = useCallback((collection: keyof Library, movie: Library['liked'][string]) => {
    if (!session || !profile) {
      setSyncError('Please log in to save movies to your library.')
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
      return { ...current, [collection]: updated }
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
