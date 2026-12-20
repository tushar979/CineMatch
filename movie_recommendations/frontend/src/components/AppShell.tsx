import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAppData } from '../api-context'
import { useRubberBandScroll } from '../hooks/useRubberBandScroll'
import { getInitials, sanitizeAvatarUrl } from '../supabase'
import BrandMark from './BrandMark'
import BugReportDialog from './BugReportDialog'
import Icon, { type IconName } from './Icon'
import type { Profile } from '../types'

type Theme = 'dark' | 'light'

const capsuleLinks: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/trending', label: 'Trending', icon: 'flame' },
  { to: '/for-you', label: 'For You', icon: 'sparkles' },
  { to: '/by-actor', label: 'By Actor', icon: 'user' },
  { to: '/by-description', label: 'By Description', icon: 'search' },
]

const moreLinks: { to: string; label: string; icon: IconName }[] = [
  { to: '/upcoming', label: 'Upcoming', icon: 'calendar' },
  { to: '/liked-movies', label: 'Liked Movies', icon: 'heart' },
  { to: '/editors-choice', label: "Editor's Choice", icon: 'star' },
  { to: '/hidden-gems', label: 'Hidden Gems', icon: 'gem' },
  { to: '/collection', label: 'Cinematic Vault', icon: 'archive' },
]

function NavigationLink({
  to,
  label,
  icon,
  end,
  onNavigate,
}: {
  to: string
  label: string
  icon?: IconName
  end?: boolean
  onNavigate?: (to: string) => void
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={() => onNavigate?.(to)}
      className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
    >
      {icon && <span className="nav-icon"><Icon name={icon} /></span>}
      <span>{label}</span>
    </NavLink>
  )
}

function CapsuleNavigation({ onActiveClick }: { onActiveClick: () => void }) {
  const { pathname } = useLocation()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const [indicator, setIndicator] = useState({ x: 0, width: 0, visible: false })
  const [switching, setSwitching] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const isMoreActive = moreLinks.some((item) => item.to === pathname)

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setMoreOpen(false)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [])

  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const active = nav.querySelector<HTMLElement>('[aria-current="page"], .more-toggle.active')
    if (!active) {
      setIndicator((current) => ({ ...current, visible: false }))
      return
    }

    const measure = () => setIndicator({
      x: active.offsetLeft,
      width: active.offsetWidth,
      visible: true,
    })
    measure()
    const changed = previousPath.current !== pathname
    previousPath.current = pathname
    let timer: number | undefined
    if (changed) {
      setSwitching(true)
      timer = window.setTimeout(() => setSwitching(false), 440)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    return () => {
      observer.disconnect()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [pathname])

  return (
    <div className="capsule-wrapper" ref={wrapperRef}>
      <nav className={`capsule-nav${switching ? ' is-switching' : ''}`} aria-label="Primary navigation" ref={navRef}>
        <span
          className="capsule-indicator"
          aria-hidden="true"
          style={{
            left: `${indicator.x}px`,
            width: `${indicator.width}px`,
            opacity: indicator.visible ? 1 : 0,
          }}
        />
        {capsuleLinks.map((item) => (
          <NavigationLink
            key={item.to}
            {...item}
            onNavigate={(to) => {
              setMoreOpen(false)
              if (pathname === to) onActiveClick()
            }}
          />
        ))}
        <button
          type="button"
          className={`nav-link more-toggle${isMoreActive ? ' active' : ''}`}
          aria-expanded={moreOpen}
          aria-haspopup="menu"
          onClick={() => setMoreOpen((open) => !open)}
        >
          <span>More</span>
          <Icon name="chevron-down" size={15} />
        </button>
      </nav>
      {moreOpen && (
        <div className="dropdown-menu more-menu" role="menu" aria-label="More pages">
          {moreLinks.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              role="menuitem"
              onClick={() => {
                setMoreOpen(false)
                if (pathname === item.to) onActiveClick()
              }}
              className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

const mobileNavLinks: { to: string; label: string; ariaLabel?: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/trending', label: 'Trending', icon: 'flame' },
  { to: '/for-you', label: 'For You', icon: 'sparkles' },
  { to: '/by-actor', label: 'By Actor', icon: 'user' },
  { to: '/by-description', label: 'By Desc', ariaLabel: 'By Description', icon: 'search' },
]

function MobileBottomNavigation({ onActiveClick }: { onActiveClick: () => void }) {
  const { pathname } = useLocation()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const [indicator, setIndicator] = useState({ x: 0, width: 0, visible: false })
  const [switching, setSwitching] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const isMoreActive = moreLinks.some((item) => item.to === pathname)

  useEffect(() => {
    setMoreOpen(false)
  }, [pathname])

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setMoreOpen(false)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [])

  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const active = nav.querySelector<HTMLElement>('[aria-current="page"], .mobile-more-toggle.active')
    if (!active) {
      setIndicator((current) => ({ ...current, visible: false }))
      return
    }
    const measure = () => setIndicator({
      x: active.offsetLeft,
      width: active.offsetWidth,
      visible: true,
    })
    measure()
    const changed = previousPath.current !== pathname
    previousPath.current = pathname
    let timer: number | undefined
    if (changed) {
      setSwitching(true)
      timer = window.setTimeout(() => setSwitching(false), 420)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    return () => {
      observer.disconnect()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [pathname])

  return (
    <div className="mobile-bottom-nav-wrapper" ref={wrapperRef}>
      {moreOpen && (
        <div className="dropdown-menu mobile-more-menu" role="menu" aria-label="More pages">
          {moreLinks.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              role="menuitem"
              onClick={() => {
                setMoreOpen(false)
                if (pathname === item.to) onActiveClick()
              }}
              className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>
      )}
      <nav
        className={`mobile-bottom-nav${switching ? ' is-switching' : ''}`}
        aria-label="Mobile primary navigation"
        ref={navRef}
      >
        <span
          className="mobile-nav-indicator"
          aria-hidden="true"
          style={{
            transform: `translate3d(${indicator.x}px, 0, 0)`,
            width: `${indicator.width}px`,
            opacity: indicator.visible ? 1 : 0,
          }}
        />
        {mobileNavLinks.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            aria-label={item.ariaLabel || item.label}
            onClick={() => {
              setMoreOpen(false)
              if (pathname === item.to) onActiveClick()
            }}
            className={({ isActive }) => `mobile-nav-item${isActive ? ' active' : ''}`}
          >
            <Icon name={item.icon} size={18} />
            <span>{item.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`mobile-nav-item mobile-more-toggle${isMoreActive ? ' active' : ''}`}
          aria-expanded={moreOpen}
          aria-haspopup="menu"
          onClick={() => setMoreOpen((open) => !open)}
        >
          <Icon name="menu" size={18} />
          <span>More</span>
        </button>
      </nav>
    </div>
  )
}

export default function AppShell({
  theme,
  toggleTheme,
  profile,
}: {
  theme: Theme
  toggleTheme: () => void
  profile: Profile
}) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [bugDialogOpen, setBugDialogOpen] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const rubberBandRef = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const { industry, setIndustry, signOut, pageResetKey, resetActiveSection } = useAppData()
  const accountName = profile.profile?.full_name || profile.name || profile.email || 'Account'
  const username = profile.profile?.username
  const avatarUrl = !avatarFailed ? sanitizeAvatarUrl(profile.avatar_url || profile.profile?.avatar_url) : null
  const initials = getInitials(accountName, profile.email)

  useRubberBandScroll(rubberBandRef)

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [])

  return (
    <div className={`app-shell theme-${theme}`}>
      <header className="topbar">
        <Link
          className="brand-lockup topbar-brand"
          to="/"
          aria-label="Leep home"
          onClick={() => {
            if (location.pathname === '/') resetActiveSection()
          }}
        >
          <BrandMark />
          <span>Leep</span>
        </Link>

        <CapsuleNavigation onActiveClick={resetActiveSection} />

        <div className="topbar-controls">
          <label className="industry-picker">
            <span className="sr-only">Film industry</span>
            <select value={industry} onChange={(event) => setIndustry(event.target.value)} aria-label="Film industry">
              {(profile.industries || ['All']).map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <button
            className="theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            <span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <div className="profile-menu-container" ref={profileMenuRef}>
            <button
              className="top-account"
              type="button"
              aria-label={`Account menu: ${accountName}`}
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              onClick={() => setProfileMenuOpen((open) => !open)}
            >
              {avatarUrl ? (
                <img
                  className="top-account-avatar"
                  src={avatarUrl}
                  alt={accountName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <span className="top-account-initials" aria-hidden="true">{initials}</span>
              )}
            </button>
            {profileMenuOpen && (
              <div className="dropdown-menu profile-dropdown" role="menu" aria-label="Account menu">
                <div className="dropdown-header">
                  <strong>{accountName}</strong>
                  {username && <span>@{username}</span>}
                </div>
                <div className="dropdown-industry-section">
                  <label htmlFor="profile-industry-select">Industry</label>
                  <select
                    id="profile-industry-select"
                    value={industry}
                    onChange={(event) => {
                      setIndustry(event.target.value)
                      setProfileMenuOpen(false)
                    }}
                  >
                    {(profile.industries || ['All']).map((item) => <option key={item}>{item}</option>)}
                  </select>
                </div>
                <NavLink to="/account" role="menuitem" className="dropdown-item" onClick={() => setProfileMenuOpen(false)}>
                  <Icon name="user" size={17} />
                  <span>Profile</span>
                </NavLink>
                <NavLink to="/preferences" role="menuitem" className="dropdown-item" onClick={() => setProfileMenuOpen(false)}>
                  <Icon name="sliders" size={17} />
                  <span>Preferences</span>
                </NavLink>
                <button
                  type="button"
                  role="menuitem"
                  className="dropdown-item"
                  onClick={() => {
                    setProfileMenuOpen(false)
                    setBugDialogOpen(true)
                  }}
                >
                  <Icon name="message-square" size={17} />
                  <span>Report a bug</span>
                </button>
                {profile.role === 'admin' && (
                  <NavLink to="/admin" role="menuitem" className="dropdown-item" onClick={() => setProfileMenuOpen(false)}>
                    <Icon name="settings" size={17} />
                    <span>Administration</span>
                  </NavLink>
                )}
                <button
                  className="dropdown-item dropdown-logout"
                  type="button"
                  role="menuitem"
                  onClick={() => void signOut()}
                >
                  <Icon name="log-out" size={17} />
                  <span>Log out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="main-column" ref={rubberBandRef}>
        <main className="page-content" key={`${location.pathname}:${pageResetKey}`}>
          <Outlet />
        </main>
        <footer className="site-footer">
          <p>© 2026 LEEP. All Rights Reserved.</p>
          <div className="footer-social-links">
            <a href="https://github.com/tushar979/CineMatch" target="_blank" rel="noopener noreferrer">
              <Icon name="github" />
              <span>GitHub</span>
            </a>
            <span className="footer-social-unconfigured" title="Official Instagram profile URL has not been configured.">
              <Icon name="instagram" />
              <span>Instagram · profile not configured</span>
            </span>
          </div>
          <p>Made with &lt;3 by LEEP.</p>
        </footer>
      </div>
      <button
        type="button"
        className="floating-bug-button"
        onClick={() => setBugDialogOpen(true)}
        aria-label="Report a bug"
      >
        <Icon name="message-square" size={16} />
        <span>Report a bug</span>
      </button>
      {bugDialogOpen && <BugReportDialog onClose={() => setBugDialogOpen(false)} />}
      <MobileBottomNavigation onActiveClick={resetActiveSection} />
    </div>
  )
}
