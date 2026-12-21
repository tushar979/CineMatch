import { isValidHomepageSnapshot, type HomepageSnapshotData } from './leepDb'

export type HomepageVersionInfo = {
  version: number
  generated_at: string | null
  section_updated_at: Record<string, string>
}

let inflightSnapshot: Promise<HomepageSnapshotData> | null = null
let inflightVersion: Promise<HomepageVersionInfo> | null = null

function apiBase(): string {
  return (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
}

async function fetchFromSupabaseRest<T>(select: string): Promise<T | null> {
  const url = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '')
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim()
  if (!url || !key) return null
  const response = await fetch(
    `${url}/rest/v1/homepage_snapshots?id=eq.public_home&select=${encodeURIComponent(select)}`,
    {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
    },
  )
  if (!response.ok) return null
  const rows = (await response.json().catch(() => null)) as T[] | null
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null
}

export async function fetchHomepageVersion(): Promise<HomepageVersionInfo> {
  if (inflightVersion) return inflightVersion
  inflightVersion = (async () => {
    try {
      const response = await fetch(`${apiBase()}/api/homepage/version`)
      if (response.ok) {
        const data = (await response.json()) as HomepageVersionInfo
        if (typeof data?.version === 'number') return data
      }
    } catch {
      // Fall through to direct Supabase snapshot metadata lookup.
    }
    const supaRow = await fetchFromSupabaseRest<HomepageVersionInfo>('version,generated_at,section_updated_at')
    if (supaRow && typeof supaRow.version === 'number') {
      return supaRow
    }
    throw new Error('Homepage version check failed.')
  })().finally(() => {
    inflightVersion = null
  })
  return inflightVersion
}

export async function fetchPublicHomepageSnapshot(): Promise<HomepageSnapshotData> {
  if (inflightSnapshot) return inflightSnapshot
  inflightSnapshot = (async () => {
    // Prefer direct pre-generated snapshot from Supabase if available, then backend endpoint.
    try {
      const supaSnapshot = await fetchFromSupabaseRest<HomepageSnapshotData>(
        'id,version,hero,sections,section_updated_at,generated_at',
      )
      if (isValidHomepageSnapshot(supaSnapshot)) {
        return supaSnapshot
      }
    } catch {
      // Fall back to backend snapshot endpoint.
    }

    const response = await fetch(`${apiBase()}/api/homepage/snapshot`)
    if (!response.ok) {
      throw new Error(`Homepage snapshot request failed (${response.status}).`)
    }
    const data = await response.json()
    if (!isValidHomepageSnapshot(data)) {
      throw new Error('Received invalid homepage snapshot.')
    }
    return data
  })().finally(() => {
    inflightSnapshot = null
  })
  return inflightSnapshot
}
