import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAppData } from '../api-context'
import { preloadRouteChunk } from '../cache/preloader'
import { useRubberBandScroll } from '../hooks/useRubberBandScroll'
import { getInitials, sanitizeAvatarUrl } from '../supabase'
import BrandMark from './BrandMark'
import Icon, { type IconName } from './Icon'
import type { Profile } from '../types'

type Theme = 'dark' | 'light'

const desktopCapsuleLinks: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/trending', label: 'Trending', icon: 'flame' },
  { to: '/series', label: 'Series', icon: 'tv' },
  { to: '/for-you', label: 'For You', icon: 'sparkles' },
  { to: '/upcoming', label: 'Upcoming', icon: 'calendar' },
]

const mobileNavLinks: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/by-description', label: 'Describe', icon: 'message-square' },
  { to: '/for-you', label: 'For You', icon: 'sparkles' },
  { to: '/by-actor', label: 'By Actor', icon: 'user' },
]

const desktopMoreLinks: { to: string; label: string; icon: IconName }[] = [
  { to: '/by-actor', label: 'By Actor', icon: 'user' },
  { to: '/by-description', label: 'By Description', icon: 'search' },
  { to: '/liked-movies', label: 'Liked Movies', icon: 'heart' },
  { to: '/editors-choice', label: "Editor's Choice", icon: 'star' },
  { to: '/hidden-gems', label: 'Hidden Gems', icon: 'gem' },
  { to: '/collection', label: 'Cinematic Vault', icon: 'archive' },
]

const mobileMoreLinks: { to: string; label: string; icon: IconName }[] = [
  { to: '/trending', label: 'Trending', icon: 'flame' },
  { to: '/series', label: 'Series', icon: 'tv' },
  { to: '/upcoming', label: 'Upcoming', icon: 'calendar' },
  { to: '/liked-movies', label: 'Liked Movies', icon: 'heart' },
  { to: '/editors-choice', label: "Editor's Choice", icon: 'star' },
  { to: '/hidden-gems', label: 'Hidden Gems', icon: 'gem' },
  { to: '/collection', label: 'Cinematic Vault', icon: 'archive' },
]

function shortIndustryLabel(value: string, hasPreferred: boolean): string {
  if (value === 'All') return hasPreferred ? 'All my industries' : 'All'
  if (value === 'Hindi (Bollywood)') return 'Hindi'
  return value
}

function NavigationLink({
  to,
  label,
  icon,
  end,
  desktopOnly,
  onNavigate,
}: {
  to: string
  label: string
  icon?: IconName
  end?: boolean
  desktopOnly?: boolean
  onNavigate?: (to: string) => void
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onMouseEnter={() => preloadRouteChunk(to)}
      onTouchStart={() => preloadRouteChunk(to)}
      onClick={() => onNavigate?.(to)}
      className={({ isActive }) =>
        `nav-link${isActive ? ' active' : ''}${desktopOnly ? ' nav-desktop-only' : ''}`
      }
    >
      {icon && <span className="nav-icon"><Icon name={icon} /></span>}
      <span>{label}</span>
    </NavLink>
  )
}

function useIsMobile(breakpoint = 768): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(`(max-width: ${breakpoint}px)`).matches : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia(`(max-width: ${breakpoint}px)`)
    const update = () => setIsMobile(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [breakpoint])

  return isMobile
}

function DesktopCapsuleNavigation({
  onActiveClick,
}: {
  onActiveClick: () => void
}) {
  const { pathname } = useLocation()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const [indicator, setIndicator] = useState({ x: 0, width: 0, visible: false })
  const [switching, setSwitching] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const isMoreActive = desktopMoreLinks.some((item) => item.to === pathname)

  useEffect(() => {
    if (!moreOpen) return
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
  }, [moreOpen])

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
        {desktopCapsuleLinks.map((item) => (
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
          <Icon name="chevron-down" size={15} className="desktop-more-chevron" />
        </button>
      </nav>

      {moreOpen && (
        <div className="dropdown-menu more-menu desktop-more-menu" role="menu" aria-label="More pages">
          {desktopMoreLinks.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              role="menuitem"
              onClick={() => {
                setMoreOpen(false)
                if (pathname === item.to) onActiveClick()
              }}
              className={({ isActive }) => `dropdown-item more-dropdown-item${isActive ? ' active' : ''}`}
            >
              <span className="more-item-label">
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
              </span>
              <Icon name="arrow-right" size={14} className="more-item-arrow" />
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

function MobileBottomNav({
  onActiveClick,
  theme,
  toggleTheme,
}: {
  onActiveClick: () => void
  theme: Theme
  toggleTheme: () => void
}) {
  const { pathname } = useLocation()
  const sheetTouchStartY = useRef<number | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const isMoreActive = mobileMoreLinks.some((item) => item.to === pathname)

  useEffect(() => {
    if (!moreOpen) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [moreOpen])

  return (
    <>
      <nav className="mobile-bottom-nav" aria-label="Primary navigation">
        {mobileNavLinks.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onMouseEnter={() => preloadRouteChunk(item.to)}
            onTouchStart={() => preloadRouteChunk(item.to)}
            onClick={() => {
              setMoreOpen(false)
              if (pathname === item.to) onActiveClick()
            }}
            className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}
          >
            <span className="mobile-bottom-nav-icon">
              <Icon name={item.icon} size={24} />
            </span>
            <span className="mobile-bottom-nav-label">{item.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`mobile-bottom-nav-item${isMoreActive ? ' active' : ''}`}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          onClick={() => setMoreOpen((open) => !open)}
        >
          <span className="mobile-bottom-nav-icon">
            <Icon name="menu" size={24} />
          </span>
          <span className="mobile-bottom-nav-label">More</span>
        </button>
      </nav>

      {moreOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="bottom-sheet-backdrop mobile-more-backdrop"
          role="presentation"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="bottom-sheet mobile-more-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="More pages"
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => { sheetTouchStartY.current = event.touches[0]?.clientY ?? null }}
            onTouchEnd={(event) => {
              const startY = sheetTouchStartY.current
              const endY = event.changedTouches[0]?.clientY ?? null
              sheetTouchStartY.current = null
              if (startY !== null && endY !== null && endY - startY > 55) {
                setMoreOpen(false)
              }
            }}
          >
            <div className="bottom-sheet-handle" aria-hidden="true" />
            <div className="bottom-sheet-header">
              <h2>More</h2>
              <button
                type="button"
                className="bottom-sheet-close"
                aria-label="Close more menu"
                onClick={() => setMoreOpen(false)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="bottom-sheet-options">
              {mobileMoreLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => {
                    setMoreOpen(false)
                    if (pathname === item.to) onActiveClick()
                  }}
                  className={({ isActive }) => `bottom-sheet-option${isActive ? ' selected' : ''}`}
                >
                  <span className="bottom-sheet-option-label">
                    <Icon name={item.icon} size={18} />
                    <span>{item.label}</span>
                  </span>
                  <Icon name="arrow-right" size={16} />
                </NavLink>
              ))}
              <button
                type="button"
                className="bottom-sheet-option"
                onClick={toggleTheme}
              >
                <span className="bottom-sheet-option-label">
                  <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
                  <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} theme</span>
                </span>
                <Icon name="arrow-right" size={16} />
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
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
  const [industrySheetOpen, setIndustrySheetOpen] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const rubberBandRef = useRef<HTMLDivElement>(null)
  const industrySheetTouchY = useRef<number | null>(null)
  const location = useLocation()
  const isMobile = useIsMobile(768)
  const { industry, setIndustry, signOut, pageResetKey, resetActiveSection } = useAppData()
  const accountName = profile.profile?.full_name || profile.name || profile.email || 'Account'
  const isAccountSection = ['/account', '/preferences', '/admin'].includes(location.pathname)
  const username = profile.profile?.username
  const avatarUrl = !avatarFailed ? sanitizeAvatarUrl(profile.avatar_url || profile.profile?.avatar_url) : null
  const initials = getInitials(accountName, profile.email)
  const hasPreferred = Boolean(profile.profile?.preferred_industries?.length)
  const industryOptions = profile.industries?.length ? profile.industries : ['All']

  useRubberBandScroll(rubberBandRef)

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false)
        setIndustrySheetOpen(false)
      }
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

        {!isMobile && <DesktopCapsuleNavigation onActiveClick={resetActiveSection} />}

        <div className="topbar-controls">
          <button
            type="button"
            className="mobile-header-industry"
            aria-haspopup="dialog"
            aria-expanded={industrySheetOpen}
            aria-label="Select film industry"
            onClick={() => setIndustrySheetOpen(true)}
          >
            <span aria-hidden="true">🎬</span>
            <span className="mobile-header-industry-text">{shortIndustryLabel(industry, hasPreferred)}</span>
            <Icon name="chevron-down" size={14} />
          </button>

          <label className="industry-picker">
            <span className="sr-only">Film industry</span>
            <select value={industry} onChange={(event) => setIndustry(event.target.value)} aria-label="Film industry">
              {industryOptions.map((item) => (
                <option key={item} value={item}>
                  {item === 'All' && hasPreferred ? 'All my industries' : item}
                </option>
              ))}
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
              className={`top-account${isAccountSection ? ' active' : ''}`}
              type="button"
              aria-label={`Account menu: ${accountName}`}
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-current={isAccountSection ? 'page' : undefined}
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
                <NavLink to="/account" role="menuitem" className="dropdown-item" onClick={() => setProfileMenuOpen(false)}>
                  <Icon name="user" size={17} />
                  <span>Profile</span>
                </NavLink>
                <NavLink to="/preferences" role="menuitem" className="dropdown-item" onClick={() => setProfileMenuOpen(false)}>
                  <Icon name="sliders" size={17} />
                  <span>Preferences</span>
                </NavLink>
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

      {industrySheetOpen && (
        <div
          className="bottom-sheet-backdrop"
          role="presentation"
          onClick={() => setIndustrySheetOpen(false)}
        >
          <div
            className="bottom-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Select film industry"
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => { industrySheetTouchY.current = event.touches[0]?.clientY ?? null }}
            onTouchEnd={(event) => {
              const startY = industrySheetTouchY.current
              const endY = event.changedTouches[0]?.clientY ?? null
              industrySheetTouchY.current = null
              if (startY !== null && endY !== null && endY - startY > 55) {
                setIndustrySheetOpen(false)
              }
            }}
          >
            <div className="bottom-sheet-handle" aria-hidden="true" />
            <div className="bottom-sheet-header">
              <h2>Select Industry</h2>
              <button
                type="button"
                className="bottom-sheet-close"
                aria-label="Close industry selector"
                onClick={() => setIndustrySheetOpen(false)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="bottom-sheet-options" role="listbox" aria-label="Film industries">
              {industryOptions.map((option) => {
                const selected = option === industry
                return (
                  <button
                    key={option}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`bottom-sheet-option${selected ? ' selected' : ''}`}
                    onClick={() => {
                      setIndustry(option)
                      setIndustrySheetOpen(false)
                    }}
                  >
                    <span>{option === 'All' && hasPreferred ? 'All my industries' : option}</span>
                    {selected && <Icon name="check" size={18} />}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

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
            <span className="footer-social-unconfigured" style={{ display: 'none' }} />
            <a href="https://instagram.com/tushar.chaudhari17" target="_blank" rel="noopener noreferrer">
              <Icon name="instagram" />
              <span>@tushar.chaudhari17</span>
            </a>
          </div>
          <p>Made with &lt;3 by LEEP.</p>
        </footer>
      </div>

      {isMobile && (
        <MobileBottomNav onActiveClick={resetActiveSection} theme={theme} toggleTheme={toggleTheme} />
      )}
    </div>
  )
}
