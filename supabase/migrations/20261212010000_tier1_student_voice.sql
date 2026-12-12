-- Tier 1 (Dec 12, 2026): tracker/tombstone cloud columns, student
-- verification (quarterly), voice-minute usage caps. Idempotent.
-- Apply in Supabase SQL Editor after the Tier 0 migration.

alter table public.practice_data
  add column if not exists tracker jsonb not null default '[]'::jsonb,
  add column if not exists tombstones jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz;

-- Student status: verified academic email, re-verified quarterly (92 days).
create table if not exists public.student_verifications (
  user_id uuid primary key,
  student_email text not null,
  verified_at timestamptz not null default now(),
  next_due_at timestamptz not null default (now() + interval '92 days'),
  status text not null default 'verified' check (status in ('verified','expired','revoked'))
);
alter table public.student_verifications enable row level security;
drop policy if exists "student_verifications read own" on public.student_verifications;
create policy "student_verifications read own"
  on public.student_verifications for select
  using (auth.uid() = user_id);
-- Writes are service-role only (server verifies academic domain + confirmed email).

-- Voice usage ledger: one row per user per month, minutes reserved at
-- session start (client caps sessions at 15 minutes).
create table if not exists public.voice_usage (
  user_id uuid not null,
  month text not null, -- YYYY-MM (UTC)
  minutes_reserved integer not null default 0,
  sessions integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, month)
);
alter table public.voice_usage enable row level security;
drop policy if exists "voice_usage read own" on public.voice_usage;
create policy "voice_usage read own"
  on public.voice_usage for select
  using (auth.uid() = user_id);
-- Writes are service-role only (ElevenLabs edge function reserves minutes).

-- Semester pass / student plan markers on the entitlement row.
alter table public.subscriptions
  add column if not exists plan_kind text not null default 'pro'
    check (plan_kind in ('pro','student','semester'));

revoke all on public.student_verifications from anon, authenticated;
grant select on public.student_verifications to authenticated;
grant select, insert, update, delete on public.student_verifications to service_role;
revoke all on public.voice_usage from anon, authenticated;
grant select on public.voice_usage to authenticated;
grant select, insert, update, delete on public.voice_usage to service_role;
