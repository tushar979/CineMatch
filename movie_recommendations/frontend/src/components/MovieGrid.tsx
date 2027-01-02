import { useAppData } from '../api-context'
import Icon from './Icon'
import MovieCard from './MovieCard'
import type { Movie, MovieItem } from '../types'

export default function MovieGrid({
  items,
  onOpen,
  upcoming = false,
  carousel = false,
  emptyMessage = 'No movies to show yet.',
}: {
  items: MovieItem[]
  onOpen: (movie: Movie) => void
  upcoming?: boolean
  carousel?: boolean
  emptyMessage?: string
}) {
  const { library, toggleLibrary } = useAppData()
  if (!items.length) return <p className="empty-state" role="status">{emptyMessage}</p>
  const uniqueItems = Array.from(
    new Map(items.map((item) => [item.movie.id, item])).values(),
  )
  return (
    <div className={`movie-grid${carousel ? ' movie-rail' : ''}`}>
      {uniqueItems.map(({ movie, reason, rating }, index) => {
        const wishlisted = Boolean(library.reminders[movie.id])
        return (
          <MovieCard
            key={movie.id}
            movie={movie}
            rating={rating}
            reason={reason}
            onOpen={onOpen}
            upcoming={upcoming}
            eager={index < 24}
            footerAction={upcoming ? (
              <button
                type="button"
                className={`reminder-button${wishlisted ? ' is-saved' : ''}`}
                onClick={() => toggleLibrary('reminders', movie)}
                aria-pressed={wishlisted}
              >
                {wishlisted && <Icon name="check" size={18} />} {wishlisted ? 'In wishlist' : 'Add to wishlist'}
              </button>
            ) : undefined}
          />
        )
      })}
    </div>
  )
}
