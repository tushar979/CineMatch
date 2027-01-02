import { memo, useState } from 'react'

export type ActorCardItem = {
  id: string
  name: string
  image: string
  industry?: string
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'A'
}

export function ActorAvatar({
  name,
  image,
  size = 112,
  className = '',
}: {
  name: string
  image?: string | null
  size?: number
  className?: string
}) {
  const [loadedSrc, setLoadedSrc] = useState('')
  const [failedSrc, setFailedSrc] = useState('')
  const src = image || ''
  const hasImage = Boolean(src) && failedSrc !== src
  const isLoaded = hasImage && loadedSrc === src

  return (
    <div
      className={`ba-avatar-ring ${className}`.trim()}
      style={{ width: size, height: size }}
    >
      {hasImage ? (
        <div className={`ba-avatar-frame${isLoaded ? ' is-loaded' : ''}`}>
          <img
            key={src}
            className="ba-avatar-img"
            src={src}
            alt={name}
            width={size}
            height={size}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoadedSrc(src)}
            onError={() => setFailedSrc(src)}
          />
        </div>
      ) : (
        <div className="ba-avatar-fallback" role="img" aria-label={name}>
          <span>{getInitials(name)}</span>
        </div>
      )}
    </div>
  )
}

function ActorCardBase({
  actor,
  onSelect,
}: {
  actor: ActorCardItem
  onSelect: (actor: ActorCardItem) => void
}) {
  return (
    <button
      type="button"
      className="ba-actor-card"
      onClick={() => onSelect(actor)}
      aria-label={actor.industry ? `${actor.name}, ${actor.industry}` : actor.name}
    >
      <ActorAvatar name={actor.name} image={actor.image} size={112} />
      <span className="ba-actor-name">{actor.name}</span>
      {actor.industry ? (
        <span className="ba-actor-pill">{actor.industry}</span>
      ) : (
        <span className="ba-actor-pill-spacer" aria-hidden="true" />
      )}
    </button>
  )
}

const ActorCard = memo(ActorCardBase)
export default ActorCard
