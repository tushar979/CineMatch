-- Leep central public homepage snapshot table.
-- Safe to run multiple times in Supabase SQL Editor.

create table if not exists public.homepage_snapshots (
    id text primary key,
    version integer not null default 1,
    hero jsonb not null default '{}'::jsonb,
    sections jsonb not null default '{}'::jsonb,
    section_updated_at jsonb not null default '{}'::jsonb,
    generated_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.homepage_snapshots enable row level security;

drop policy if exists read_public_homepage_snapshot on public.homepage_snapshots;
create policy read_public_homepage_snapshot on public.homepage_snapshots
    for select using (true);

grant select on public.homepage_snapshots to anon, authenticated;
grant select, insert, update, delete on public.homepage_snapshots to service_role;
