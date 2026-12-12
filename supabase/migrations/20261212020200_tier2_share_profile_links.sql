-- Tier 2 (Dec 12, 2026): profile link fields + shareable score/resume
-- links. Idempotent. Apply in the Supabase SQL Editor after the Tier 1
-- migration. See docs/tier2-setup.md.
--
-- Profile links are user-pasted URLs (https-only, brand-host checked in
-- the app; length-capped here). share_profile_links is the explicit
-- opt-in that lets those links appear on a public share page; default
-- off, so existing profiles publish nothing new.
--
-- share_links stores an immutable snapshot the owner chose to publish,
-- keyed by the SHA-256 hash of a random token (the raw token is shown
-- once and never stored). Owners read/revoke their own rows through the
-- server (service role); anon gets nothing — the public share page reads
-- through a server function that checks hash + revoked/expired.

alter table public.profiles
  add column if not exists linkedin_url text not null default ''
    check (char_length(linkedin_url) <= 500),
  add column if not exists indeed_url text not null default ''
    check (char_length(indeed_url) <= 500),
  add column if not exists handshake_url text not null default ''
    check (char_length(handshake_url) <= 500),
  add column if not exists portfolio_url text not null default ''
    check (char_length(portfolio_url) <= 500),
  add column if not exists share_profile_links boolean not null default false;

-- Tier 0 narrowed authenticated insert/update to named columns (to
-- protect plan/stripe mirrors); extend that grant to the new fields.
grant insert (
  linkedin_url, indeed_url, handshake_url, portfolio_url, share_profile_links
) on public.profiles to authenticated;
grant update (
  linkedin_url, indeed_url, handshake_url, portfolio_url, share_profile_links
) on public.profiles to authenticated;

create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  label text not null default '' check (char_length(label) <= 80),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object')
    check (pg_column_size(snapshot) <= 65536),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

create index if not exists share_links_user_idx
  on public.share_links (user_id, created_at desc);

alter table public.share_links enable row level security;

drop policy if exists "share_links read own" on public.share_links;
create policy "share_links read own"
  on public.share_links for select
  to authenticated
  using ((select auth.uid()) = user_id);
-- No insert/update/delete policies: writes are service-role only, so a
-- client can never mint a link for another user or un-revoke its own.

revoke all on public.share_links from anon, authenticated;
grant select on public.share_links to authenticated;
grant select, insert, update, delete on public.share_links to service_role;

notify pgrst, 'reload schema';
