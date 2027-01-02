export type Movie = {
  id: string
  media_type?: 'movie' | 'tv'
  tmdb_id?: number | null
  title: string
  year?: number | null
  rating?: number | null
  votes?: number | null
  imdb_rating?: number | null
  imdb_votes?: number | null
  genres?: string[]
  lang?: string | null
  story?: string
  overview?: string
  poster?: string | null
  backdrop?: string | null
  date?: string | null
  first_air_date?: string | null
  last_air_date?: string | null
  status?: string
  number_of_seasons?: number | null
  number_of_episodes?: number | null
  episode_runtime?: number | null
  origin_country?: string[]
  industry?: string
  director?: string
  country?: string
  gem?: { imdb_rating?: number; imdb_votes?: number }
  badges?: { editors_choice?: boolean; hidden_gem?: boolean }
  score?: LeepScore | null
}

export type LeepScore = {
  final: number | null
  classification: string | null
  status?: 'Provisional' | 'Verified'
  method_version?: string | null
  inputs_used?: Record<string, unknown>
  critic_estimate?: { value?: number; source?: string } | null
  confidence?: string
  parameters: Record<string, number>
  explanation: string
  provisional: boolean
  audience_confidence: string
  audience_confidence_details: Record<string, unknown>
}

export type MovieItem = {
  movie: Movie
  reason?: string
  rating?: { rating?: number; votes?: number } | null
  category?: string
  categories?: string[]
}

export type MovieFilterMetadata = {
  leep_score?: number
  leep_status?: 'Provisional' | 'Verified'
  hidden_gem?: boolean
  review_count?: number
}

export type Library = {
  liked: Record<string, Movie>
  watched: Record<string, Movie>
  reminders: Record<string, Movie>
}

export type UserProfile = {
  full_name: string
  username: string
  date_of_birth?: string | null
  avatar_url?: string | null
  preferred_industries: string[]
  default_industry: string
}

export type Profile = {
  id: string
  email?: string | null
  name?: string | null
  avatar_url?: string | null
  role: string
  storage_enabled: boolean
  storage_warning?: string | null
  can_change_password: boolean
  profile?: UserProfile | null
  profile_schema_ready?: boolean
  library: Library
  industries: string[]
}

export type MovieDetails = {
  movie: Movie
  extras?: {
    cast: [string, string, string | null][]
    crew: Record<string, string[]>
    runtime?: number | null
    backdrop?: string | null
  } | null
  trailer?: { key: string; name?: string; type?: string } | null
  similar?: Movie[]
  ratings?: {
    imdb_rating?: number | null
    imdb_votes?: number | null
    rotten_tomatoes?: number | null
    metascore?: number | null
  } | null
}
