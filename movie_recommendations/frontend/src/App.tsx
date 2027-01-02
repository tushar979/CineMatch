import { lazy, Suspense, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppDataProvider, useAppData } from './api-context'
import AppShell from './components/AppShell'
import { isSupabaseConfigured, supabase } from './supabase'
import './App.css'

type Theme = 'dark' | 'light'

const HomePage = lazy(() => import('./pages/HomePage'))
const DiscoveryPage = lazy(() => import('./pages/DiscoveryPage'))
const SeriesPage = lazy(() => import('./pages/SeriesPage'))
const GenrePage = lazy(() => import('./pages/GenrePage'))
const EditorialPage = lazy(() => import('./pages/EditorialPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const AccountPage = lazy(() => import('./pages/AccountPage'))
const PreferencesPage = lazy(() => import('./pages/PreferencesPage'))
const OnboardingPage = lazy(() => import('./pages/OnboardingPage'))
const LoginPage = lazy(() => import('./pages/LoginPage'))
const SignupPage = lazy(() => import('./pages/SignupPage'))
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))

function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

function readTheme(): Theme {
  let storedTheme: string | null
  try {
    storedTheme = localStorage.getItem('leep-theme')
  } catch {
    return systemTheme()
  }
  if (storedTheme === 'light' || storedTheme === 'dark') return storedTheme
  return systemTheme()
}

function SignedOutRedirect() {
  const location = useLocation()
  const needsLikedNotice = location.pathname === '/liked-movies'
  return (
    <Navigate
      to="/login"
      replace
      state={{
        from: `${location.pathname}${location.search}`,
        message: needsLikedNotice ? 'Sign in to see your liked movies' : undefined,
      }}
    />
  )
}

function AuthenticatedLoginRedirect() {
  const location = useLocation()
  const state = location.state as { from?: string } | null
  const target = state?.from && state.from.startsWith('/') ? state.from : '/'
  return <Navigate to={target} replace />
}

function ScrollToTop() {
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname])

  return null
}

function AppRoutes({ theme, toggleTheme }: { theme: Theme; toggleTheme: () => void }) {
  const { profile, profileLoading, profileError, syncError } = useAppData()

  const activeProfile = profile || {
    id: '',
    role: 'user',
    storage_enabled: false,
    can_change_password: false,
    library: { liked: {}, watched: {}, reminders: {} },
    industries: [
      'All',
      'Hindi (Bollywood)',
      'Telugu',
      'Tamil',
      'Malayalam',
      'Kannada',
      'Marathi',
      'Bengali',
      'Punjabi',
      'Gujarati',
      'Hollywood',
      'Korean',
      'Japanese',
      'Russian',
      'World Cinema',
    ],
  }

  const needsOnboarding = Boolean(
    !profileLoading
    && profile
    && profile.storage_enabled
    && profile.profile_schema_ready !== false
    && (!profile.profile || !profile.profile.preferred_industries?.length),
  )

  return (
    <>
      <ScrollToTop />
      {(syncError || profileError) && (
        <div className="sync-notice" role="status">{syncError || profileError}</div>
      )}
      {needsOnboarding ? (
        <Routes>
          <Route
            path="/onboarding"
            element={
              <Suspense fallback={<div className="route-loading" aria-label="Loading onboarding" />}>
                <OnboardingPage />
              </Suspense>
            }
          />
          <Route
            path="/reset-password"
            element={
              <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                <ResetPasswordPage />
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/onboarding" replace />} />
        </Routes>
      ) : (
        <Routes>
          <Route element={<AppShell theme={theme} toggleTheme={toggleTheme} profile={activeProfile} />}>
            <Route
              index
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <HomePage />
                </Suspense>
              }
            />
            {(['trending', 'for-you', 'by-actor', 'by-description', 'upcoming', 'liked-movies', 'family'] as const).map((page) => (
              <Route
                key={page}
                path={page}
                element={
                  <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                    <DiscoveryPage page={page} />
                  </Suspense>
                }
              />
            ))}
            <Route
              path="series"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <SeriesPage />
                </Suspense>
              }
            />
            <Route
              path="genre/:slug"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <GenrePage />
                </Suspense>
              }
            />
            {(['editors-choice', 'hidden-gems', 'collection'] as const).map((section) => (
              <Route
                key={section}
                path={section}
                element={
                  <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                    <EditorialPage section={section} />
                  </Suspense>
                }
              />
            ))}
            <Route
              path="admin"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <AdminPage />
                </Suspense>
              }
            />
            <Route
              path="account"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <AccountPage />
                </Suspense>
              }
            />
            <Route
              path="preferences"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <PreferencesPage />
                </Suspense>
              }
            />
            <Route
              path="reset-password"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <ResetPasswordPage />
                </Suspense>
              }
            />
            <Route path="login" element={<AuthenticatedLoginRedirect />} />
            <Route path="signup" element={<Navigate to="/" replace />} />
            <Route path="onboarding" element={<Navigate to="/" replace />} />
            <Route
              path="*"
              element={
                <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                  <NotFoundPage />
                </Suspense>
              }
            />
          </Route>
        </Routes>
      )}
    </>
  )
}

function AuthConfigurationRequired() {
  return (
    <main className="auth-loading">
      <h1>Finish local Supabase Auth setup</h1>
      <p>Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in frontend/.env.local, then restart Vite.</p>
    </main>
  )
}

function App() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('leep-theme', theme)
    } catch {
      // The selected theme remains active for this page session.
    }
  }, [theme])

  useEffect(() => {
    if (!supabase) return
    let mounted = true
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      setSession(data.session ?? null)
      setAuthLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return
      setSession(nextSession ?? null)
      setAuthLoading(false)
    })
    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  const toggleTheme = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
  const signOut = async () => {
    if (supabase) await supabase.auth.signOut()
    setSession(null)
  }

  if (!isSupabaseConfigured) return <AuthConfigurationRequired />

  if (authLoading) {
    return <div className="auth-loading" role="status">Connecting to Leep…</div>
  }

  const isVerifiedSession = Boolean(
    session?.user && (session.user.email_confirmed_at || session.user.app_metadata?.provider === 'google'),
  )

  return (
    <BrowserRouter>
      {!isVerifiedSession ? (
        <Suspense fallback={<div className="route-loading" aria-label="Loading" />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="*" element={<SignedOutRedirect />} />
          </Routes>
        </Suspense>
      ) : (
        <AppDataProvider session={session} authLoading={authLoading} signOut={signOut}>
          <AppRoutes theme={theme} toggleTheme={toggleTheme} />
        </AppDataProvider>
      )}
    </BrowserRouter>
  )
}

export default App
