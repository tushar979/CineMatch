import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import BrandMark from '../components/BrandMark'
import { supabase } from '../supabase'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const routeState = location.state as { from?: string; message?: string } | null
  const redirectTo = routeState?.from && routeState.from.startsWith('/') ? routeState.from : '/'
  const redirectNotice = routeState?.message || ''
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setError('')
    setLoading(true)
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (signInError) {
        setError(signInError.message)
        return
      }
      if (data.user && !data.user.email_confirmed_at) {
        await supabase.auth.signOut()
        setError('Check your email to verify your account before signing in.')
        return
      }
      navigate(redirectTo, { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in.')
    } finally {
      setLoading(false)
    }
  }

  async function continueWithGoogle() {
    if (!supabase) return
    setError('')
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}${redirectTo}` },
    })
    if (oauthError) setError(oauthError.message)
  }

  return (
    <main className="auth-landing">
      <section className="auth-card auth-form-card">
        <BrandMark />
        <p className="eyebrow">WELCOME BACK</p>
        <h1>Log in to Leep</h1>
        <p className="page-description">Sign in to access your movie lists, preferences, and tailored recommendations.</p>
        {redirectNotice && (
          <div className="sync-notice" role="status" style={{ marginBottom: 14 }}>
            {redirectNotice}
          </div>
        )}

        <button type="button" className="google-auth-button" onClick={() => void continueWithGoogle()}>
          Continue with Google
        </button>

        <div className="auth-divider"><span>or sign in with email</span></div>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            Email
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <div className="password-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          <div className="auth-inline-links">
            <Link to="/forgot-password">Forgot password?</Link>
          </div>

          {error && <p className="error-message" role="alert">{error}</p>}

          <button type="submit" className="primary-link" disabled={loading}>
            {loading ? 'Signing in…' : 'Log in'}
          </button>
        </form>

        <p className="muted-copy" style={{ marginTop: 16 }}>
          New to Leep? <Link to="/signup">Create an account</Link>
        </p>
      </section>
    </main>
  )
}
