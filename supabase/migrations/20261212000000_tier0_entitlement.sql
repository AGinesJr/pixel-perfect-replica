-- Tier 0 entitlement (Dec 12, 2026): Stripe webhook -> Supabase truth.
--
-- Apply in the Supabase SQL Editor (or `supabase db push`) BEFORE setting
-- STRIPE_WEBHOOK_SECRET / SUPABASE_SERVICE_ROLE_KEY in Lovable and enabling
-- checkout. Idempotent: safe to re-run.
--
-- public.subscriptions is the entitlement truth, written only by the
-- service role (Stripe webhook, checkout, free-score claim). Authenticated
-- users may read their own row and nothing else. profiles.plan /
-- stripe_customer_id / free_score_used_at are denormalized mirrors,
-- protected by column privileges so a user cannot self-grant Pro through
-- the REST API.

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  status text not null default 'none' check (status in (
    'none', 'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'unpaid', 'paused'
  )),
  price_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  free_score_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists subscriptions_stripe_customer_idx
  on public.subscriptions (stripe_customer_id);

drop trigger if exists subscriptions_set_updated_at on public.subscriptions;
create trigger subscriptions_set_updated_at
before update on public.subscriptions
for each row execute function public.set_updated_at();

alter table public.subscriptions enable row level security;

drop policy if exists "Users can read their own subscription" on public.subscriptions;
create policy "Users can read their own subscription"
on public.subscriptions for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant select, insert, update, delete on public.subscriptions to service_role;

-- Webhook idempotency ledger (service role only, no client access).
create table if not exists public.stripe_webhook_events (
  id text primary key,
  type text not null,
  processed_at timestamptz not null default now()
);

alter table public.stripe_webhook_events enable row level security;
revoke all on public.stripe_webhook_events from anon, authenticated;
grant select, insert, update, delete on public.stripe_webhook_events to service_role;

-- Denormalized mirrors on profiles.
alter table public.profiles
  add column if not exists plan text not null default 'free'
    check (plan in ('free', 'pro')),
  add column if not exists stripe_customer_id text,
  add column if not exists free_score_used_at timestamptz;

-- Protect the mirror columns: authenticated users keep insert/update on
-- their own profile fields only (the exact columns saveCloudProgress
-- writes), never plan / stripe_customer_id / free_score_used_at.
revoke insert, update on public.profiles from authenticated;
grant insert (
  user_id, display_name, resume_text, contact_email, phone, city, state,
  zip_code, avatar_data_url
) on public.profiles to authenticated;
grant update (
  display_name, resume_text, contact_email, phone, city, state, zip_code,
  avatar_data_url, updated_at
) on public.profiles to authenticated;

grant select, insert, update, delete on public.profiles to service_role;

notify pgrst, 'reload schema';
