-- Tier 2 (Dec 12, 2026): addictive-layer engagement state (XP ledger,
-- streak activity days, daily-quest completions, gap checklist, live-job
-- shortlist) as one user-scoped jsonb column on practice_data.
-- Idempotent. Apply in Supabase SQL Editor after the Tier 1 migration.
-- The client degrades gracefully (Tier 1 shape) until this is applied.

alter table public.practice_data
  add column if not exists engagement jsonb not null default '{}'::jsonb
    check (jsonb_typeof(engagement) = 'object');

-- RLS: practice_data already has own-row select/insert/update/delete
-- policies for authenticated users (initial migration); the new column
-- inherits them. Re-assert RLS is on; never add anon policies.
alter table public.practice_data enable row level security;
