-- Tier 3C (Dec 12, 2026): browser-extension pairing codes + tokens.
-- Idempotent. Apply in Supabase SQL Editor after the Tier 2 migrations.
-- Only SHA-256 hashes are stored; raw codes/tokens are shown once and
-- never persisted. All access is service-role (server endpoints);
-- authenticated users may read their own token metadata (no hashes
-- are ever selected by the app, but RLS still scopes rows to owner).

create table if not exists public.extension_pairing_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null unique check (char_length(code_hash) = 64),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists extension_pairing_codes_user_idx
  on public.extension_pairing_codes (user_id, created_at desc);

create table if not exists public.extension_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  label text not null default 'Browser extension' check (char_length(label) <= 80),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists extension_tokens_user_idx
  on public.extension_tokens (user_id, created_at desc);

alter table public.extension_pairing_codes enable row level security;
alter table public.extension_tokens enable row level security;

-- No client policies on pairing codes at all: creation/consumption is
-- service-role only. Tokens: owner may read own metadata rows.
drop policy if exists "extension_tokens read own" on public.extension_tokens;
create policy "extension_tokens read own"
  on public.extension_tokens for select
  using (auth.uid() = user_id);

revoke all on public.extension_pairing_codes from anon, authenticated;
grant select, insert, update, delete on public.extension_pairing_codes to service_role;
revoke all on public.extension_tokens from anon, authenticated;
grant select on public.extension_tokens to authenticated;
grant select, insert, update, delete on public.extension_tokens to service_role;
