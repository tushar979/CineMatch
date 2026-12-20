-- Automatic Provisional LEEP Score schema extension.
-- Additive and repeatable: preserves existing movie, score, and user data.
-- Run manually in Supabase after review.

alter table public.cinematic_scores
    add column if not exists method_version text,
    add column if not exists score_status text not null default 'Verified',
    add column if not exists inputs_used jsonb not null default '{}'::jsonb,
    add column if not exists critic_estimate jsonb,
    add column if not exists confidence_label text,
    add column if not exists updated_at timestamptz not null default now();

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'cinematic_scores_score_status_check'
          and conrelid = 'public.cinematic_scores'::regclass
    ) then
        alter table public.cinematic_scores
            add constraint cinematic_scores_score_status_check
            check (score_status in ('Provisional', 'Verified'));
    end if;
end $$;
