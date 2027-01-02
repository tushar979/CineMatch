-- Leep Web Series (TV shows) migration.
-- Safe to run multiple times in Supabase > SQL Editor. No deletes. RLS stays enabled.
-- Do NOT remove existing rows; all existing rows default to media_type = 'movie'.

-- 1. public.movies: add media_type column and update uniqueness to (media_type, tmdb_id)
alter table public.movies
    add column if not exists media_type text not null default 'movie';

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'movies_media_type_check'
          and conrelid = 'public.movies'::regclass
    ) then
        alter table public.movies
            add constraint movies_media_type_check check (media_type in ('movie', 'tv'));
    end if;
end $$;

-- Drop old single-column unique constraint on tmdb_id if it exists so movie #123 and tv #123 never collide.
do $$
declare
    old_constraint text;
begin
    select conname into old_constraint
    from pg_constraint
    where conrelid = 'public.movies'::regclass
      and contype = 'u'
      and array_length(conkey, 1) = 1
      and conkey[1] = (
          select attnum from pg_attribute
          where attrelid = 'public.movies'::regclass and attname = 'tmdb_id'
      );
    if old_constraint is not null then
        execute format('alter table public.movies drop constraint %I', old_constraint);
    end if;
end $$;

create unique index if not exists movies_media_type_tmdb_id_uniq
    on public.movies (media_type, tmdb_id)
    where tmdb_id is not null;

create index if not exists movies_media_type_published_idx
    on public.movies (media_type, is_published);

-- 2. public.user_favourites: add media_type + optional tmdb_id and composite unique index
alter table public.user_favourites
    add column if not exists media_type text not null default 'movie';

alter table public.user_favourites
    add column if not exists tmdb_id integer;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'user_favourites_media_type_check'
          and conrelid = 'public.user_favourites'::regclass
    ) then
        alter table public.user_favourites
            add constraint user_favourites_media_type_check check (media_type in ('movie', 'tv'));
    end if;
end $$;

update public.user_favourites f
set tmdb_id = m.tmdb_id
from public.movies m
where f.movie_id = m.id
  and f.tmdb_id is null
  and m.tmdb_id is not null;

create unique index if not exists user_favourites_user_media_tmdb_uniq
    on public.user_favourites (user_id, media_type, tmdb_id)
    where tmdb_id is not null;

create index if not exists user_favourites_user_media_idx
    on public.user_favourites (user_id, media_type);

-- 3. public.user_watchlists: add media_type + optional tmdb_id and composite unique index
alter table public.user_watchlists
    add column if not exists media_type text not null default 'movie';

alter table public.user_watchlists
    add column if not exists tmdb_id integer;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'user_watchlists_media_type_check'
          and conrelid = 'public.user_watchlists'::regclass
    ) then
        alter table public.user_watchlists
            add constraint user_watchlists_media_type_check check (media_type in ('movie', 'tv'));
    end if;
end $$;

update public.user_watchlists w
set tmdb_id = m.tmdb_id
from public.movies m
where w.movie_id = m.id
  and w.tmdb_id is null
  and m.tmdb_id is not null;

create unique index if not exists user_watchlists_user_media_tmdb_uniq
    on public.user_watchlists (user_id, media_type, tmdb_id)
    where tmdb_id is not null;

create index if not exists user_watchlists_user_media_idx
    on public.user_watchlists (user_id, media_type);

-- 4. public.homepage_cache: add media_type column if table exists
do $$
begin
    if to_regclass('public.homepage_cache') is not null then
        alter table public.homepage_cache
            add column if not exists media_type text not null default 'movie';
        if not exists (
            select 1 from pg_constraint
            where conname = 'homepage_cache_media_type_check'
              and conrelid = 'public.homepage_cache'::regclass
        ) then
            alter table public.homepage_cache
                add constraint homepage_cache_media_type_check check (media_type in ('movie', 'tv'));
        end if;
    end if;
end $$;

-- Ensure RLS stays enabled on all touched tables.
alter table public.movies enable row level security;
alter table public.user_favourites enable row level security;
alter table public.user_watchlists enable row level security;

do $$
begin
    if to_regclass('public.homepage_cache') is not null then
        alter table public.homepage_cache enable row level security;
    end if;
end $$;
