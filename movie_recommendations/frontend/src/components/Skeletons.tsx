import { Link } from 'react-router-dom'
import Icon from './Icon'

export function MovieCardSkeleton({ index }: { index: number }) {
  return (
    <article className="movie-card-skeleton" aria-hidden="true" style={{ animationDelay: `${index * 70}ms` }}>
      <div className="skeleton-poster" />
      <div className="skeleton-line title-line" />
      <div className="skeleton-line meta-line" />
    </article>
  )
}

export function SectionSkeleton({
  title,
  to,
}: {
  title: string
  to: string
}) {
  return (
    <section className="home-section" aria-label={`${title} loading`}>
      <div className="section-heading">
        <h2>{title}</h2>
        <Link className="view-all-link" to={to}>View all <Icon name="arrow-right" size={18} /></Link>
      </div>
      <div className="skeleton-rail">
        {Array.from({ length: 6 }, (_, index) => <MovieCardSkeleton key={index} index={index} />)}
      </div>
    </section>
  )
}

export function PageSkeleton() {
  return (
    <div className="page-skeleton" aria-label="Loading content" aria-hidden="true">
      <div className="skeleton-line page-title-line" />
      <div className="skeleton-line page-subtitle-line" />
      <div className="skeleton-toolbar">
        <div className="skeleton-control" />
        <div className="skeleton-control" />
        <div className="skeleton-control" />
      </div>
      <div className="skeleton-grid">
        {Array.from({ length: 12 }, (_, index) => <MovieCardSkeleton key={index} index={index} />)}
      </div>
    </div>
  )
}
