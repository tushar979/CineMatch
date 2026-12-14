-- Leep database. Paste the whole file into Supabase > SQL Editor and click Run.
-- It is safe to run again: nothing is deleted.

create table if not exists public.users (
    id text primary key,                     -- private ID made from the login account
    email text,
    name text,
    role text not null default 'user' check (role in ('user', 'admin')),
    created_at timestamptz not null default now()
);

create table if not exists public.movies (
    id bigint generated always as identity primary key,
    app_id text not null unique,             -- "t123" for TMDB movie 123
    tmdb_id integer unique,
    imdb_id text unique,
    title text not null,
    release_year integer,
    release_date date,
    director text,
    country text,
    language text,
    overview text,
    poster_url text,
    imdb_rating numeric(3,1) check (imdb_rating between 0 and 10),
    details jsonb,
    is_published boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.genres (
    id bigint generated always as identity primary key,
    name text not null unique
);

create table if not exists public.movie_genres (
    movie_id bigint not null references public.movies on delete cascade,
    genre_id bigint not null references public.genres on delete cascade,
    primary key (movie_id, genre_id)
);

create table if not exists public.cinematic_scores (
    movie_id bigint primary key references public.movies on delete cascade,
    story numeric(3,1) not null check (story between 0 and 10),
    direction numeric(3,1) not null check (direction between 0 and 10),
    cinematography numeric(3,1) not null check (cinematography between 0 and 10),
    acting numeric(3,1) not null check (acting between 0 and 10),
    originality numeric(3,1) not null check (originality between 0 and 10),
    music numeric(3,1) not null check (music between 0 and 10),
    impact numeric(3,1) not null check (impact between 0 and 10),
    final_score numeric(5,2) generated always as (
        story * 2 + direction * 2 + cinematography * 1.5 + acting * 1.5 + originality + music + impact
    ) stored,
    updated_by text references public.users on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.hidden_gems (
    movie_id bigint primary key references public.movies on delete cascade,
    categories text[] not null default '{}',
    note text,
    is_published boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.editors_choice (
    id bigint generated always as identity primary key,
    movie_id bigint not null references public.movies on delete cascade,
    category text not null check (category in (
        'Editor''s Pick', 'Movie of the Week', 'Must-Watch Cinema', 'Underrated Recommendation',
        'World Cinema Spotlight', 'Indian Cinema Spotlight', 'Director''s Recommendation', 'Personal Favourite')),
    introduction text,
    reason text,
    notes text,
    poster_url text,
    is_featured boolean not null default false,
    is_published boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (movie_id, category)
);

create table if not exists public.user_favourites (
    user_id text not null references public.users on delete cascade,
    movie_id bigint not null references public.movies on delete cascade,
    created_at timestamptz not null default now(),
    primary key (user_id, movie_id)
);

create table if not exists public.user_watchlists (
    user_id text not null references public.users on delete cascade,
    movie_id bigint not null references public.movies on delete cascade,
    watched boolean not null default false,
    reminder boolean not null default false,
    created_at timestamptz not null default now(),
    primary key (user_id, movie_id)
);

create index if not exists movies_published on public.movies (is_published);
create index if not exists movie_genres_genre on public.movie_genres (genre_id);
create index if not exists scores_final on public.cinematic_scores (final_score desc);
create index if not exists editors_published on public.editors_choice (is_published, is_featured);
create index if not exists favourites_movie on public.user_favourites (movie_id);
create index if not exists watchlists_movie on public.user_watchlists (movie_id);

-- Row Level Security: nothing is allowed unless a rule below says so.
alter table public.users enable row level security;
alter table public.movies enable row level security;
alter table public.genres enable row level security;
alter table public.movie_genres enable row level security;
alter table public.cinematic_scores enable row level security;
alter table public.hidden_gems enable row level security;
alter table public.editors_choice enable row level security;
alter table public.user_favourites enable row level security;
alter table public.user_watchlists enable row level security;

-- The public key may only READ published content. It gets no rule for users or their lists.
drop policy if exists read_published on public.movies;
create policy read_published on public.movies for select using (is_published);
drop policy if exists read_published on public.genres;
create policy read_published on public.genres for select using (true);
drop policy if exists read_published on public.movie_genres;
create policy read_published on public.movie_genres for select
    using (exists (select 1 from public.movies m where m.id = movie_id and m.is_published));
drop policy if exists read_published on public.cinematic_scores;
create policy read_published on public.cinematic_scores for select
    using (exists (select 1 from public.movies m where m.id = movie_id and m.is_published));
drop policy if exists read_published on public.hidden_gems;
create policy read_published on public.hidden_gems for select using (is_published);
drop policy if exists read_published on public.editors_choice;
create policy read_published on public.editors_choice for select using (is_published);

grant select on public.movies, public.genres, public.movie_genres, public.cinematic_scores,
    public.hidden_gems, public.editors_choice to anon, authenticated;
-- The website's server uses the secret key (service_role) and checks who the user is itself.
grant select, insert, update, delete on public.users, public.movies, public.genres, public.movie_genres,
    public.cinematic_scores, public.hidden_gems, public.editors_choice,
    public.user_favourites, public.user_watchlists to service_role;