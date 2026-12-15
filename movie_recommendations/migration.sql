-- Leep migration 1. Paste into Supabase > SQL Editor and click Run. Safe to run more than once.
-- It changes tables created by schema.sql. It refuses to touch cinematic_scores if scores already exist.

-- 1. Scores: "Music & Sound" becomes "Audience Appreciation"; add explanation, publishing and provisional flag.
do $$
begin
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'cinematic_scores' and column_name = 'music') then
        if (select count(*) from public.cinematic_scores) > 0 then
            raise exception 'cinematic_scores already has rows. Stop and ask before changing it.';
        end if;
        alter table public.cinematic_scores drop column final_score;
        alter table public.cinematic_scores rename column music to audience;
    end if;
end $$;

alter table public.cinematic_scores
    add column if not exists explanation text,
    add column if not exists is_published boolean not null default false,
    add column if not exists audience_provisional boolean not null default false;

alter table public.cinematic_scores
    add column if not exists final_score numeric(5,2) generated always as (
        story * 2 + direction * 2 + cinematography * 1.5 + acting * 1.5 + originality + audience + impact
    ) stored;

-- 2. Editor's Choice: display order and publication date.
alter table public.editors_choice
    add column if not exists position integer not null default 0,
    add column if not exists publish_date date;

-- 3. Hidden Gems: automatic / featured / excluded, with the eligibility score and a description.
alter table public.hidden_gems
    add column if not exists status text not null default 'auto' check (status in ('auto', 'featured', 'excluded')),
    add column if not exists eligibility numeric(6,2),
    add column if not exists description text;

-- 4. Cache of OMDb ratings, so the daily request limit is not wasted. Only facts from OMDb are stored.
create table if not exists public.omdb_cache (
    imdb_id text primary key,
    imdb_rating numeric(3,1),
    imdb_votes integer,
    rotten_tomatoes integer,
    metascore integer,
    awards text,
    checked_at timestamptz not null default now()
);

-- 5. Hand changes to the automatic World Cinema and Indian Cinema lists.
create table if not exists public.collection_items (
    id bigint generated always as identity primary key,
    collection text not null check (collection in ('World Cinema', 'Indian Cinema')),
    movie_id bigint not null references public.movies on delete cascade,
    action text not null default 'add' check (action in ('add', 'hide')),
    position integer not null default 0,
    created_at timestamptz not null default now(),
    unique (collection, movie_id)
);

-- 6. Settings such as the Hidden Gems thresholds and when discovery last ran.
create table if not exists public.site_settings (
    key text primary key,
    value jsonb not null,
    updated_at timestamptz not null default now()
);

-- Security: row level security is on for every new table; the public key can only read published things.
alter table public.omdb_cache enable row level security;
alter table public.collection_items enable row level security;
alter table public.site_settings enable row level security;

drop policy if exists read_published on public.cinematic_scores;
create policy read_published on public.cinematic_scores for select using (is_published);
drop policy if exists read_published on public.hidden_gems;
create policy read_published on public.hidden_gems for select using (is_published and status <> 'excluded');
drop policy if exists read_added on public.collection_items;
create policy read_added on public.collection_items for select using (action = 'add');

grant select on public.collection_items to anon, authenticated;
grant select, insert, update, delete on public.omdb_cache, public.collection_items, public.site_settings to service_role;

create index if not exists editors_order on public.editors_choice (position);
create index if not exists gems_status on public.hidden_gems (status, is_published);
create index if not exists collection_lookup on public.collection_items (collection, position);