import type { ReactNode } from 'react'

export type IconName =
  | 'home'
  | 'flame'
  | 'sparkles'
  | 'user'
  | 'search'
  | 'calendar'
  | 'heart'
  | 'star'
  | 'gem'
  | 'archive'
  | 'settings'
  | 'log-out'
  | 'menu'
  | 'close'
  | 'sun'
  | 'moon'
  | 'arrow-right'
  | 'message-square'
  | 'image-off'
  | 'play'
  | 'check'
  | 'github'
  | 'instagram'
  | 'chevron-down'
  | 'sliders'
  | 'bookmark'
  | 'tv'

const shapes: Record<IconName, ReactNode> = {
  home: <>
    <path d="m3 10 9-7 9 7" />
    <path d="M5 9v12h14V9M9 21v-7h6v7" />
  </>,
  flame: <>
    <path d="M12 22c4.2 0 7-2.9 7-7 0-3.2-1.9-5.8-4.7-8.5 0 2.5-.9 3.9-2.3 4.8C12 7.3 9.8 4.7 7 3c.3 4.1-2 6.5-2 11.4C5 18.9 7.8 22 12 22Z" />
    <path d="M12 18.5a2.5 2.5 0 0 0 2.5-2.5c0-1.2-.7-2.1-1.8-3.2-.1 1-.7 1.6-1.4 2-.2-.9-.8-1.7-1.7-2.4.1 1.7-.8 2.4-.8 3.6a3.2 3.2 0 0 0 3.2 2.5Z" />
  </>,
  sparkles: <>
    <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
    <path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14ZM5 3l.7 1.8L7.5 5.5l-1.8.7L5 8l-.7-1.8L2.5 5.5l1.8-.7L5 3Z" />
  </>,
  user: <>
    <circle cx="12" cy="8" r="4" />
    <path d="M5 21a7 7 0 0 1 14 0" />
  </>,
  search: <>
    <circle cx="10.8" cy="10.8" r="7" />
    <path d="m16 16 5 5" />
  </>,
  calendar: <>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M16 3v4M8 3v4M3 10h18" />
  </>,
  heart: <path d="M20.8 8.6c0 4.6-8.8 11.2-8.8 11.2S3.2 13.2 3.2 8.6A4.6 4.6 0 0 1 12 6.2a4.6 4.6 0 0 1 8.8 2.4Z" />,
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9L12 3Z" />,
  gem: <>
    <path d="M6 3h12l4 5-10 13L2 8l4-5Z" />
    <path d="M2 8h20M12 21 8 8l2-5M12 21l4-13-2-5" />
  </>,
  archive: <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18M10 13h4" />
  </>,
  settings: <>
    <circle cx="12" cy="12" r="3" />
    <path d="m19.4 15 .1.1 1.4 1.1-1.5 2.6-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.9h-3l-.3-1.9a8 8 0 0 1-1.7-1l-1.7.7-1.5-2.6 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.5-2.6 1.7.7a8 8 0 0 1 1.7-1l.3-1.9h3l.3 1.9a8 8 0 0 1 1.7 1l1.7-.7 1.5 2.6-1.4 1.1a7 7 0 0 1 0 2Z" />
  </>,
  'log-out': <>
    <path d="M10 17l5-5-5-5M15 12H3" />
    <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" />
  </>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="m18 6-12 12M6 6l12 12" />,
  sun: <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
  </>,
  moon: <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />,
  'arrow-right': <path d="M5 12h14m-7-7 7 7-7 7" />,
  'message-square': <>
    <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
    <path d="M8 10h8M8 14h5" />
  </>,
  'image-off': <>
    <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" />
    <path d="M9 4h10a2 2 0 0 1 2 2v10M5 5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h13M8 16l2-2 2 2m3-3 1-1 2 2" />
  </>,
  play: <path d="m8 5 12 7-12 7V5Z" />,
  check: <path d="m20 6-11 11-5-5" />,
  github: <>
    <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 6v-3.9a3.4 3.4 0 0 0-.9-2.7c3-.3 6.1-1.5 6.1-6.7a5.2 5.2 0 0 0-1.4-3.6 4.8 4.8 0 0 0-.1-3.6s-1.2-.4-3.8 1.4a13.2 13.2 0 0 0-6.9 0C5.4 1.1 4.2 1.5 4.2 1.5a4.8 4.8 0 0 0-.1 3.6 5.2 5.2 0 0 0-1.4 3.6c0 5.2 3.1 6.4 6.1 6.7a3.4 3.4 0 0 0-.9 2.7V22" />
  </>,
  instagram: <>
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.5" cy="6.5" r=".75" fill="currentColor" stroke="none" />
  </>,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  sliders: <>
    <path d="M4 6h16M4 12h16M4 18h16" />
    <circle cx="9" cy="6" r="2" fill="var(--lp-card)" />
    <circle cx="15" cy="12" r="2" fill="var(--lp-card)" />
    <circle cx="10" cy="18" r="2" fill="var(--lp-card)" />
  </>,
  bookmark: <path d="M6 4h12a1 1 0 0 1 1 1v16l-7-4-7 4V5a1 1 0 0 1 1-1Z" />,
  tv: <>
    <rect x="2" y="7" width="20" height="14" rx="2" />
    <path d="m17 2-5 5-5-5" />
  </>,
}

export default function Icon({
  name,
  size = 19,
  strokeWidth = 1.65,
  filled = false,
  className,
}: {
  name: IconName
  size?: number
  strokeWidth?: number
  filled?: boolean
  className?: string
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'heart' && filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  )
}
