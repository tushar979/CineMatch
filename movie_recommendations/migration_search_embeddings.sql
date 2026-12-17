-- CineMatch: search, embeddings, background jobs, metrics and cache migration
-- Safe to run repeatedly.
-- This migration does not delete or overwrite existing rows.
-- Existing schema and table names are preserved.

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

alter table public.movies
    add column if not exists embedding extensions.vector(768),
    add column if not exists embedding_model text,
    add column if not exists embedding_dimension integer,
    add column if not exists embedding_content_hash text,
    add column if not exists embedding_updated_at timestamptz;

do $$
declare
    existing_dimension text;
begin
    if exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'movies'
          and column_name = 'embedding'
    ) then
        select format_type(a.atttypid, a.atttypmod)
        into existing_dimension
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname = 'movies'
          and a.attname = 'embedding';

        if existing_dimension is not null
           and existing_dimension <> 'vector(768)'
        then
            raise exception
                'public.movies.embedding is incompatible: %, expected vector(768)',
                existing_dimension;
        end if;
    end if;
end $$;

create index if not exists movies_embedding_hnsw
    on public.movies using hnsw (embedding vector_cosine_ops)
    with (m = 16, ef_construction = 64);

create index if not exists movies_embedding_model
    on public.movies (embedding_model, embedding_updated_at);

create index if not exists movies_embedding_hash
    on public.movies (embedding_content_hash);

create index if not exists movies_title_trgm
    on public.movies using gin (title extensions.gin_trgm_ops);

create table if not exists public.background_jobs (
    id bigint generated always as identity primary key,
    job_type text not null check (
        job_type in ('movie_embedding', 'recommendations', 'movie_index')
    ),
    target_key text,
    status text not null default 'queued' check (
        status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
    ),
    payload jsonb not null default '{}'::jsonb,
    attempt_count integer not null default 0,
    max_attempts integer not null default 5,
    lease_owner text,
    lease_until timestamptz,
    last_error text,
    started_at timestamptz,
    completed_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists background_jobs_active_unique
    on public.background_jobs (job_type, target_key)
    where target_key is not null
      and status in ('queued', 'running');

create index if not exists background_jobs_status
    on public.background_jobs (status, updated_at);

create index if not exists background_jobs_lease
    on public.background_jobs (lease_until)
    where status = 'running';

create table if not exists public.movie_index_queue (
    movie_id bigint primary key references public.movies on delete cascade,
    source text not null check (
        source in (
            'trending',
            'popular',
            'editors_choice',
            'hidden_gem',
            'cinematic_vault',
            'remaining_catalogue'
        )
    ),
    priority integer not null,
    status text not null default 'pending' check (
        status in ('pending', 'running', 'indexed', 'failed')
    ),
    attempt_count integer not null default 0,
    lease_owner text,
    lease_until timestamptz,
    last_error text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists movie_index_queue_work
    on public.movie_index_queue (status, priority, created_at);

create table if not exists public.search_cache (
    query_hash text not null,
    industry text not null default 'All',
    search_mode text not null check (
        search_mode in ('exact', 'semantic', 'fallback')
    ),
    result_json jsonb not null default '[]'::jsonb,
    hit_count bigint not null default 0,
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (query_hash, industry, search_mode)
);

create index if not exists search_cache_expiry
    on public.search_cache (expires_at);

create table if not exists public.recommendation_cache (
    user_id text not null references public.users on delete cascade,
    profile_hash text not null,
    industry text not null default 'All',
    recommendation_json jsonb not null default '[]'::jsonb,
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (user_id, profile_hash, industry)
);

create index if not exists recommendation_cache_expiry
    on public.recommendation_cache (expires_at);

alter table public.omdb_cache
    add column if not exists expires_at timestamptz,
    add column if not exists lookup_key text,
    add column if not exists rating_available boolean,
    add column if not exists response_status text;

update public.omdb_cache
set expires_at = coalesce(expires_at, checked_at + interval '7 days'),
    lookup_key = coalesce(lookup_key, 'imdb:' || imdb_id),
    rating_available = coalesce(rating_available, imdb_rating is not null),
    response_status = coalesce(
        response_status,
        case when imdb_rating is not null then 'found' else 'missing' end
    )
where expires_at is null
   or lookup_key is null
   or rating_available is null
   or response_status is null;

create unique index if not exists omdb_cache_lookup_key
    on public.omdb_cache (lookup_key)
    where lookup_key is not null;

create index if not exists omdb_cache_expiry
    on public.omdb_cache (expires_at);

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conname = 'omdb_cache_response_status_check'
          and conrelid = 'public.omdb_cache'::regclass
    ) then
        alter table public.omdb_cache
            add constraint omdb_cache_response_status_check
            check (response_status is null or response_status in (
                'found', 'missing', 'error', 'rate_limited', 'invalid_key'
            ));
    end if;
end $$;

create table if not exists public.search_events (
    id bigint generated always as identity primary key,
    normalized_query_hash text,
    industry text,
    search_mode text not null check (
        search_mode in ('exact', 'semantic', 'fallback')
    ),
    cache_hit boolean not null default false,
    success boolean not null default true,
    response_ms integer not null check (response_ms >= 0),
    result_count integer not null default 0 check (result_count >= 0),
    gemini_requests integer not null default 0 check (gemini_requests >= 0),
    tmdb_requests integer not null default 0 check (tmdb_requests >= 0),
    omdb_requests integer not null default 0 check (omdb_requests >= 0),
    failed_request_count integer not null default 0 check (failed_request_count >= 0),
    error_code text,
    created_at timestamptz not null default now()
);

create index if not exists search_events_created
    on public.search_events (created_at desc);

create index if not exists search_events_mode
    on public.search_events (search_mode, created_at desc);

create table if not exists public.api_usage_events (
    id bigint generated always as identity primary key,
    provider text not null check (provider in ('gemini', 'tmdb', 'omdb', 'supabase')),
    operation text not null,
    response_ms integer not null check (response_ms >= 0),
    success boolean not null default true,
    cache_hit boolean not null default false,
    failed_count integer not null default 0 check (failed_count >= 0),
    error_code text,
    created_at timestamptz not null default now()
);

create index if not exists api_usage_events_created
    on public.api_usage_events (provider, created_at desc);

alter table public.movies enable row level security;
alter table public.omdb_cache enable row level security;
alter table public.background_jobs enable row level security;
alter table public.movie_index_queue enable row level security;
alter table public.search_cache enable row level security;
alter table public.recommendation_cache enable row level security;
alter table public.search_events enable row level security;
alter table public.api_usage_events enable row level security;

grant select on public.movies to anon, authenticated;

grant select, insert, update, delete
    on public.omdb_cache,
       public.background_jobs,
       public.movie_index_queue,
       public.search_cache,
       public.recommendation_cache,
       public.search_events,
       public.api_usage_events
    to service_role;

create or replace function public.search_movies_exact(
    p_query text,
    p_limit integer default 20
)
returns table (
    movie_id bigint,
    app_id text,
    title text,
    release_year integer,
    poster_url text,
    match_rank real
)
language sql
stable
security definer
set search_path = public, extensions
as $$
    with query as (
        select btrim(lower(p_query)) as normalized
    )
    select
        m.id,
        m.app_id,
        m.title,
        m.release_year,
        m.poster_url,
        (
            case
                when lower(m.title) = q.normalized then 0.0
                when lower(m.title) like q.normalized || '%' then 1.0
                when lower(m.title) like '%' || q.normalized || '%' then 2.0
                else 3.0
            end
            - similarity(m.title, q.normalized)
        )::real as match_rank
    from public.movies m
    cross join query q
    where m.is_published
      and q.normalized <> ''
      and (
          lower(m.title) like '%' || q.normalized || '%'
          or similarity(m.title, q.normalized) >= 0.25
      )
    order by match_rank asc, m.updated_at desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

create or replace function public.match_movie_embeddings(
    p_query_embedding extensions.vector(768),
    p_match_count integer default 20
)
returns table (
    movie_id bigint,
    app_id text,
    title text,
    release_year integer,
    poster_url text,
    similarity_score double precision
)
language sql
stable
security definer
set search_path = public, extensions
as $$
    select
        m.id,
        m.app_id,
        m.title,
        m.release_year,
        m.poster_url,
        (1.0 - (m.embedding <=> p_query_embedding))::double precision
    from public.movies m
    where m.is_published
      and m.embedding is not null
      and m.embedding_model = 'gemini-embedding-001'
      and m.embedding_dimension = 768
    order by m.embedding <=> p_query_embedding
    limit least(greatest(coalesce(p_match_count, 20), 1), 50);
$$;

revoke all on function public.search_movies_exact(text, integer) from public;
revoke all on function public.match_movie_embeddings(extensions.vector(768), integer) from public;
grant execute on function public.search_movies_exact(text, integer)
    to anon, authenticated, service_role;
grant execute on function public.match_movie_embeddings(extensions.vector(768), integer)
    to anon, authenticated, service_role;

create or replace function public.claim_movie_index_job(
    p_lease_owner text,
    p_lease_seconds integer default 300
)
returns table (
    movie_id bigint,
    source text,
    priority integer,
    attempt_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
    picked record;
begin
    update public.movie_index_queue
    set status = 'pending',
        lease_owner = null,
        lease_until = null,
        updated_at = now()
    where status = 'running'
      and lease_until is not null
      and lease_until < now();

    update public.movie_index_queue
    set status = 'pending',
        lease_owner = null,
        lease_until = null,
        last_error = coalesce(last_error, 'lease expired'),
        updated_at = now()
    where status = 'running'
      and lease_until is null;

    select q.*
    into picked
    from public.movie_index_queue q
    where q.status = 'pending'
    order by q.priority asc, q.created_at asc
    for update skip locked
    limit 1;

    if picked.movie_id is null then
        return;
    end if;

    update public.movie_index_queue q
    set status = 'running',
        lease_owner = p_lease_owner,
        lease_until = now() + make_interval(secs => least(greatest(p_lease_seconds, 30), 3600)),
        attempt_count = q.attempt_count + 1,
        updated_at = now()
    where q.movie_id = picked.movie_id;

    return query
    select picked.movie_id,
           picked.source,
           picked.priority,
           picked.attempt_count + 1;
end $$;

revoke all on function public.claim_movie_index_job(text, integer) from public;
grant execute on function public.claim_movie_index_job(text, integer) to service_role;
