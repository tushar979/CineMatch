-- Non-destructive migration plan: map legacy Auth0 text user IDs to Supabase auth.users UUIDs by email.
-- Do NOT run automatically; review in Supabase SQL Editor before running.
-- Preserves all existing Auth0 rows without deleting or overwriting old IDs.

alter table if exists public.users
    add column if not exists supabase_user_id uuid references auth.users(id);

alter table if exists public.user_favourites
    add column if not exists supabase_user_id uuid references auth.users(id);

alter table if exists public.user_watchlists
    add column if not exists supabase_user_id uuid references auth.users(id);

alter table if exists public.cinematic_scores
    add column if not exists supabase_user_id uuid references auth.users(id);

alter table if exists public.recommendation_cache
    add column if not exists supabase_user_id uuid references auth.users(id);

-- Map public.users rows to auth.users by case-insensitive email.
update public.users u
set supabase_user_id = au.id
from auth.users au
where u.supabase_user_id is null
  and u.email is not null
  and lower(u.email) = lower(au.email);

-- Propagate mapped supabase_user_id into child tables.
update public.user_favourites f
set supabase_user_id = u.supabase_user_id
from public.users u
where f.supabase_user_id is null
  and f.user_id = u.id
  and u.supabase_user_id is not null;

update public.user_watchlists w
set supabase_user_id = u.supabase_user_id
from public.users u
where w.supabase_user_id is null
  and w.user_id = u.id
  and u.supabase_user_id is not null;

update public.recommendation_cache r
set supabase_user_id = u.supabase_user_id
from public.users u
where r.supabase_user_id is null
  and r.user_id = u.id
  and u.supabase_user_id is not null;

-- Copy legacy profile preferences into public.profiles where not yet populated.
insert into public.profiles (id, full_name, username, date_of_birth, preferred_industries, default_industry, role)
select
    u.supabase_user_id,
    u.full_name,
    u.username,
    u.date_of_birth,
    coalesce(u.preferred_industries, '{}'),
    coalesce(u.default_industry, 'All'),
    coalesce(u.role, 'user')
from public.users u
where u.supabase_user_id is not null
on conflict (id) do update
set preferred_industries = case
        when array_length(public.profiles.preferred_industries, 1) is null then excluded.preferred_industries
        else public.profiles.preferred_industries
    end,
    default_industry = case
        when public.profiles.default_industry = 'All' then excluded.default_industry
        else public.profiles.default_industry
    end;

-- ============================================================================
-- ROLLBACK (uncomment and run only if reverting this migration plan)
-- ============================================================================
-- alter table if exists public.recommendation_cache drop column if exists supabase_user_id;
-- alter table if exists public.cinematic_scores drop column if exists supabase_user_id;
-- alter table if exists public.user_watchlists drop column if exists supabase_user_id;
-- alter table if exists public.user_favourites drop column if exists supabase_user_id;
-- alter table if exists public.users drop column if exists supabase_user_id;
