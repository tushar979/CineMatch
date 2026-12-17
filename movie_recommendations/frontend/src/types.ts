export type Movie = {
  id: string
  title: string
  year?: number | null
  rating?: number | null
  imdb_rating?: number | null
  imdb_votes?: number | null
  genres?: string[]
  lang?: string | null
  story?: string
  poster?: string | null
  date?: string | null
  status?: string
  director?: string
  country?: string
  gem?: { imdb_rating?: number; imdb_votes?: number }
  badges?: { editors_choice?: boolean; hidden_gem?: boolean }
  score?: { final: number; explanation: string; provisional: boolean } | null
}

export type MovieItem = {
  movie: Movie
  reason?: string
  rating?: { rating?: number; votes?: number } | null
  category?: string
  categories?: string[]
}

export type Library = {
  liked: Record<string, Movie>
  watched: Record<string, Movie>
  reminders: Record<string, Movie>
}

export type Profile = {
  id: string
  email?: string | null
  name?: string | null
  role: string
  storage_enabled: boolean
  storage_warning?: string | null
  can_change_password: boolean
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
