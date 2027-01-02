import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAppData } from '../api-context'
import BrandMark from '../components/BrandMark'
import Icon from '../components/Icon'
import LeepWrappedModal, { type WrappedData } from '../components/LeepWrappedModal'
import MovieCard from '../components/MovieCard'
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
  counts,
  editingIndustries,
  onEditIndustries,
  onFlipWrapped,
  onSelectTab,
}: {
  name: string
  username?: string
  email?: string | null
  role: string
  avatarUrl: string | null
  avatarFailed: boolean
  onAvatarError: () => void
  initials: string
  counts: { liked: number; watched: number; wishlist: number }
  editingIndustries: boolean
  onEditIndustries: () => void
  onFlipWrapped: () => void
  onSelectTab: (tab: ProfileTab) => void
}) {
  return (
    <div className="profile-card-face profile-card-front pf-card">
      {/* Cover banner */}
      <div className="pf-cover" aria-hidden="true">
        <div className="pf-cover-pattern" />
      </div>

      {/* Centered overlapping avatar */}
      <div className="pf-avatar-wrap">
        <div className="pf-avatar-ring">
          {avatarUrl && !avatarFailed ? (
            <img
              className="pf-avatar-img"
              src={avatarUrl}
              alt={`${name} profile photo`}
              width={88}
              height={88}
              referrerPolicy="no-referrer"
              onError={onAvatarError}
            />
          ) : (
            <span className="pf-avatar-fallback" aria-hidden="true">{initials}</span>
          )}
        </div>
      </div>

      {/* Identity (each item shown ONCE) */}
      <div className="pf-identity">
        <div className="pf-name-row">
          <h1 className="pf-name">{name}</h1>
          <span className="pf-role-pill">{role === 'admin' ? 'ADMIN' : 'MEMBER'}</span>
        </div>
        {username && <p className="pf-username">@{username}</p>}
        {email && <p className="pf-email" title={email}>{email}</p>}
      </div>

      {/* Two equal action buttons */}
      <div className="pf-action-row">
        <button
          type="button"
          className="pf-btn pf-btn-primary"
          onClick={onFlipWrapped}
          aria-label="Open Leep Wrapped"
        >
          <Icon name="sparkles" size={18} />
          <span>Wrapped</span>
        </button>
        <button
          type="button"
          className="pf-btn pf-btn-secondary"
          onClick={onEditIndustries}
          aria-expanded={editingIndustries}
        >
          <Icon name="sliders" size={17} />
          <span>{editingIndustries ? 'Close editor' : 'Edit industries'}</span>
        </button>
      </div>

      {/* Interactive 3-card stats row */}
      <div className="pf-stats-row" role="group" aria-label="Library stats">
        <button type="button" className="pf-stat-card" onClick={() => onSelectTab('liked')}>
          <strong>{counts.liked}</strong>
          <span>Liked</span>
        </button>
        <button type="button" className="pf-stat-card" onClick={() => onSelectTab('watched')}>
          <strong>{counts.watched}</strong>
          <span>Watched</span>
        </button>
        <button type="button" className="pf-stat-card" onClick={() => onSelectTab('wishlist')}>
          <strong>{counts.wishlist}</strong>
          <span>Wishlist</span>
        </button>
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
  const topPerson = wrappedData?.favourite_actor || wrappedData?.favourite_director || null
  const topPersonLabel = wrappedData?.favourite_actor ? 'TOP ACTOR' : 'TOP DIRECTOR'

  return (
    <div className="profile-card-face profile-card-back pwb-card">
      <div className="pwb-film-edges" aria-hidden="true" />
      <div className="pwb-top-row">
        <div className="pwb-brand">
          <BrandMark />
          <span className="wrapped-arcade-label pwb-arcade">LEEP WRAPPED</span>
        </div>
        <button
          type="button"
          className="pwb-back-btn"
          onClick={onFlipBack}
          aria-label="Flip card back to your profile details"
        >
          View profile card
        </button>
      </div>

      <div className="pwb-body">
        {wrappedLoading ? (
          <div className="pwb-loading" aria-label="Loading your Wrapped stats">
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
          </div>
        ) : wrappedError ? (
          <p className="error-message" role="alert">{wrappedError}</p>
        ) : wrappedData && !wrappedData.unlocked ? (
          <div className="pwb-locked">
            <h2 className="pwb-title">{name}&apos;s Year in Film</h2>
            <p className="pwb-subtitle">
              {wrappedData.message || 'Like or watch a few movies to unlock your Wrapped.'}
            </p>
          </div>
        ) : wrappedData ? (
          <>
            <div className="pwb-hero-row">
              <div className="pwb-hero-copy">
                <h2 className="pwb-title">{name}&apos;s Year in Film</h2>
                <p className="pwb-subtitle">
                  Built from {wrappedData.unique_count} {wrappedData.unique_count === 1 ? 'movie' : 'movies'} you watched and liked
                </p>
              </div>
              {topPerson && (
                <div className="pwb-top-person">
                  <div className="pwb-person-ring">
                    {topPerson.photo ? (
                      <img src={topPerson.photo} alt={topPerson.name} referrerPolicy="no-referrer" />
                    ) : (
                      <span>{topPerson.name.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>
                  <span className="pwb-person-label">{topPersonLabel}</span>
                  <strong className="pwb-person-name">{topPerson.name}</strong>
                </div>
              )}
            </div>

            <div className="pwb-stats-grid">
              <div className="pwb-stat-tile">
                <span className="pwb-tile-label"><Icon name="flame" size={12} /> TOP GENRE</span>
                <strong className="pwb-tile-value">{wrappedData.top_genre?.name || 'Mixed'}</strong>
              </div>
              <div className="pwb-stat-tile">
                <span className="pwb-tile-label"><Icon name="star" size={12} /> MOVIES</span>
                <strong className="pwb-tile-value pwb-num">{wrappedData.unique_count}</strong>
              </div>
              {wrappedData.total_watch_time && (
                <div className="pwb-stat-tile">
                  <span className="pwb-tile-label"><Icon name="calendar" size={12} /> WATCH TIME</span>
                  <strong className="pwb-tile-value pwb-num">{wrappedData.total_watch_time.formatted}</strong>
                  {wrappedData.total_watch_time.days_text && (
                    <small className="pwb-tile-sub">{wrappedData.total_watch_time.days_text}</small>
                  )}
                </div>
              )}
              {wrappedData.favourite_director && (
                <div className="pwb-stat-tile">
                  <span className="pwb-tile-label"><Icon name="gem" size={12} /> TOP DIRECTOR</span>
                  <strong className="pwb-tile-value">{wrappedData.favourite_director.name}</strong>
                </div>
              )}
            </div>

            <div className="pwb-cta-row">
              <button type="button" className="pwb-open-btn" onClick={onOpenWrapped}>
                <Icon name="sparkles" size={18} />
                <span>Open my Wrapped</span>
              </button>
            </div>
          </>
        ) : (
          <p className="pwb-subtitle">Preparing your Leep Wrapped…</p>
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
  const [prefsOpen, setPrefsOpen] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  ))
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

  const savedDefaultIndustry = profile?.profile?.default_industry || 'All'
  const savedPreferredIndustries = profile?.profile?.preferred_industries || []
  const tabOrder: ProfileTab[] = ['wishlist', 'liked', 'watched']
  const activeTabIndex = tabOrder.indexOf(activeTab)

  const handleSelectStatTab = (tab: ProfileTab) => {
    setActiveTab(tab)
    const section = document.getElementById('profile-library-section')
    section?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <section className="account-page content-page pf-page">
      <header className="pf-page-header">
        <p className="eyebrow pf-eyebrow">YOUR LEEP PROFILE</p>
        {profileReconnecting && (
          <p className="muted-copy pf-reconnecting" role="status">Reconnecting...</p>
        )}
      </header>

      <div className={`profile-card-scene pf-card-scene${flipped ? ' is-flipped' : ''}`}>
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
            counts={{
              liked: Object.keys(library.liked).length,
              watched: Object.keys(library.watched).length,
              wishlist: Object.keys(library.reminders).length,
            }}
            editingIndustries={editingIndustries}
            onEditIndustries={() => {
              setPreferredIndustries(savedPreferredIndustries)
              setDefaultIndustry(savedDefaultIndustry)
              setPrefsOpen(true)
              setEditingIndustries((open) => !open)
            }}
            onFlipWrapped={() => setFlipped(true)}
            onSelectTab={handleSelectStatTab}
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

      {/* Collapsible Preferences section */}
      <section className="pf-prefs-card" aria-label="Preferences">
        <button
          type="button"
          className="pf-prefs-toggle"
          aria-expanded={prefsOpen}
          onClick={() => setPrefsOpen((open) => !open)}
        >
          <span className="pf-prefs-heading">
            <Icon name="sliders" size={17} />
            <span>Preferences</span>
          </span>
          <Icon name="chevron-down" size={18} className={`pf-chevron${prefsOpen ? ' is-open' : ''}`} />
        </button>

        {prefsOpen && (
          <div className="pf-prefs-body">
            <div className="pf-pref-block">
              <span className="pf-field-label">Default industry</span>
              <span className="pf-industry-chip is-default">
                {savedDefaultIndustry === 'All' && savedPreferredIndustries.length > 0 ? 'All preferred' : savedDefaultIndustry}
              </span>
            </div>

            <div className="pf-pref-block">
              <span className="pf-field-label">Preferred industries</span>
              {savedPreferredIndustries.length > 0 ? (
                <div className="pf-chip-row">
                  {savedPreferredIndustries.map((item) => {
                    const isDefault = item === savedDefaultIndustry
                    return (
                      <span key={item} className={`pf-industry-chip${isDefault ? ' is-starred' : ''}`}>
                        {isDefault && <Icon name="star" size={12} />}
                        <span>{item}</span>
                      </span>
                    )
                  })}
                </div>
              ) : (
                <p className="muted-copy pf-empty-note">No industries selected yet.</p>
              )}
            </div>

            <div className="pf-prefs-actions">
              <button
                type="button"
                className="secondary-button pf-edit-btn"
                onClick={() => {
                  setPreferredIndustries(savedPreferredIndustries)
                  setDefaultIndustry(savedDefaultIndustry)
                  setEditingIndustries((open) => !open)
                }}
              >
                {editingIndustries ? 'Close industries editor' : 'Edit industries'}
              </button>
              {canChangePassword && (
                <Link className="pf-password-link" to="/reset-password">Change password</Link>
              )}
            </div>
          </div>
        )}
      </section>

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

      <section id="profile-library-section" className="profile-library-section pf-library-section" aria-label="Your saved movie lists">
        <div className="pf-segmented-tabs" role="tablist" aria-label="Saved movie collections">
          <span
            className="pf-tab-indicator"
            aria-hidden="true"
            style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
          />
          {tabOrder.map((tabKey) => {
            const count = Object.keys(library[tabMeta[tabKey].collection]).length
            const selected = activeTab === tabKey
            return (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`pf-segmented-tab${selected ? ' is-active' : ''}`}
                onClick={() => setActiveTab(tabKey)}
              >
                <span className="pf-tab-label">{tabMeta[tabKey].label}</span>
                <span className="pf-tab-count">{count}</span>
              </button>
            )
          })}
        </div>

        {tabMovies.length === 0 ? (
          <p className="empty-state" role="status">{currentTab.empty}</p>
        ) : (
          <div className="movie-grid pf-movie-grid">
            {tabMovies.map((movie) => (
              <MovieCard
                key={movie.id}
                movie={movie}
                onOpen={openMovie}
                footerAction={(
                  <button
                    type="button"
                    className="pf-remove-btn"
                    onClick={() => toggleLibrary(currentTab.collection, movie)}
                  >
                    Remove
                  </button>
                )}
              />
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
