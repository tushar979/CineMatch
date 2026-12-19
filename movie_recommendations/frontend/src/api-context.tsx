import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import MovieDetailsDialog from './components/MovieDetailsDialog'
import type { Library, Movie, Profile } from './types'

type ApiRequest = <T>(path: string, init?: RequestInit) => Promise<T>

type AppData = {
  request: ApiRequest
  profile: Profile | null
  profileLoading: boolean
  profileError: string
  syncError: string
  library: Library
  toggleLibrary: (collection: keyof Library, movie: Library['liked'][string]) => void
  openMovie: (movie: Movie) => void
  industry: string
  setIndustry: (industry: string) => void
}

const emptyLibrary = (): Library => ({ liked: {}, watched: {}, reminders: {} })
const AppDataContext = createContext<AppData | null>(null)

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const { getAccessTokenSilently, user } = useAuth0()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [profileError, setProfileError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [library, setLibrary] = useState<Library>(emptyLibrary)
  const [libraryReady, setLibraryReady] = useState(false)
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null)
  const [industry, setIndustry] = useState(() => {
    try { return localStorage.getItem('leep-industry') || 'All' } catch { return 'All' }
  })

  const request = useCallback<ApiRequest>(async (path, init = {}) => {
    const audience = import.meta.env.VITE_AUTH0_AUDIENCE?.trim()
    const token = await getAccessTokenSilently({
      authorizationParams: audience ? { audience, scope: 'read:leep' } : undefined,
    })
    const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    const response = await fetch(`${apiBase}${path}`, { ...init, headers })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const message = typeof data.detail === 'string' ? data.detail : `Request failed (${response.status}).`
      throw new Error(message)
    }
    return data as never
  }, [getAccessTokenSilently])

  useEffect(() => {
    let active = true
    setProfileLoading(true)
    request<Profile>('/api/me')
      .then((result) => {
        if (!active) return
        setProfile(result)
        if (result.storage_warning) setSyncError(result.storage_warning)
        const remote = result.library || emptyLibrary()
        if (result.storage_enabled) {
          setLibrary(remote)
        } else {
          try {
            const local = localStorage.getItem(`leep-library:${result.id}`)
            setLibrary(local ? { ...emptyLibrary(), ...JSON.parse(local) } : remote)
          } catch {
            setLibrary(remote)
          }
        }
        setLibraryReady(true)
      })
      .catch((error: unknown) => {
        if (active) setProfileError(error instanceof Error ? error.message : 'Account details could not be loaded.')
      })
      .finally(() => {
        if (active) setProfileLoading(false)
      })
    return () => { active = false }
  }, [request, user?.sub])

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
          if (result.library && JSON.stringify(result.library) !== JSON.stringify(library)) {
            setLibrary(result.library)
          }
          setSyncError(result.saved ? '' : 'Saved on this browser only; Supabase is not configured.')
        })
        .catch((error: unknown) => {
          setSyncError(error instanceof Error ? error.message : 'Saved movies could not be synchronized.')
        })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [library, libraryReady, profile, request])

  const toggleLibrary = useCallback((collection: keyof Library, movie: Library['liked'][string]) => {
    setLibrary((current) => {
      const updated = { ...current[collection] }
      if (updated[movie.id]) delete updated[movie.id]
      else updated[movie.id] = movie
      return { ...current, [collection]: updated }
    })
  }, [])
  const openMovie = useCallback((movie: Movie) => setSelectedMovie(movie), [])
  useEffect(() => {
    try { localStorage.setItem('leep-industry', industry) } catch { /* Keep selection for this session. */ }
  }, [industry])

  const value = useMemo(() => ({
    request, profile, profileLoading, profileError, syncError, library, toggleLibrary, openMovie,
    industry, setIndustry,
  }), [request, profile, profileLoading, profileError, syncError, library, toggleLibrary, openMovie, industry])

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
