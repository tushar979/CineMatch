import { lazy, Suspense, useEffect, useState } from 'react'
import { Auth0Provider, useAuth0 } from '@auth0/auth0-react'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AppDataProvider, useAppData } from './api-context'
import AppShell from './components/AppShell'
import './App.css'

type Theme = 'dark' | 'light'

const HomePage = lazy(() => import('./pages/HomePage'))
const DiscoveryPage = lazy(() => import('./pages/DiscoveryPage'))
const EditorialPage = lazy(() => import('./pages/EditorialPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const AccountPage = lazy(() => import('./pages/AccountPage'))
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

function ScrollToTop() {
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname])

  return null
}

function AppRoutes({ theme, toggleTheme }: { theme: Theme; toggleTheme: () => void }) {
  const { profile, profileError, syncError } = useAppData()

  const activeProfile = profile || {
    id: '',
    role: 'user',
    storage_enabled: false,
    can_change_password: false,
    library: { liked: {}, watched: {}, reminders: {} },
    industries: ['All', 'Bollywood', 'South Indian', 'Hollywood', 'Russian cinema', 'Korean cinema', 'Japanese cinema'],
  }

  return (
    <BrowserRouter>
      <ScrollToTop />
      {(syncError || profileError) && (
        <div className="sync-notice" role="status">{syncError || profileError}</div>
      )}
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
          {(['trending', 'for-you', 'by-actor', 'by-description', 'upcoming', 'liked-movies'] as const).map((page) => (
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
            path="*"
            element={
              <Suspense fallback={<div className="route-loading" aria-label="Loading page" />}>
                <NotFoundPage />
              </Suspense>
            }
          />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

function AuthenticatedApp({ theme, toggleTheme }: { theme: Theme; toggleTheme: () => void }) {
  const { isLoading, isAuthenticated, error, loginWithRedirect } = useAuth0()

  useEffect(() => {
    if (!isLoading && !isAuthenticated && !error) {
      void loginWithRedirect()
    }
  }, [error, isAuthenticated, isLoading, loginWithRedirect])

  if (isLoading || (!isAuthenticated && !error)) {
    return <div className="auth-loading" role="status">Connecting to Leep…</div>
  }
  if (error) {
    return <div className="auth-loading"><p className="error-message">Sign in failed: {error.message}</p></div>
  }
  return (
    <AppDataProvider>
      <AppRoutes theme={theme} toggleTheme={toggleTheme} />
    </AppDataProvider>
  )
}

function AuthConfigurationRequired() {
  return (
    <main className="auth-loading">
      <h1>Finish local Auth0 setup</h1>
      <p>Set VITE_AUTH0_DOMAIN, VITE_AUTH0_CLIENT_ID and VITE_AUTH0_AUDIENCE in frontend/.env.local, then restart Vite.</p>
    </main>
  )
}

function App() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  const domain = import.meta.env.VITE_AUTH0_DOMAIN
  const clientId = import.meta.env.VITE_AUTH0_CLIENT_ID
  const audience = import.meta.env.VITE_AUTH0_AUDIENCE

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('leep-theme', theme)
    } catch {
      // The selected theme remains active for this page session.
    }
  }, [theme])

  const toggleTheme = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))

  if (!domain || !clientId || !audience) return <AuthConfigurationRequired />
  return (
    <Auth0Provider
      domain={domain}
      clientId={clientId}
      authorizationParams={{
        redirect_uri: window.location.origin,
        audience,
        scope: 'openid profile email',
      }}
      cacheLocation="memory"
      useRefreshTokens
    >
      <AuthenticatedApp theme={theme} toggleTheme={toggleTheme} />
    </Auth0Provider>
  )
}

export default App
