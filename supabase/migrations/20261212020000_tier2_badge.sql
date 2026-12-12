-- Tier 2 badge (Dec 12, 2026): Badgester Workforce Readiness Badge v1.
--
-- One badge = general score + EVERY industry score >= threshold (70).
-- Badges expire 12 months after issue; owners can unpublish or permanently
-- revoke. Public verification is by unguessable slug only, through the
-- get_public_badge RPC: anon has NO direct table access, so published
-- badges cannot be enumerated. Owner rows are RLS-scoped; a guard trigger
-- makes scores/slug/dates immutable after issue and revocation one-way.
--
-- Open Badges 3.0 eligibility columns (recipient hash/salt, status-list
-- index, signed VC) are present from day one so signing can be switched on
-- later (domain + did:web + key) without a data migration. The raw
-- recipient email is never stored — only its salted SHA-256 hash.
--
-- Apply in the Supabase SQL Editor (or `supabase db push`) after the Tier 1
-- migration. Idempotent: safe to re-run. See docs/tier2-badge-setup.md.

create sequence if not exists public.badge_status_list_index_seq;

create table if not exists public.badges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Unguessable verification token/slug (128-bit base64url, client-generated).
  slug text not null unique check (slug ~ '^[A-Za-z0-9_-]{16,64}$'),
  display_name text not null default '' check (char_length(display_name) <= 160),
  general_score integer not null check (general_score between 0 and 100),
  -- [{industry, score, attempts}] — every industry at/above threshold.
  industry_scores jsonb not null check (jsonb_typeof(industry_scores) = 'array'),
  threshold integer not null default 70 check (threshold between 1 and 100),
  is_published boolean not null default false,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revocation_reason text check (char_length(revocation_reason) <= 500),
  -- Bitstring Status List position, assigned at issue.
  status_list_index bigint not null default nextval('public.badge_status_list_index_seq'),
  recipient_email_hash text,
  recipient_salt text,
  -- Signed Open Badges VC + compact JWS, written by the badge-sign edge
  -- function (service role) once issuer DID + key are configured.
  vc jsonb,
  vc_jwt text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > issued_at),
  check (jsonb_array_length(industry_scores) >= 1)
);

create index if not exists badges_user_idx on public.badges (user_id, issued_at desc);
create unique index if not exists badges_status_list_index_idx
  on public.badges (status_list_index);

-- Issue/expiry dates are server-forced: issued now, expires 12 months
-- later, whatever the client sent. Revocation/VC start empty.
create or replace function public.stamp_badge_issue()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.issued_at = now();
  new.expires_at = now() + interval '12 months';
  new.revoked_at = null;
  new.vc = null;
  new.vc_jwt = null;
  return new;
end;
$$;

drop trigger if exists badges_stamp_issue on public.badges;
create trigger badges_stamp_issue
before insert on public.badges
for each row execute function public.stamp_badge_issue();

drop trigger if exists badges_set_updated_at on public.badges;
create trigger badges_set_updated_at
before update on public.badges
for each row execute function public.set_updated_at();

-- Integrity guard: after issue, the credential facts cannot be rewritten
-- (not even by the owner), revocation cannot be undone, and the signed VC
-- can only be attached by the service role. Owners may toggle is_published,
-- set revoked_at once, and edit display_name/revocation_reason.
create or replace function public.guard_badge_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id <> old.user_id
     or new.slug <> old.slug
     or new.general_score <> old.general_score
     or new.industry_scores <> old.industry_scores
     or new.threshold <> old.threshold
     or new.issued_at <> old.issued_at
     or new.expires_at <> old.expires_at
     or new.status_list_index <> old.status_list_index
     or new.recipient_email_hash is distinct from old.recipient_email_hash
     or new.recipient_salt is distinct from old.recipient_salt then
    raise exception 'Badge credential fields are immutable after issue.';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'A revoked badge cannot be un-revoked.';
  end if;
  if (new.vc is distinct from old.vc or new.vc_jwt is distinct from old.vc_jwt)
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the badge-sign function can attach a signed credential.';
  end if;
  return new;
end;
$$;

drop trigger if exists badges_guard_update on public.badges;
create trigger badges_guard_update
before update on public.badges
for each row execute function public.guard_badge_update();

alter table public.badges enable row level security;

drop policy if exists "Owners can read their own badges" on public.badges;
create policy "Owners can read their own badges"
on public.badges for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Owners can create their own badges" on public.badges;
create policy "Owners can create their own badges"
on public.badges for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Owners can update their own badges" on public.badges;
create policy "Owners can update their own badges"
on public.badges for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Owners can delete their own badges" on public.badges;
create policy "Owners can delete their own badges"
on public.badges for delete
to authenticated
using ((select auth.uid()) = user_id);

-- No anon policy and no anon grant on the table: public reads go through
-- the RPC below, addressed by exact slug, published badges only.
revoke all on public.badges from anon, authenticated;
grant select, delete on public.badges to authenticated;
-- Column grants: owners can never write vc/vc_jwt/status_list_index/revoked_at
-- at insert, and can only publish/unpublish, revoke, or rename afterwards.
grant insert (
  user_id, slug, display_name, general_score, industry_scores, threshold,
  is_published, issued_at, expires_at, recipient_email_hash, recipient_salt
) on public.badges to authenticated;
grant update (
  display_name, is_published, revoked_at, revocation_reason, updated_at
) on public.badges to authenticated;
grant select, insert, update, delete on public.badges to service_role;
grant usage on sequence public.badge_status_list_index_seq to authenticated, service_role;

-- Public verification lookup. SECURITY DEFINER so it can read past RLS, but
-- it returns only safe display columns, only for a published badge, and
-- only when the caller already knows the unguessable slug. Revoked/expired
-- published badges still answer so the page can show that status.
create or replace function public.get_public_badge(p_slug text)
returns table (
  id uuid,
  slug text,
  display_name text,
  general_score integer,
  industry_scores jsonb,
  threshold integer,
  is_published boolean,
  issued_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  status_list_index bigint,
  vc jsonb,
  vc_jwt text
)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, b.slug, b.display_name, b.general_score, b.industry_scores,
         b.threshold, b.is_published, b.issued_at, b.expires_at,
         b.revoked_at, b.status_list_index, b.vc, b.vc_jwt
  from public.badges b
  where b.slug = p_slug and b.is_published
  limit 1;
$$;

revoke all on function public.get_public_badge(text) from public;
grant execute on function public.get_public_badge(text) to anon, authenticated;

-- Bitstring Status List storage: one row per list, holding the encoded
-- (gzip + base64url multibase) revocation bitstring. Written by the
-- badge-sign function / a future status-list publisher; read publicly once
-- a status-list URL is hosted. Until then revocation truth is badges.revoked_at
-- plus the public verification page.
create table if not exists public.badge_status_lists (
  id integer primary key,
  encoded_list text not null default '',
  updated_at timestamptz not null default now()
);

drop trigger if exists badge_status_lists_set_updated_at on public.badge_status_lists;
create trigger badge_status_lists_set_updated_at
before update on public.badge_status_lists
for each row execute function public.set_updated_at();

alter table public.badge_status_lists enable row level security;

drop policy if exists "Status lists are publicly readable" on public.badge_status_lists;
create policy "Status lists are publicly readable"
on public.badge_status_lists for select
to anon, authenticated
using (true);

revoke all on public.badge_status_lists from anon, authenticated;
grant select on public.badge_status_lists to anon, authenticated;
grant select, insert, update, delete on public.badge_status_lists to service_role;

notify pgrst, 'reload schema';
