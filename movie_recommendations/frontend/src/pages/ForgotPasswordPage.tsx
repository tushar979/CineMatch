import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import BrandMark from '../components/BrandMark'
import { supabase } from '../supabase'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setError('')
    setMessage('')
    setLoading(true)
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (resetError) {
        setError(resetError.message)
        return
      }
      setMessage('Check your email for a password reset link.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to send reset email.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="auth-landing">
      <section className="auth-card auth-form-card">
        <BrandMark />
        <p className="eyebrow">ACCOUNT RECOVERY</p>
        <h1>Forgot password</h1>
        <p className="page-description">Enter your email address and we will send you a link to reset your password.</p>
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
          {error && <p className="error-message" role="alert">{error}</p>}
          {message && <p className="success-message" role="status">{message}</p>}
          <button type="submit" className="primary-link" disabled={loading}>
            {loading ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
        <p className="muted-copy" style={{ marginTop: 16 }}>
          <Link to="/login">Back to log in</Link>
        </p>
      </section>
    </main>
  )
}
