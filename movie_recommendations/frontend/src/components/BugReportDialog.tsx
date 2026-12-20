import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useAppData } from '../api-context'
import Icon from './Icon'

const CATEGORIES = ['UI', 'Search', 'Login', 'Movies', 'Other'] as const
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024

export default function BugReportDialog({ onClose }: { onClose: () => void }) {
  const { request } = useAppData()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('UI')
  const [screenshotData, setScreenshotData] = useState<string>('')
  const [screenshotName, setScreenshotName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function handleScreenshot(event: ChangeEvent<HTMLInputElement>) {
    setError('')
    const file = event.target.files?.[0]
    if (!file) {
      setScreenshotData('')
      setScreenshotName('')
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setError('Screenshot must be a PNG or JPG image.')
      event.target.value = ''
      return
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      setError('Screenshot must be 2 MB or smaller.')
      event.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotData(reader.result)
        setScreenshotName(file.name)
      }
    }
    reader.readAsDataURL(file)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    const cleanTitle = title.trim()
    const cleanDescription = description.trim()
    if (cleanTitle.length < 5 || cleanTitle.length > 100) {
      setError('Title must be between 5 and 100 characters.')
      return
    }
    if (cleanDescription.length < 20 || cleanDescription.length > 2000) {
      setError('Description must be between 20 and 2000 characters.')
      return
    }

    setSubmitting(true)
    try {
      const response = await request<{ ok: boolean; message: string }>('/api/bug-report', {
        method: 'POST',
        body: JSON.stringify({
          title: cleanTitle,
          description: cleanDescription,
          category,
          page_url: `${window.location.pathname}${window.location.search}`,
          user_agent: navigator.userAgent.slice(0, 240),
          screen_size: `${window.innerWidth}x${window.innerHeight}`,
          screenshot_data: screenshotData || null,
        }),
      })
      setSuccess(response.message || 'Thanks, your report was received.')
      window.setTimeout(onClose, 1600)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to submit bug report right now.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="movie-dialog bug-dialog" role="dialog" aria-modal="true" aria-labelledby="bug-dialog-title">
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close bug report dialog">
          <Icon name="close" />
        </button>
        <div className="dialog-content">
          <p className="eyebrow">FEEDBACK</p>
          <h2 id="bug-dialog-title">Report a bug</h2>
          <p className="muted-copy">Tell us what went wrong. Your current page path, browser name, and screen size are attached automatically.</p>
          {success ? (
            <p className="success-message" role="status">{success}</p>
          ) : (
            <form className="auth-form" onSubmit={handleSubmit}>
              <label>
                Category
                <select value={category} onChange={(event) => setCategory(event.target.value as (typeof CATEGORIES)[number])}>
                  {CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label>
                Title
                <input
                  type="text"
                  required
                  minLength={5}
                  maxLength={100}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Short summary (5–100 characters)"
                />
              </label>
              <label>
                Description
                <textarea
                  required
                  minLength={20}
                  maxLength={2000}
                  rows={4}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Steps to reproduce or what you expected to happen (20–2000 characters)"
                />
              </label>
              <label>
                Optional screenshot (PNG/JPG, max 2 MB)
                <input type="file" accept="image/png,image/jpeg" onChange={handleScreenshot} />
                {screenshotName && <span className="field-hint">Attached: {screenshotName}</span>}
              </label>
              {error && <p className="error-message" role="alert">{error}</p>}
              <div className="auth-card-actions">
                <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
                <button type="submit" className="primary-link" disabled={submitting}>
                  {submitting ? 'Sending…' : 'Submit report'}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  )
}
