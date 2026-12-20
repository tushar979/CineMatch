-- Supabase Auth profiles table, RLS policies, and signup trigger.
-- Do NOT run automatically; review and run in Supabase SQL Editor.
--
-- Why a database trigger (or frontend upsert after verified session) is safer:
-- A `security definer` trigger on `auth.users` or an authenticated-only RLS policy
-- ensures `role` always defaults to 'user' and cannot be escalated by client requests,
-- while keeping `date_of_birth` private to the owning user.

create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    full_name text check (full_name is null or char_length(btrim(full_name)) between 2 and 60),
    username text check (username is null or username ~ '^[A-Za-z0-9_]{3,20}$'),
    date_of_birth date check (
        date_of_birth is null
        or (
            date_of_birth >= date '1900-01-01'
            and date_of_birth <= (current_date - interval '13 years')::date
        )
    ),
    avatar_url text check (
        avatar_url is null
        or avatar_url ~ '^https://(lh3\.googleusercontent\.com|[a-z0-9-]+\.supabase\.co)/'
    ),
    preferred_industries text[] not null default '{}',
    default_industry text not null default 'All',
    role text not null default 'user' check (role in ('user', 'admin')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists profiles_username_lower_uidx
    on public.profiles (lower(username))
    where username is not null;

alter table public.profiles enable row level security;

revoke all on public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
    on public.profiles
    for select
    to authenticated
    using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
    on public.profiles
    for insert
    to authenticated
    with check (auth.uid() = id and role = 'user');

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
    on public.profiles
    for update
    to authenticated
    using (auth.uid() = id)
    with check (auth.uid() = id and role = (select p.role from public.profiles p where p.id = auth.uid()));

create or replace function public.handle_new_supabase_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    meta_avatar text;
begin
    meta_avatar := coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture');
    if meta_avatar is not null and meta_avatar !~ '^https://(lh3\.googleusercontent\.com|[a-z0-9-]+\.supabase\.co)/' then
        meta_avatar := null;
    end if;

    insert into public.profiles (id, full_name, avatar_url)
    values (
        new.id,
        nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', '')), ''),
        meta_avatar
    )
    on conflict (id) do update
    set avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
        updated_at = now();

    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_supabase_user();

-- ============================================================================
-- ROLLBACK (uncomment and run only if reverting this migration)
-- ============================================================================
-- drop trigger if exists on_auth_user_created on auth.users;
-- drop function if exists public.handle_new_supabase_user();
-- drop policy if exists "Users can update own profile" on public.profiles;
-- drop policy if exists "Users can insert own profile" on public.profiles;
-- drop policy if exists "Users can read own profile" on public.profiles;
-- drop index if exists public.profiles_username_lower_uidx;
-- drop table if exists public.profiles;
