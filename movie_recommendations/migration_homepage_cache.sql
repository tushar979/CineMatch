-- Cache table for pre-fetched Home genre sections and actor spotlights.
-- Safe to run multiple times in Supabase SQL Editor. No deletes.

create table if not exists public.homepage_cache (
    cache_key text primary key,
    payload jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

alter table public.homepage_cache enable row level security;

drop policy if exists read_public_homepage_cache on public.homepage_cache;
create policy read_public_homepage_cache on public.homepage_cache
    for select using (true);

grant select on public.homepage_cache to anon, authenticated;
grant select, insert, update, delete on public.homepage_cache to service_role;
