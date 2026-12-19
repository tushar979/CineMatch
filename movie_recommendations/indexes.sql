-- Optional speed-ups. Safe to run more than once. Supabase -> SQL Editor -> New query -> paste -> Run.
-- Title search over the movies the site has saved (admin Movies tab, picks, gems).
create extension if not exists pg_trgm;
create index if not exists movies_title_trgm on public.movies using gin (title gin_trgm_ops);
create index if not exists hidden_gems_status on public.hidden_gems (status, is_published);
create index if not exists editors_choice_order on public.editors_choice (is_published, position);
create index if not exists collection_items_collection on public.collection_items (collection, position);