import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth0 } from '@auth0/auth0-react'
import { useAppData } from '../api-context'
import BrandMark from './BrandMark'
import type { Profile } from '../types'

type Theme = 'dark' | 'light'

const mainLinks = [
  { to: '/', label: 'Home', icon: '⌂', end: true },
  { to: '/trending', label: 'Trending', icon: '🔥' },
  { to: '/for-you', label: 'For You', icon: '✦' },
  { to: '/by-actor', label: 'By Actor', icon: '☆' },
  { to: '/by-description', label: 'By Description', icon: '⌕' },
  { to: '/upcoming', label: 'Upcoming', icon: '▦' },
  { to: '/liked-movies', label: 'Liked Movies', icon: '♥' },
]

const editorialLinks = [
  { to: '/editors-choice', label: "Editor's Choice" },
  { to: '/hidden-gems', label: 'Hidden Gems' },
  { to: '/collection', label: 'Cinematic Vault' },
]

const mobileLinks = mainLinks.filter((item) =>
  ['/', '/trending', '/for-you', '/by-actor', '/liked-movies'].includes(item.to),
)

function NavigationLink({
  to,
  label,
  icon,
  end,
  onNavigate,
}: {
  to: string
  label: string
  icon?: string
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
      {icon && <span className="nav-icon" aria-hidden="true">{icon}</span>}
      <span>{label}</span>
    </NavLink>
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
            <span className="account-arrow" aria-hidden="true">›</span>
          </Link>
          {profile.role === 'admin' && (
            <NavigationLink to="/admin" label="Administration" icon="⚙" onNavigate={() => setMenuOpen(false)} />
          )}
          <button className="logout-button" type="button" onClick={() => void logout({ logoutParams: { returnTo: window.location.origin } })}>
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
            <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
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
            <span aria-hidden="true">{theme === 'dark' ? '☼' : '☾'}</span>
            <span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <Link className="top-account" to="/account" aria-label={`Account: ${accountName}`}>♙</Link>
        </header>

        <main className="page-content" key={location.pathname}>
          <Outlet />
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Quick navigation">
        {mobileLinks.map((item) => (
          <NavigationLink key={item.to} {...item} />
        ))}
      </nav>
    </div>
  )
}
