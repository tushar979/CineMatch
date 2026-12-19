import { useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth0 } from '@auth0/auth0-react'
import { useAppData } from '../api-context'
import BrandMark from './BrandMark'
import Icon, { type IconName } from './Icon'
import type { Profile } from '../types'

type Theme = 'dark' | 'light'

const mainLinks: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/trending', label: 'Trending', icon: 'flame' },
  { to: '/for-you', label: 'For You', icon: 'sparkles' },
  { to: '/by-actor', label: 'By Actor', icon: 'user' },
  { to: '/by-description', label: 'By Description', icon: 'search' },
  { to: '/upcoming', label: 'Upcoming', icon: 'calendar' },
  { to: '/liked-movies', label: 'Liked Movies', icon: 'heart' },
]

const editorialLinks = [
  { to: '/editors-choice', label: "Editor's Choice", icon: 'star' as const },
  { to: '/hidden-gems', label: 'Hidden Gems', icon: 'gem' as const },
  { to: '/collection', label: 'Cinematic Vault', icon: 'archive' as const },
]

const mobileLinks = mainLinks.filter((item) =>
  ['/', '/trending', '/for-you', '/by-actor', '/liked-movies'].includes(item.to),
)

const capsuleLinks = mainLinks.slice(0, 5)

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
  onNavigate?: () => void
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
    >
      {icon && <span className="nav-icon"><Icon name={icon} /></span>}
      <span>{label}</span>
    </NavLink>
  )
}

function CapsuleNavigation() {
  const { pathname } = useLocation()
  const navRef = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const [indicator, setIndicator] = useState({ x: 0, width: 0, visible: false })
  const [switching, setSwitching] = useState(false)

  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const active = nav.querySelector<HTMLElement>('[aria-current="page"]')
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
        <NavigationLink key={item.to} {...item} />
      ))}
    </nav>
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
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  const { logout } = useAuth0()
  const { industry, setIndustry } = useAppData()
  const accountName = profile.name || profile.email || 'Account'

  return (
    <div className={`app-shell theme-${theme}`}>
      <CapsuleNavigation />
      {menuOpen && (
        <button
          className="drawer-backdrop"
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <aside className={`sidebar${menuOpen ? ' menu-open' : ''}`} aria-label="Main navigation">
        <Link className="brand-lockup" to="/" onClick={() => setMenuOpen(false)}>
          <BrandMark />
          <span>Leep</span>
        </Link>
        <nav className="sidebar-nav">
          <div className="nav-group-label">DISCOVER</div>
          {mainLinks.map((item) => (
            <NavigationLink key={item.to} {...item} onNavigate={() => setMenuOpen(false)} />
          ))}
          <div className="nav-group-label editorial-label">COLLECTIONS</div>
          {editorialLinks.map((item) => (
            <NavigationLink key={item.to} {...item} onNavigate={() => setMenuOpen(false)} />
          ))}
        </nav>
        <div className="sidebar-footer">
          <Link className="account-link" to="/account" onClick={() => setMenuOpen(false)}>
            <span className="account-avatar" aria-hidden="true">{accountName.slice(0, 1).toUpperCase()}</span>
            <span className="account-link-copy">{accountName}</span>
          </Link>
          {profile.role === 'admin' && (
            <NavigationLink to="/admin" label="Administration" icon="settings" onNavigate={() => setMenuOpen(false)} />
          )}
          <button className="logout-button" type="button" onClick={() => void logout({ logoutParams: { returnTo: window.location.origin } })}>
            <Icon name="log-out" />
            Log out
          </button>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <button
            className="icon-button mobile-menu-button"
            type="button"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} />
          </button>
          <Link className="mobile-brand" to="/" aria-label="Leep home">
            <BrandMark />
            <span>Leep</span>
          </Link>
          <div className="topbar-spacer" />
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
          <Link className="top-account" to="/account" aria-label={`Account: ${accountName}`}>
            <Icon name="user" />
          </Link>
        </header>

        <main className="page-content" key={location.pathname}>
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

      <nav className="mobile-nav" aria-label="Quick navigation">
        {mobileLinks.map((item) => (
          <NavigationLink key={item.to} {...item} />
        ))}
      </nav>
    </div>
  )
}
