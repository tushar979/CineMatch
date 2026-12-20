import { useState, type FormEvent } from 'react'
import { useAppData } from '../api-context'
import { INDUSTRY_OPTIONS } from '../industries'
import type { UserProfile } from '../types'

export default function PreferencesPage() {
  const { profile, request, applyUserProfile } = useAppData()
  const [preferredIndustries, setPreferredIndustries] = useState<string[]>(
    () => profile?.profile?.preferred_industries || [],
  )
  const [defaultIndustry, setDefaultIndustry] = useState<string>(
    () => profile?.profile?.default_industry || 'All',
  )
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  function toggleIndustry(id: string) {
    setMessage('')
    setError('')
    setPreferredIndustries((current) => {
      const exists = current.includes(id)
      const next = exists ? current.filter((item) => item !== id) : [...current, id]
      if (!exists && defaultIndustry === 'All') {
        setDefaultIndustry(id)
      } else if (exists && defaultIndustry === id) {
        setDefaultIndustry(next[0] || 'All')
      }
      return next
    })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (preferredIndustries.length === 0) {
      setError('Select at least one preferred industry.')
      return
    }
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const response = await request<{ profile: UserProfile | null }>('/api/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          preferred_industries: preferredIndustries,
          default_industry: defaultIndustry,
        }),
      })
      if (response.profile) {
        applyUserProfile(response.profile)
      }
      setMessage('Industry preferences saved.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Preferences could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="content-page">
      <header className="page-heading">
        <p className="eyebrow">PREFERENCES</p>
        <h1>Preferred movie industries</h1>
        <p>Choose the industries you enjoy most and set your default film industry across devices.</p>
      </header>
      <form className="onboarding-card" style={{ width: 'min(100%, 760px)' }} onSubmit={save}>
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
        <div className="onboarding-form">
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
        </div>
        {error && <p className="error-message" role="alert">{error}</p>}
        {message && <p className="success-message" role="status">{message}</p>}
        <button className="primary-link" type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save preferences'}
        </button>
      </form>
    </section>
  )
}
