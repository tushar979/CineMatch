import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppData } from '../api-context'
import BrandMark from '../components/BrandMark'
import { INDUSTRY_OPTIONS, calculateAgeYears } from '../industries'
import { sanitizeAvatarUrl } from '../supabase'
import type { UserProfile } from '../types'

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/

export default function OnboardingPage() {
  const navigate = useNavigate()
  const { profile, session, request, applyUserProfile } = useAppData()
  const meta = (session?.user?.user_metadata || {}) as Record<string, unknown>
  const initialName = String(profile?.profile?.full_name || meta.full_name || meta.name || profile?.name || '').trim()
  const initialUsername = String(profile?.profile?.username || meta.username || '').trim()
  const initialDob = String(profile?.profile?.date_of_birth || meta.date_of_birth || '').trim()
  const hasCompleteIdentity = Boolean(
    initialName.length >= 2
    && USERNAME_RE.test(initialUsername)
    && (calculateAgeYears(initialDob) ?? 0) >= 13,
  )

  const [step, setStep] = useState<1 | 2>(hasCompleteIdentity ? 2 : 1)
  const [fullName, setFullName] = useState(initialName)
  const [username, setUsername] = useState(initialUsername)
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'unavailable'>('idle')
  const [usernameNote, setUsernameNote] = useState('')
  const [dob, setDob] = useState(initialDob)
  const [preferredIndustries, setPreferredIndustries] = useState<string[]>([])
  const [defaultIndustry, setDefaultIndustry] = useState<string>('All')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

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
    const timer = window.setTimeout(() => {
      request<{ available: boolean; valid: boolean; reason?: string }>(
        `/api/username-available?u=${encodeURIComponent(trimmed)}`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (controller.signal.aborted) return
          if (res.available) {
            setUsernameStatus('available')
            setUsernameNote('Username is available.')
          } else {
            setUsernameStatus('unavailable')
            setUsernameNote(res.reason || 'That username is already taken.')
          }
        })
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) {
            setUsernameStatus('unavailable')
            setUsernameNote(reason instanceof Error ? reason.message : 'Unable to verify username right now.')
          }
        })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [request, username])

  function continueToStepTwo(event: FormEvent) {
    event.preventDefault()
    setError('')
    const cleanedName = fullName.trim().replace(/\s+/g, ' ')
    const cleanedUsername = username.trim()
    if (cleanedName.length < 2 || cleanedName.length > 60) {
      setError('Full name must be between 2 and 60 characters.')
      return
    }
    if (!USERNAME_RE.test(cleanedUsername)) {
      setError('Username must be 3–20 characters using letters, numbers, or underscores.')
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
      setError('You must be at least 13 years old to create a LEEP profile.')
      return
    }
    setStep(2)
  }

  function toggleIndustry(id: string) {
    setError('')
    setPreferredIndustries((current) => {
      const exists = current.includes(id)
      const next = exists ? current.filter((item) => item !== id) : [...current, id]
      if (!exists && (defaultIndustry === 'All' || !next.includes(defaultIndustry))) {
        setDefaultIndustry(id)
      } else if (exists && defaultIndustry === id) {
        setDefaultIndustry(next[0] || 'All')
      }
      return next
    })
  }

  async function finishOnboarding(event: FormEvent) {
    event.preventDefault()
    if (preferredIndustries.length === 0) {
      setError('Select at least one movie industry you like.')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const avatarUrl = sanitizeAvatarUrl((meta.avatar_url as string | undefined) || (meta.picture as string | undefined) || profile?.avatar_url)
      const response = await request<{ profile: UserProfile }>('/api/profile', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName.trim().replace(/\s+/g, ' '),
          username: username.trim(),
          date_of_birth: dob,
          preferred_industries: preferredIndustries,
          default_industry: defaultIndustry,
          ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
        }),
      })
      applyUserProfile(response.profile)
      navigate('/', { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save your profile right now.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-landing">
      <section className="onboarding-card" aria-labelledby="onboarding-title">
        <div className="brand-lockup" style={{ marginBottom: 14 }}>
          <BrandMark />
          <span>Leep</span>
        </div>
        <p className="eyebrow">STEP {step} OF 2</p>
        {step === 1 ? (
          <>
            <h1 id="onboarding-title">Complete your LEEP profile</h1>
            <p className="page-description">Tell us a bit about yourself before exploring films.</p>
            <form className="onboarding-form" onSubmit={continueToStepTwo}>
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
                  placeholder="cinema_lover"
                />
                {usernameNote && (
                  <span
                    className={`field-hint${usernameStatus === 'available' ? ' is-valid' : usernameStatus === 'unavailable' ? ' is-error' : ''}`}
                    role="status"
                  >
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
                <span className="field-hint">Private and never shown publicly. You must be at least 13.</span>
              </label>
              <label>
                Email
                <input type="email" readOnly value={profile?.email || session?.user?.email || ''} placeholder="Email from your account" />
              </label>
              {error && <p className="error-message" role="alert">{error}</p>}
              <button className="primary-link" type="submit" disabled={usernameStatus === 'checking'}>
                Continue to industries
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 id="onboarding-title">Which movie industries do you like?</h1>
            <p className="page-description">Pick at least one industry and choose your default starting view.</p>
            <form className="onboarding-form" onSubmit={finishOnboarding}>
              <div className="industry-chip-grid" role="group" aria-label="Preferred movie industries">
                {INDUSTRY_OPTIONS.map((item) => {
                  const selected = preferredIndustries.includes(item.id)
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={`industry-chip${selected ? ' selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => toggleIndustry(item.id)}
                    >
                      <strong>{item.label}</strong>
                      <span>{item.subtitle}</span>
                    </button>
                  )
                })}
              </div>
              {preferredIndustries.length > 0 && (
                <label>
                  Default industry
                  <select value={defaultIndustry} onChange={(event) => setDefaultIndustry(event.target.value)}>
                    <option value="All">All</option>
                    {preferredIndustries.map((id) => {
                      const label = INDUSTRY_OPTIONS.find((opt) => opt.id === id)?.label || id
                      return <option key={id} value={id}>{label}</option>
                    })}
                  </select>
                </label>
              )}
              {error && <p className="error-message" role="alert">{error}</p>}
              <div className="default-industry-row">
                <button type="button" className="secondary-button" onClick={() => { setError(''); setStep(1) }}>
                  Back
                </button>
                <button className="primary-link" type="submit" disabled={submitting} style={{ marginTop: 0 }}>
                  {submitting ? 'Saving…' : 'Finish setup'}
                </button>
              </div>
            </form>
          </>
        )}
      </section>
    </main>
  )
}
