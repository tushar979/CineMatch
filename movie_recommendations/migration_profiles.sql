-- LEEP user profiles and industry preferences.
-- Extends the existing public.users table instead of creating a duplicate profiles table,
-- because public.users already holds the Auth0-derived primary key (id), role, and foreign-key
-- relationships for user_favourites, user_watchlists, cinematic_scores, and recommendation_cache.
-- Safe to run repeatedly. Do not run automatically; paste into Supabase SQL Editor when ready.

alter table public.users
    add column if not exists full_name text,
    add column if not exists username text,
    add column if not exists date_of_birth date,
    add column if not exists preferred_industries text[] not null default '{}',
    add column if not exists default_industry text not null default 'All',
    add column if not exists updated_at timestamptz not null default now();

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'users_full_name_length_check'
          and conrelid = 'public.users'::regclass
    ) then
        alter table public.users
            add constraint users_full_name_length_check
            check (full_name is null or char_length(btrim(full_name)) between 2 and 60);
    end if;

    if not exists (
        select 1 from pg_constraint
        where conname = 'users_username_format_check'
          and conrelid = 'public.users'::regclass
    ) then
        alter table public.users
            add constraint users_username_format_check
            check (username is null or username ~ '^[A-Za-z0-9_]{3,20}$');
    end if;

    if not exists (
        select 1 from pg_constraint
        where conname = 'users_dob_age_check'
          and conrelid = 'public.users'::regclass
    ) then
        alter table public.users
            add constraint users_dob_age_check
            check (
                date_of_birth is null
                or (
                    date_of_birth <= (current_date - interval '13 years')::date
                    and date_of_birth >= date '1900-01-01'
                )
            );
    end if;
end $$;

create unique index if not exists users_username_lower_unique
    on public.users (lower(username))
    where username is not null;

-- Security: Row Level Security with no public policies; only the server's service_role accesses users.
alter table public.users enable row level security;
revoke all on public.users from anon, authenticated;
grant select, insert, update, delete on public.users to service_role;

-- Rollback (commented out intentionally):
-- drop index if exists public.users_username_lower_unique;
-- alter table public.users
--     drop constraint if exists users_dob_age_check,
--     drop constraint if exists users_username_format_check,
--     drop constraint if exists users_full_name_length_check,
--     drop column if exists updated_at,
--     drop column if exists default_industry,
--     drop column if exists preferred_industries,
--     drop column if exists date_of_birth,
--     drop column if exists username,
--     drop column if exists full_name;
