-- Ensure public.profiles has preferred_industries and default_industry with strict RLS.
-- Safe to run repeatedly in Supabase SQL Editor. Do not run automatically.

create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    full_name text,
    username text,
    date_of_birth date,
    avatar_url text,
    preferred_industries text[] not null default '{}',
    default_industry text not null default 'All',
    role text not null default 'user' check (role in ('user', 'admin')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.profiles
    add column if not exists preferred_industries text[] not null default '{}',
    add column if not exists default_industry text not null default 'All',
    add column if not exists updated_at timestamptz not null default now();

alter table public.profiles enable row level security;

revoke all on public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.profiles to service_role;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
    on public.profiles
    for select
    to authenticated
    using (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
    on public.profiles
    for update
    to authenticated
    using (auth.uid() = id)
    with check (auth.uid() = id);

-- ============================================================================
-- ROLLBACK (uncomment and run only if reverting this migration)
-- ============================================================================
-- drop policy if exists "Users can update own profile" on public.profiles;
-- drop policy if exists "Users can read own profile" on public.profiles;
-- alter table public.profiles
--     drop column if exists default_industry,
--     drop column if exists preferred_industries;
