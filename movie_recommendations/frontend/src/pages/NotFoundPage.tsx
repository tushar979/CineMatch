import { Link } from 'react-router-dom'

export default function NotFoundPage() {
  return (
    <section className="not-found-page">
      <p className="eyebrow">404 · NOT FOUND</p>
      <h1>This page is off the reel.</h1>
      <Link className="primary-link" to="/">Return to Home</Link>
    </section>
  )
}
