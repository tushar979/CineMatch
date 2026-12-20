import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import BrandMark from '../components/BrandMark'
import { calculateAgeYears } from '../industries'
import { supabase } from '../supabase'

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/

function passwordStrengthHint(password: string): string {
  if (!password) return 'Minimum 8 characters.'
  if (password.length < 8) return 'Too short — use at least 8 characters.'
  const hasUpper = /[A-Z]/.test(password)
  const hasNumber = /\d/.test(password)
  const hasSymbol = /[^A-Za-z0-9]/.test(password)
  const score = Number(password.length >= 10) + Number(hasUpper) + Number(hasNumber) + Number(hasSymbol)
  if (score >= 3) return 'Strong password.'
  if (score >= 2) return 'Good password — add a symbol or number to strengthen.'
  return 'Fair password — mix uppercase, numbers, or symbols.'
}

export default function SignupPage() {
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'unavailable'>('idle')
  const [usernameNote, setUsernameNote] = useState('')
  const [dob, setDob] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [verificationSent, setVerificationSent] = useState(false)

  useEffect(() => {
    const trimmed = username.trim()
    if (!trimmed) {
      setUsernameStatus('idle')
      setUsernameNote('')
      return
    }
    if (!USERNAME_RE.test(trimmed)) {
      setUsernameStatus('unavailable')
      setUsernameNote('Use 3–20 characters: letters, numbers, and underscores only.')
      return
    }
    const controller = new AbortController()
    setUsernameStatus('checking')
    setUsernameNote('Checking availability…')
    const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
    const timer = window.setTimeout(() => {
      fetch(`${apiBase}/api/username-available?u=${encodeURIComponent(trimmed)}`, { signal: controller.signal })
        .then((res) => res.json())
        .then((res: { available?: boolean; reason?: string }) => {
          if (controller.signal.aborted) return
          if (res.available) {
            setUsernameStatus('available')
            setUsernameNote('Username is available.')
          } else {
            setUsernameStatus('unavailable')
            setUsernameNote(res.reason || 'That username is already taken.')
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setUsernameStatus('idle')
            setUsernameNote('')
          }
        })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [username])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setError('')

    const cleanedName = fullName.trim().replace(/\s+/g, ' ')
    const cleanedUsername = username.trim()
    if (cleanedName.length < 2 || cleanedName.length > 60) {
      setError('Full name must be between 2 and 60 characters.')
      return
    }
    if (!USERNAME_RE.test(cleanedUsername)) {
      setError('Username must be 3–20 characters using letters, numbers, and underscores only.')
      return
    }
    if (usernameStatus === 'unavailable') {
      setError(usernameNote || 'Please choose a different username.')
      return
    }
    const age = calculateAgeYears(dob)
    if (age === null) {
      setError('Enter a valid date of birth in the past.')
      return
    }
    if (age < 13) {
      setError('You must be at least 13 years old to sign up for LEEP.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    if (!acceptedTerms) {
      setError('Please accept the terms to create your account.')
      return
    }

    setLoading(true)
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            full_name: cleanedName,
            username: cleanedUsername,
            date_of_birth: dob,
          },
        },
      })
      if (signUpError) {
        setError(signUpError.message)
        return
      }
      if (!data.session) {
        setVerificationSent(true)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create your account.')
    } finally {
      setLoading(false)
    }
  }

  async function continueWithGoogle() {
    if (!supabase) return
    setError('')
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (oauthError) setError(oauthError.message)
  }

  if (verificationSent) {
    return (
      <main className="auth-landing">
        <section className="auth-card auth-form-card">
          <BrandMark />
          <p className="eyebrow">VERIFY YOUR EMAIL</p>
          <h1>Check your email to verify your account</h1>
          <p className="page-description">
            We sent a verification link to <strong>{email.trim()}</strong>. Open that link to activate your Leep account, then log in.
          </p>
          <div className="auth-card-actions">
            <Link className="primary-link" to="/login">Go to log in</Link>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className="auth-landing">
      <section className="auth-card auth-form-card">
        <BrandMark />
        <p className="eyebrow">JOIN LEEP</p>
        <h1>Create your account</h1>
        <p className="page-description">Set up your profile and discover cinema tailored to your taste.</p>

        <button type="button" className="google-auth-button" onClick={() => void continueWithGoogle()}>
          Continue with Google
        </button>

        <div className="auth-divider"><span>or sign up with email</span></div>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            Full name
            <input
              type="text"
              required
              minLength={2}
              maxLength={60}
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder="Your full name"
            />
          </label>
          <label>
            Username
            <input
              type="text"
              required
              minLength={3}
              maxLength={20}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="letters, numbers, underscores"
            />
            {usernameNote && (
              <span className={`field-hint ${usernameStatus === 'available' ? 'is-ok' : usernameStatus === 'unavailable' ? 'is-error' : ''}`}>
                {usernameNote}
              </span>
            )}
          </label>
          <label>
            Date of birth
            <input
              type="date"
              required
              value={dob}
              onChange={(event) => setDob(event.target.value)}
            />
          </label>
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
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Minimum 8 characters"
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <span className="field-hint">{passwordStrengthHint(password)}</span>
          </label>
          <label>
            Confirm password
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Re-enter your password"
            />
          </label>

          <label className="filter-checkbox auth-terms">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(event) => setAcceptedTerms(event.target.checked)}
            />
            <span>I confirm I am at least 13 years old and agree to the LEEP terms of use.</span>
          </label>

          {error && <p className="error-message" role="alert">{error}</p>}

          <button type="submit" className="primary-link" disabled={loading}>
            {loading ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <p className="muted-copy" style={{ marginTop: 16 }}>
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </section>
    </main>
  )
}
