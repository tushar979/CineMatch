import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAppData } from '../api-context'
import BrandMark from '../components/BrandMark'
import Icon from '../components/Icon'
import LeepWrappedModal, { type WrappedData } from '../components/LeepWrappedModal'
import { usePageMeta } from '../hooks/usePageMeta'
import { INDUSTRY_OPTIONS } from '../industries'
import { getInitials, sanitizeAvatarUrl } from '../supabase'
import type { Library, UserProfile } from '../types'

type ProfileTab = 'wishlist' | 'liked' | 'watched'

const wrappedCache = new Map<string, WrappedData>()

function ProfileCardFront({
  name,
  username,
  email,
  role,
  avatarUrl,
  avatarFailed,
  onAvatarError,
  initials,
  defaultIndustry,
  preferredIndustries,
  counts,
  editingIndustries,
  onEditIndustries,
  canChangePassword,
  onFlipWrapped,
}: {
  name: string
  username?: string
  email?: string | null
  role: string
  avatarUrl: string | null
  avatarFailed: boolean
  onAvatarError: () => void
  initials: string
  defaultIndustry: string
  preferredIndustries: string[]
  counts: { liked: number; watched: number; wishlist: number }
  editingIndustries: boolean
  onEditIndustries: () => void
  canChangePassword: boolean
  onFlipWrapped: () => void
}) {
  return (
    <div className="profile-card-face profile-card-front">
      <div className="profile-card-header">
        <div className="profile-avatar-ring">
          {avatarUrl && !avatarFailed ? (
            <img
              className="account-avatar-img large-avatar"
              src={avatarUrl}
              alt={`${name} profile photo`}
              referrerPolicy="no-referrer"
              onError={onAvatarError}
            />
          ) : (
            <span className="account-avatar large-avatar" aria-hidden="true">{initials}</span>
          )}
        </div>
        <div className="profile-identity-copy">
          <div className="profile-name-row">
            <h2>{name}</h2>
            <span className="profile-role-badge">{role === 'admin' ? 'Administrator' : 'Member'}</span>
          </div>
          <p className="profile-email-line">
            {username ? `@${username} · ` : ''}
            <span>{email || 'Signed in with your Leep account.'}</span>
          </p>
        </div>
        <button
          type="button"
          className="profile-wrapped-flip-btn"
          onClick={onFlipWrapped}
          aria-label="Flip card to view Leep Wrapped"
        >
          <Icon name="sparkles" size={16} />
          <span>Wrapped</span>
        </button>
      </div>

      <div className="profile-stats-row" aria-label="Library stats">
        <div className="profile-stat-pill">
          <strong>{counts.liked}</strong>
          <span>Liked</span>
        </div>
        <div className="profile-stat-pill">
          <strong>{counts.watched}</strong>
          <span>Watched</span>
        </div>
        <div className="profile-stat-pill">
          <strong>{counts.wishlist}</strong>
          <span>Wishlist</span>
        </div>
      </div>

      <div className="profile-info-grid">
        <div className="profile-detail-block">
          <span className="profile-field-label">Email</span>
          <strong className="profile-detail-value">{email || 'Unavailable'}</strong>
        </div>
        <div className="profile-detail-block">
          <span className="profile-field-label">Default industry</span>
          <div className="profile-chip-row">
            <span className="profile-industry-chip is-default">
              {defaultIndustry === 'All' && preferredIndustries.length > 0 ? 'All preferred' : defaultIndustry}
            </span>
          </div>
        </div>
        <div className="profile-detail-block profile-detail-span">
          <span className="profile-field-label">Preferred industries</span>
          {preferredIndustries.length > 0 ? (
            <div className="profile-chip-row">
              {preferredIndustries.map((item) => (
                <span key={item} className="profile-industry-chip">{item}</span>
              ))}
            </div>
          ) : (
            <div className="profile-empty-industries">
              <span>No industries selected yet</span>
            </div>
          )}
          <button type="button" className="secondary-button profile-edit-industries-button" onClick={onEditIndustries}>
            {editingIndustries ? 'Close industries editor' : 'Edit industries'}
          </button>
        </div>
      </div>

      <div className="profile-card-actions">
        {canChangePassword && (
          <Link className="secondary-button" to="/reset-password">Change password</Link>
        )}
      </div>
    </div>
  )
}

function ProfileCardBack({
  name,
  wrappedLoading,
  wrappedError,
  wrappedData,
  onFlipBack,
  onOpenWrapped,
}: {
  name: string
  wrappedLoading: boolean
  wrappedError: string
  wrappedData: WrappedData | null
  onFlipBack: () => void
  onOpenWrapped: () => void
}) {
  return (
    <div className="profile-card-face profile-card-back">
      <div className="profile-back-top">
        <div className="profile-back-brand">
          <BrandMark />
          <span className="wrapped-arcade-label">LEEP WRAPPED</span>
        </div>
        <button type="button" className="quiet-outline-button" onClick={onFlipBack} aria-label="Flip card back to your profile details">
          View profile card
        </button>
      </div>

      <div className="profile-back-body">
        <h2>{name}&apos;s Year in Film</h2>
        {wrappedLoading ? (
          <div className="wrapped-back-skeleton" aria-label="Loading your Wrapped stats">
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
          </div>
        ) : wrappedError ? (
          <p className="error-message" role="alert">{wrappedError}</p>
        ) : wrappedData && !wrappedData.unlocked ? (
          <p className="muted-copy">
            {wrappedData.message || 'Like or watch a few movies to unlock your Wrapped.'}
          </p>
        ) : wrappedData ? (
          <>
            <div className="wrapped-back-preview">
              <div className="wrapped-preview-chip">
                <span>Top Genre</span>
                <strong>{wrappedData.top_genre?.name || 'Mixed'}</strong>
              </div>
              <div className="wrapped-preview-chip">
                <span>Movies</span>
                <strong>{wrappedData.unique_count}</strong>
              </div>
              <div className="wrapped-preview-chip">
                <span>Watch Time</span>
                <strong>{wrappedData.total_watch_time?.formatted || '—'}</strong>
              </div>
              {wrappedData.favourite_actor && (
                <div className="wrapped-preview-chip">
                  <span>Top Actor</span>
                  <div className="wrapped-preview-actor-row">
                    <div className="wrapped-preview-actor" aria-hidden="true">
                      {wrappedData.favourite_actor.photo ? (
                        <img
                          src={wrappedData.favourite_actor.photo}
                          alt=""
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span>{wrappedData.favourite_actor.name.slice(0, 2).toUpperCase()}</span>
                      )}
                    </div>
                    <strong>{wrappedData.favourite_actor.name}</strong>
                  </div>
                </div>
              )}
            </div>
            <button type="button" className="primary-link wrapped-open-btn" onClick={onOpenWrapped}>
              Open my Wrapped
            </button>
          </>
        ) : (
          <p className="muted-copy">Preparing your Leep Wrapped…</p>
        )}
      </div>
    </div>
  )
}

export default function AccountPage() {
  const { profile, profileReconnecting, session, library, toggleLibrary, openMovie, syncError, request, applyUserProfile } = useAppData()
  const [activeTab, setActiveTab] = useState<ProfileTab>('wishlist')
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [wrappedOpen, setWrappedOpen] = useState(false)
  const [wrappedData, setWrappedData] = useState<WrappedData | null>(null)
  const [wrappedLoading, setWrappedLoading] = useState(false)
  const [wrappedError, setWrappedError] = useState('')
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

  const sessionName = (session?.user?.user_metadata?.full_name as string | undefined)
    || (session?.user?.user_metadata?.name as string | undefined)
  const resolvedEmail = profile?.email || session?.user?.email || ''
  const name = profile?.profile?.full_name || profile?.name || sessionName || resolvedEmail || 'Leep member'
  usePageMeta({
    title: 'Your Profile — Leep',
    description: 'Manage your Leep movie library, liked films, watchlist, and Leep Wrapped summary.',
    canonicalPath: '/account',
  })
  const username = profile?.profile?.username
  const sessionAvatar = (session?.user?.user_metadata?.avatar_url as string | undefined)
    || (session?.user?.user_metadata?.picture as string | undefined)
  const avatarUrl = !avatarFailed ? sanitizeAvatarUrl(profile?.avatar_url || profile?.profile?.avatar_url || sessionAvatar) : null
  const initials = getInitials(name, resolvedEmail)
  const isGoogleUser = session?.user?.app_metadata?.provider === 'google'
  const canChangePassword = profile?.can_change_password !== false && !isGoogleUser

  const wrappedCacheKey = useMemo(() => {
    const uid = profile?.id || session?.user?.id || 'guest'
    const likedIds = Object.keys(library.liked).sort().join(',')
    const watchedIds = Object.keys(library.watched).sort().join(',')
    const wishIds = Object.keys(library.reminders).sort().join(',')
    return `${uid}|${likedIds}|${watchedIds}|${wishIds}`
  }, [library.liked, library.reminders, library.watched, profile?.id, session?.user?.id])

  useEffect(() => {
    if (!flipped) return
    const cached = wrappedCache.get(wrappedCacheKey)
    if (cached) {
      setWrappedData(cached)
      setWrappedError('')
      setWrappedLoading(false)
      return
    }
    let active = true
    setWrappedLoading(true)
    setWrappedError('')
    request<WrappedData>('/api/me/wrapped')
      .then((res) => {
        if (!active) return
        wrappedCache.set(wrappedCacheKey, res)
        setWrappedData(res)
      })
      .catch((reason: unknown) => {
        if (!active) return
        setWrappedError(reason instanceof Error ? reason.message : 'Unable to load Leep Wrapped right now.')
      })
      .finally(() => {
        if (active) setWrappedLoading(false)
      })
    return () => { active = false }
  }, [flipped, request, wrappedCacheKey])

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
      <header className="page-heading">
        <p className="eyebrow">YOUR LEEP PROFILE</p>
        <h1>{name}</h1>
        <p>Manage your details, preferences, and saved movie lists.</p>
        {profileReconnecting && (
          <p className="muted-copy" role="status">Reconnecting...</p>
        )}
      </header>

      <div className={`profile-card-scene${flipped ? ' is-flipped' : ''}`}>
        <div className="profile-card-inner">
          <ProfileCardFront
            name={name}
            username={username}
            email={resolvedEmail || undefined}
            role={profile?.role || 'user'}
            avatarUrl={avatarUrl}
            avatarFailed={avatarFailed}
            onAvatarError={() => setAvatarFailed(true)}
            initials={initials}
            defaultIndustry={profile?.profile?.default_industry || 'All'}
            preferredIndustries={profile?.profile?.preferred_industries || []}
            counts={{
              liked: Object.keys(library.liked).length,
              watched: Object.keys(library.watched).length,
              wishlist: Object.keys(library.reminders).length,
            }}
            editingIndustries={editingIndustries}
            onEditIndustries={() => {
              setPreferredIndustries(profile?.profile?.preferred_industries || [])
              setDefaultIndustry(profile?.profile?.default_industry || 'All')
              setEditingIndustries((open) => !open)
            }}
            canChangePassword={canChangePassword}
            onFlipWrapped={() => setFlipped(true)}
          />
          <ProfileCardBack
            name={name}
            wrappedLoading={wrappedLoading}
            wrappedError={wrappedError}
            wrappedData={wrappedData}
            onFlipBack={() => setFlipped(false)}
            onOpenWrapped={() => setWrappedOpen(true)}
          />
        </div>
      </div>

      {wrappedOpen && wrappedData && wrappedData.unlocked && (
        <LeepWrappedModal
          data={wrappedData}
          userName={name}
          avatarUrl={avatarUrl}
          initials={initials}
          onClose={() => setWrappedOpen(false)}
        />
      )}

      {prefMessage && <p className="success-message" role="status">{prefMessage}</p>}
      {syncError && <p className="error-message">{syncError}</p>}

      {editingIndustries && (
        <div className="account-panel profile-industries-editor">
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
              <option value="All">All preferred</option>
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
                  className="movie-card-trigger"
                  type="button"
                  onClick={() => openMovie(movie)}
                  aria-label={`Open ${movie.title} details`}
                >
                  <div className="poster-frame is-loaded">
                    {movie.poster ? (
                      <img
                        key={movie.poster}
                        className="movie-poster"
                        src={movie.poster}
                        alt={movie.year ? `Poster for ${movie.title} (${movie.year})` : `Poster for ${movie.title}`}
                        loading="lazy"
                        decoding="async"
                        width="342"
                        height="513"
                      />
                    ) : (
                      <div className="poster-frame poster-failed"><span>Poster unavailable</span></div>
                    )}
                  </div>
                  <div className="movie-card-copy">
                    <span className="movie-title-text">{movie.title}</span>
                    <p className="movie-meta">{movie.year || 'Year unknown'}</p>
                  </div>
                </button>
                <div className="movie-card-upcoming-action">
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
