import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim()
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim()

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null

export function sanitizeAvatarUrl(raw?: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    if (host === 'lh3.googleusercontent.com') return parsed.toString()
    if (supabaseUrl) {
      const supaHost = new URL(supabaseUrl).hostname.toLowerCase()
      if (host === supaHost) return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

export function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || '').trim()
  if (source) {
    const parts = source.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
    }
    return source.slice(0, 2).toUpperCase()
  }
  const mail = (email || '').trim()
  return mail ? mail.slice(0, 1).toUpperCase() : 'L'
}
