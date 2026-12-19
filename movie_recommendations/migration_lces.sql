-- LEEP Cinematic Excellence Score background collection and calculation.
-- Additive and repeatable: preserves existing movie, score, and user data.
-- Do not run until the migration is reviewed and approved.

do $$
begin
    if to_regclass('public.cinematic_scores') is null
       or to_regclass('public.movies') is null then
        raise exception 'Run the existing Leep schema migrations before migration_lces.sql.';
    end if;

    if exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'cinematic_scores'
          and column_name = 'music'
    ) and not exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'cinematic_scores'
          and column_name = 'audience'
    ) then
        alter table public.cinematic_scores rename column music to audience;
    elsif exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'cinematic_scores'
          and column_name = 'music'
    ) and exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'cinematic_scores'
          and column_name = 'audience'
    ) then
        raise exception 'Both music and audience columns exist; review cinematic_scores before migrating.';
    elsif not exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'cinematic_scores'
          and column_name = 'audience'
    ) then
        raise exception 'cinematic_scores needs an audience column before LCES can be enabled.';
    end if;
end $$;

alter table public.cinematic_scores
    add column if not exists audience_confidence_status text not null default 'provisional',
    add column if not exists audience_confidence_details jsonb not null default '{}'::jsonb,
    add column if not exists audience_updated_at timestamptz;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'cinematic_scores_audience_confidence_status_check'
          and conrelid = 'public.cinematic_scores'::regclass
    ) then
        alter table public.cinematic_scores
            add constraint cinematic_scores_audience_confidence_status_check
            check (audience_confidence_status in ('provisional', 'established'));
    end if;
end $$;

create table if not exists public.movie_audience_reviews (
    movie_id bigint not null references public.movies,
    tmdb_review_id text not null,
    author_name text,
    review_url text,
    review_text text not null,
    author_rating numeric(3,1) check (author_rating between 0 and 10),
    review_created_at timestamptz,
    sentiment text check (sentiment in ('positive', 'negative', 'neutral', 'mixed')),
    sentiment_model text,
    sentiment_prompt_version text,
    sentiment_analyzed_at timestamptz,
    collected_at timestamptz not null default now(),
    primary key (movie_id, tmdb_review_id)
);

create index if not exists movie_audience_reviews_unanalyzed
    on public.movie_audience_reviews (movie_id, collected_at)
    where sentiment is null;

create or replace function public.set_lces_review_sentiments(
    p_movie_id bigint,
    p_review_rows jsonb,
    p_model text,
    p_prompt_version text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    updated_count integer;
begin
    update public.movie_audience_reviews r
    set sentiment = incoming.sentiment,
        sentiment_model = p_model,
        sentiment_prompt_version = p_prompt_version,
        sentiment_analyzed_at = now()
    from jsonb_to_recordset(coalesce(p_review_rows, '[]'::jsonb))
        as incoming(tmdb_review_id text, sentiment text)
    where r.movie_id = p_movie_id
      and r.tmdb_review_id = incoming.tmdb_review_id
      and r.sentiment is null
      and incoming.sentiment in ('positive', 'negative', 'neutral', 'mixed');

    get diagnostics updated_count = row_count;
    return updated_count;
end $$;

create table if not exists public.movie_rating_snapshots (
    movie_id bigint not null references public.movies,
    captured_on date not null,
    vote_average numeric(4,2) not null check (vote_average between 0 and 10),
    vote_count bigint not null check (vote_count >= 0),
    captured_at timestamptz not null default now(),
    primary key (movie_id, captured_on)
);

create index if not exists movie_rating_snapshots_history
    on public.movie_rating_snapshots (movie_id, captured_on desc);

create table if not exists public.lces_movie_state (
    movie_id bigint primary key references public.movies,
    last_rating_refresh_at timestamptz,
    last_reviews_refresh_at timestamptz,
    last_score_updated_at timestamptz,
    next_attempt_at timestamptz,
    review_page_cursor integer not null default 1 check (review_page_cursor > 0),
    updated_at timestamptz not null default now()
);

alter table public.lces_movie_state
    add column if not exists next_attempt_at timestamptz;

create table if not exists public.lces_job_queue (
    id bigint generated always as identity primary key,
    movie_id bigint not null references public.movies,
    status text not null default 'queued'
        check (status in ('queued', 'running', 'succeeded', 'failed')),
    attempt_count integer not null default 0 check (attempt_count >= 0),
    max_attempts integer not null default 5 check (max_attempts > 0),
    run_after timestamptz not null default now(),
    lease_owner text,
    lease_until timestamptz,
    last_error text,
    started_at timestamptz,
    completed_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists lces_job_one_active_per_movie
    on public.lces_job_queue (movie_id)
    where status in ('queued', 'running');

create index if not exists lces_job_claim
    on public.lces_job_queue (status, run_after, created_at);

create index if not exists lces_job_expired_lease
    on public.lces_job_queue (lease_until)
    where status = 'running';

alter table public.movie_audience_reviews enable row level security;
alter table public.movie_rating_snapshots enable row level security;
alter table public.lces_movie_state enable row level security;
alter table public.lces_job_queue enable row level security;

grant select, insert, update, delete
    on public.movie_audience_reviews,
       public.movie_rating_snapshots,
       public.lces_movie_state,
       public.lces_job_queue
    to service_role;

grant usage, select on sequence public.lces_job_queue_id_seq to service_role;

create or replace function public.enqueue_due_lces_jobs(p_limit integer default 250)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    queued_count integer;
begin
    insert into public.lces_movie_state (movie_id)
    select s.movie_id
    from public.cinematic_scores s
    join public.movies m on m.id = s.movie_id
    where m.tmdb_id is not null
      and s.is_published
    on conflict (movie_id) do nothing;

    with due_movies as (
        select s.movie_id
        from public.cinematic_scores s
        join public.movies m on m.id = s.movie_id
        join public.lces_movie_state st on st.movie_id = s.movie_id
        where m.tmdb_id is not null
          and s.is_published
          and (
              st.last_rating_refresh_at is null
              or st.last_rating_refresh_at <= now() - interval '24 hours'
              or st.last_reviews_refresh_at is null
              or st.last_reviews_refresh_at <= now() - interval '3 days'
              or s.updated_at > coalesce(st.last_score_updated_at, '-infinity'::timestamptz)
              or exists (
                  select 1
                  from public.movie_audience_reviews r
                  where r.movie_id = s.movie_id
                    and r.sentiment is null
              )
          )
          and (st.next_attempt_at is null or st.next_attempt_at <= now())
          and not exists (
              select 1
              from public.lces_job_queue q
              where q.movie_id = s.movie_id
                and q.status in ('queued', 'running')
          )
        order by coalesce(st.last_reviews_refresh_at, '-infinity'::timestamptz),
                 s.updated_at asc
        limit least(greatest(coalesce(p_limit, 250), 1), 1000)
    )
    insert into public.lces_job_queue (movie_id)
    select movie_id from due_movies
    on conflict (movie_id) where status in ('queued', 'running') do nothing;

    get diagnostics queued_count = row_count;
    return queued_count;
end $$;

create or replace function public.claim_lces_job(
    p_lease_owner text,
    p_lease_seconds integer default 7200
)
returns table (job_id bigint, movie_id bigint, attempt_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
    picked public.lces_job_queue%rowtype;
begin
    with expired_jobs as (
        update public.lces_job_queue
        set status = case when attempt_count >= max_attempts then 'failed' else 'queued' end,
            run_after = case
                when attempt_count >= max_attempts then now() + interval '24 hours'
                else now() + make_interval(
                    secs => least(86400, 30 * power(2, greatest(attempt_count - 1, 0))::integer)
                )
            end,
            lease_owner = null,
            lease_until = null,
            last_error = coalesce(last_error, 'lease expired'),
            completed_at = case when attempt_count >= max_attempts then now() else null end,
            updated_at = now()
        where status = 'running'
          and (lease_until is null or lease_until <= now())
        returning movie_id, run_after
    )
    update public.lces_movie_state st
    set next_attempt_at = expired_jobs.run_after,
        updated_at = now()
    from expired_jobs
    where st.movie_id = expired_jobs.movie_id;

    select q.*
    into picked
    from public.lces_job_queue q
    where q.status = 'queued'
      and q.run_after <= now()
      and q.attempt_count < q.max_attempts
    order by q.run_after, q.created_at
    for update skip locked
    limit 1;

    if not found then
        return;
    end if;

    update public.lces_job_queue q
    set status = 'running',
        lease_owner = p_lease_owner,
        lease_until = now() + make_interval(secs => least(greatest(p_lease_seconds, 60), 7200)),
        attempt_count = q.attempt_count + 1,
        started_at = coalesce(q.started_at, now()),
        updated_at = now()
    where q.id = picked.id;

    return query
    select picked.id, picked.movie_id, picked.attempt_count + 1;
end $$;

create or replace function public.finish_lces_job(
    p_job_id bigint,
    p_lease_owner text,
    p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    current_job public.lces_job_queue%rowtype;
    retry_at timestamptz;
begin
    select * into current_job
    from public.lces_job_queue
    where id = p_job_id
      and status = 'running'
      and lease_owner = p_lease_owner
    for update;

    if not found then
        raise exception 'LCES job lease was lost';
    end if;

    if p_error is null then
        update public.lces_movie_state
        set next_attempt_at = null,
            updated_at = now()
        where movie_id = current_job.movie_id;

        update public.lces_job_queue
        set status = 'succeeded',
            lease_owner = null,
            lease_until = null,
            last_error = null,
            completed_at = now(),
            updated_at = now()
        where id = p_job_id;
    elsif current_job.attempt_count >= current_job.max_attempts then
        retry_at := now() + interval '24 hours';
        update public.lces_movie_state
        set next_attempt_at = retry_at,
            updated_at = now()
        where movie_id = current_job.movie_id;

        update public.lces_job_queue
        set status = 'failed',
            lease_owner = null,
            lease_until = null,
            last_error = left(p_error, 500),
            completed_at = now(),
            updated_at = now()
        where id = p_job_id;
    else
        retry_at := now() + make_interval(
            secs => least(86400, 30 * power(2, greatest(current_job.attempt_count - 1, 0))::integer)
        );
        update public.lces_movie_state
        set next_attempt_at = retry_at,
            updated_at = now()
        where movie_id = current_job.movie_id;

        update public.lces_job_queue
        set status = 'queued',
            run_after = retry_at,
            lease_owner = null,
            lease_until = null,
            last_error = left(p_error, 500),
            updated_at = now()
        where id = p_job_id;
    end if;
end $$;

revoke all on function public.enqueue_due_lces_jobs(integer) from public;
revoke all on function public.claim_lces_job(text, integer) from public;
revoke all on function public.finish_lces_job(bigint, text, text) from public;

grant execute on function public.enqueue_due_lces_jobs(integer) to service_role;
grant execute on function public.claim_lces_job(text, integer) to service_role;
grant execute on function public.finish_lces_job(bigint, text, text) to service_role;
revoke all on function public.set_lces_review_sentiments(bigint, jsonb, text, text) from public;
grant execute on function public.set_lces_review_sentiments(bigint, jsonb, text, text) to service_role;
