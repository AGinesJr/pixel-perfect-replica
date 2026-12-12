-- Tier 3 (Dec 12, 2026): application tracker as its own user-scoped
-- table (was a JSONB blob on practice_data since Tier 1). One row per
-- (user, entry); deletions are tombstone rows (deleted_at set) so a
-- delete propagates across devices instead of resurrecting from a stale
-- local copy. Idempotent. Apply in the Supabase SQL Editor after the
-- Tier 2 migrations. The client degrades gracefully (Tier 1 JSONB copy)
-- until this is applied, and backfills local entries on first sync.

create table if not exists public.tracker_entries (
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_id text not null check (char_length(entry_id) between 1 and 200),
  title text not null default '' check (char_length(title) <= 160),
  company text not null default '' check (char_length(company) <= 160),
  url text check (url is null or (char_length(url) <= 1000 and url ~* '^https?://')),
  stage text not null default 'Saved' check (stage in (
    'Saved', 'Applied', 'Screening', 'Interview',
    'Offer', 'Accepted', 'Rejected', 'Withdrawn'
  )),
  notes text check (notes is null or char_length(notes) <= 2000),
  -- Client-side last-edit time; drives last-write-wins merge.
  entry_updated_at timestamptz not null default now(),
  -- Tombstone marker: non-null means the user deleted this entry.
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, entry_id)
);

create index if not exists tracker_entries_user_stage_idx
  on public.tracker_entries (user_id, stage)
  where deleted_at is null;
create index if not exists tracker_entries_user_updated_idx
  on public.tracker_entries (user_id, entry_updated_at desc);

drop trigger if exists tracker_entries_set_updated_at on public.tracker_entries;
create trigger tracker_entries_set_updated_at
before update on public.tracker_entries
for each row execute function public.set_updated_at();

-- RLS: read-own / write-own for authenticated users; no anon access.
-- Service role bypasses RLS for support/backfill tooling, same pattern
-- as the Tier 0/1/2 tables.
alter table public.tracker_entries enable row level security;

drop policy if exists "tracker_entries read own" on public.tracker_entries;
create policy "tracker_entries read own"
  on public.tracker_entries for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "tracker_entries insert own" on public.tracker_entries;
create policy "tracker_entries insert own"
  on public.tracker_entries for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "tracker_entries update own" on public.tracker_entries;
create policy "tracker_entries update own"
  on public.tracker_entries for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "tracker_entries delete own" on public.tracker_entries;
create policy "tracker_entries delete own"
  on public.tracker_entries for delete
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.tracker_entries from anon, authenticated;
grant select, insert, update, delete on public.tracker_entries to authenticated;
grant select, insert, update, delete on public.tracker_entries to service_role;

-- One-time backfill from the Tier 1 JSONB copy (live entries plus
-- tombstone ids). Skipped silently if the Tier 1 column is absent;
-- on conflict do nothing so re-running never clobbers newer rows.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'practice_data'
      and column_name = 'tracker'
  ) then
    insert into public.tracker_entries
      (user_id, entry_id, title, company, url, stage, notes, entry_updated_at)
    select
      pd.user_id,
      left(entry ->> 'id', 200),
      left(coalesce(entry ->> 'title', ''), 160),
      left(coalesce(entry ->> 'company', ''), 160),
      case when entry ->> 'url' ~* '^https?://' then left(entry ->> 'url', 1000) end,
      case when entry ->> 'stage' in (
        'Saved', 'Applied', 'Screening', 'Interview',
        'Offer', 'Accepted', 'Rejected', 'Withdrawn'
      ) then entry ->> 'stage' else 'Saved' end,
      nullif(left(coalesce(entry ->> 'notes', ''), 2000), ''),
      coalesce(nullif(entry ->> 'updatedAt', '')::timestamptz, now())
    from public.practice_data pd
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(pd.tracker) = 'array' then pd.tracker else '[]'::jsonb end
    ) as entry
    where coalesce(entry ->> 'id', '') <> ''
      and coalesce(entry ->> 'title', '') <> ''
    on conflict (user_id, entry_id) do nothing;

    insert into public.tracker_entries
      (user_id, entry_id, entry_updated_at, deleted_at)
    select
      pd.user_id,
      left(tombstone_id, 200),
      now(),
      now()
    from public.practice_data pd
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(pd.tombstones -> 'tracker') = 'array'
        then pd.tombstones -> 'tracker' else '[]'::jsonb end
    ) as tombstone_id
    where tombstone_id <> ''
    on conflict (user_id, entry_id) do nothing;
  end if;
exception
  when others then
    -- A malformed legacy timestamp must not block the migration; the
    -- client backfills from localStorage on first sync either way.
    raise notice 'tracker backfill skipped: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
