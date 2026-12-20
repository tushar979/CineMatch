-- Bug reports table with RLS and no anonymous access.
-- Do NOT run automatically; review and run in Supabase SQL Editor.

create table if not exists public.bug_reports (
    id bigint generated always as identity primary key,
    user_id text not null,
    title text not null check (char_length(btrim(title)) between 5 and 100),
    description text not null check (char_length(btrim(description)) between 20 and 2000),
    category text not null check (category in ('UI', 'Search', 'Login', 'Movies', 'Other')),
    page_url text not null default '',
    user_agent text not null default '',
    screen_size text not null default '',
    screenshot_ref text,
    status text not null default 'new' check (status in ('new', 'seen', 'fixed')),
    created_at timestamptz not null default now()
);

create index if not exists bug_reports_created_idx
    on public.bug_reports (created_at desc);

alter table public.bug_reports enable row level security;

revoke all on public.bug_reports from anon;
grant select, insert on public.bug_reports to authenticated;

drop policy if exists "Users can insert own bug reports" on public.bug_reports;
create policy "Users can insert own bug reports"
    on public.bug_reports
    for insert
    to authenticated
    with check (auth.uid()::text = user_id);

drop policy if exists "Users can read own bug reports" on public.bug_reports;
create policy "Users can read own bug reports"
    on public.bug_reports
    for select
    to authenticated
    using (auth.uid()::text = user_id);

-- ============================================================================
-- ROLLBACK (uncomment and run only if reverting this migration)
-- ============================================================================
-- drop policy if exists "Users can read own bug reports" on public.bug_reports;
-- drop policy if exists "Users can insert own bug reports" on public.bug_reports;
-- drop index if exists public.bug_reports_created_idx;
-- drop table if exists public.bug_reports;
