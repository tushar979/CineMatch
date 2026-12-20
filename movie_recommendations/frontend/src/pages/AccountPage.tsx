import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAppData } from '../api-context'
import { INDUSTRY_OPTIONS } from '../industries'
import { getInitials, sanitizeAvatarUrl } from '../supabase'
import type { Library, UserProfile } from '../types'

type ProfileTab = 'wishlist' | 'liked' | 'watched'

export default function AccountPage() {
  const { profile, library, toggleLibrary, openMovie, syncError, request, applyUserProfile, signOut } = useAppData()
  const [activeTab, setActiveTab] = useState<ProfileTab>('wishlist')
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [editingIndustries, setEditingIndustries] = useState(false)
  const [preferredIndustries, setPreferredIndustries] = useState<string[]>(
    () => profile?.profile?.preferred_industries || [],
  )
  const [defaultIndustry, setDefaultIndustry] = useState<string>(
    () => profile?.profile?.default_industry || 'All',
  )
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [prefMessage, setPrefMessage] = useState('')
  const [prefError, setPrefError] = useState('')

  const name = profile?.profile?.full_name || profile?.name || profile?.email || 'Leep member'
  const username = profile?.profile?.username
  const avatarUrl = !avatarFailed ? sanitizeAvatarUrl(profile?.avatar_url || profile?.profile?.avatar_url) : null
  const initials = getInitials(name, profile?.email)

  const tabMeta: Record<ProfileTab, { label: string; collection: keyof Library; empty: string }> = {
    wishlist: {
      label: 'Wishlist',
      collection: 'reminders',
      empty: 'No movies in your wishlist yet. Tap the bookmark icon on any movie card to save it here.',
    },
    liked: {
      label: 'Liked',
      collection: 'liked',
      empty: 'No liked movies yet. Tap the heart icon on any movie card to save it here.',
    },
    watched: {
      label: 'Watched',
      collection: 'watched',
      empty: 'No watched movies yet. Mark a movie as watched from its details page.',
    },
  }

  const currentTab = tabMeta[activeTab]
  const tabMovies = Object.values(library[currentTab.collection])

  function toggleIndustry(id: string) {
    setPrefMessage('')
    setPrefError('')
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

  async function saveIndustries() {
    if (preferredIndustries.length === 0) {
      setPrefError('Select at least one preferred industry.')
      return
    }
    setSavingPrefs(true)
    setPrefError('')
    setPrefMessage('')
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
      setPrefMessage('Industries updated.')
      setEditingIndustries(false)
    } catch (reason) {
      setPrefError(reason instanceof Error ? reason.message : 'Unable to save industries.')
    } finally {
      setSavingPrefs(false)
    }
  }

  return (
    <section className="account-page content-page">
      <p className="eyebrow">YOUR LEEP PROFILE</p>
      <div className="profile-hero-row">
        {avatarUrl ? (
          <img
            className="account-avatar-img large-avatar"
            src={avatarUrl}
            alt={`${name} profile photo`}
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <span className="account-avatar large-avatar" aria-hidden="true">{initials}</span>
        )}
        <div>
          <h1>{name}</h1>
          <p className="page-description">
            {username ? `@${username} · ` : ''}
            <span>{profile?.email || 'Signed in with your Leep account.'}</span>
          </p>
        </div>
      </div>

      <div className="account-panel">
        <div className="profile-info-grid">
          <div>
            <span className="profile-field-label">Email (read-only)</span>
            <strong>{profile?.email || 'Unavailable'}</strong>
          </div>
          <div>
            <span className="profile-field-label">Role</span>
            <strong>{profile?.role === 'admin' ? 'Administrator' : 'Member'}</strong>
          </div>
          <div>
            <span className="profile-field-label">Default industry</span>
            <strong>{profile?.profile?.default_industry || 'All'}</strong>
          </div>
          <div>
            <span className="profile-field-label">Preferred industries</span>
            <strong>{profile?.profile?.preferred_industries?.join(', ') || 'None selected'}</strong>
          </div>
        </div>

        <div className="auth-card-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setPreferredIndustries(profile?.profile?.preferred_industries || [])
              setDefaultIndustry(profile?.profile?.default_industry || 'All')
              setEditingIndustries((open) => !open)
            }}
          >
            {editingIndustries ? 'Close industries editor' : 'Edit industries'}
          </button>
          <Link className="secondary-button" to="/reset-password">Change password</Link>
          <button className="primary-link" type="button" onClick={() => void signOut()}>Log out</button>
        </div>

        {prefMessage && <p className="success-message" role="status">{prefMessage}</p>}
        {syncError && <p className="error-message">{syncError}</p>}

        {editingIndustries && (
          <div className="profile-industries-editor">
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
            <label className="profile-default-select">
              Default industry
              <select value={defaultIndustry} onChange={(event) => setDefaultIndustry(event.target.value)}>
                <option value="All">All</option>
                {preferredIndustries.map((id) => (
                  <option key={id} value={id}>{id}</option>
                ))}
              </select>
            </label>
            {prefError && <p className="error-message" role="alert">{prefError}</p>}
            <button type="button" className="primary-link" disabled={savingPrefs} onClick={() => void saveIndustries()}>
              {savingPrefs ? 'Saving…' : 'Save industries'}
            </button>
          </div>
        )}
      </div>

      <section className="profile-library-section" aria-label="Your saved movie lists">
        <div className="profile-tabs" role="tablist" aria-label="Saved movie collections">
          {(['wishlist', 'liked', 'watched'] as ProfileTab[]).map((tabKey) => {
            const count = Object.keys(library[tabMeta[tabKey].collection]).length
            const selected = activeTab === tabKey
            return (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`profile-tab${selected ? ' active' : ''}`}
                onClick={() => setActiveTab(tabKey)}
              >
                {tabMeta[tabKey].label} ({count})
              </button>
            )
          })}
        </div>

        {tabMovies.length === 0 ? (
          <p className="empty-state" role="status">{currentTab.empty}</p>
        ) : (
          <div className="movie-grid">
            {tabMovies.map((movie) => (
              <article className="movie-card" key={movie.id}>
                <button
                  className="movie-poster-button"
                  type="button"
                  onClick={() => openMovie(movie)}
                  aria-label={`Open ${movie.title} details`}
                >
                  <div className="poster-frame is-loaded">
                    {movie.poster ? (
                      <img className="movie-poster" src={movie.poster} alt={movie.title} loading="lazy" width="342" height="513" />
                    ) : (
                      <div className="poster-frame poster-failed"><span>Poster unavailable</span></div>
                    )}
                  </div>
                </button>
                <div className="movie-card-copy">
                  <button className="movie-title-button" type="button" onClick={() => openMovie(movie)}>{movie.title}</button>
                  <p className="movie-meta">{movie.year || 'Year unknown'}</p>
                  <button
                    type="button"
                    className="profile-remove-button"
                    onClick={() => toggleLibrary(currentTab.collection, movie)}
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
