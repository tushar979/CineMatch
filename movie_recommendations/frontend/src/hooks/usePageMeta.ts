import { useEffect } from 'react'

export type PageMetaOptions = {
  title: string
  description: string
  canonicalPath?: string
}

const SITE_ORIGIN = 'https://leep.website'

function upsertMeta(name: string, content: string, attr: 'name' | 'property' = 'name') {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, name)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function upsertCanonical(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!link) {
    link = document.createElement('link')
    link.setAttribute('rel', 'canonical')
    document.head.appendChild(link)
  }
  link.setAttribute('href', href)
}

export function usePageMeta({ title, description, canonicalPath = '/' }: PageMetaOptions) {
  useEffect(() => {
    if (typeof document === 'undefined') return
    const normalizedPath = canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`
    const canonicalUrl = `${SITE_ORIGIN}${normalizedPath}`

    document.title = title
    upsertMeta('description', description)
    upsertCanonical(canonicalUrl)
    upsertMeta('og:title', title, 'property')
    upsertMeta('og:description', description, 'property')
    upsertMeta('og:url', canonicalUrl, 'property')
    upsertMeta('twitter:title', title)
    upsertMeta('twitter:description', description)
  }, [canonicalPath, description, title])
}
