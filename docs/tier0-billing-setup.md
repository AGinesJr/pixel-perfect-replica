# Tier 0 billing / entitlement setup (Dec 12, 2026)

Checkout is intentionally disabled until every step below is done. The app
returns "Subscriptions are not live yet" instead of taking money that would
unlock nothing. Do not promote checkout until the test-mode verification at
the bottom passes.

## 1. Apply the entitlement migration (Supabase dashboard)

1. Open the Supabase project (`huiyrimubbbeyqoywwjy`) → **SQL Editor**.
2. Paste and run `supabase/migrations/20261212000000_tier0_entitlement.sql`.
   It is idempotent. It creates `public.subscriptions` (entitlement truth,
   read-own RLS, service-role writes), `public.stripe_webhook_events`
   (idempotency ledger), and protected `profiles.plan` /
   `profiles.stripe_customer_id` / `profiles.free_score_used_at` mirrors.
3. Confirm in **Table Editor** that `subscriptions` exists with RLS enabled.

## 2. Set server secrets in Lovable

In the Lovable project (Career Compass Ai) server-side secrets, confirm/set:

- `STRIPE_SECRET_KEY` — live secret key (already set Dec 11).
- `STRIPE_PRICE_ID` — the $19.99/mo live price (already set Dec 11; note the
  name is exactly `STRIPE_PRICE_ID`, no `_19` suffix).
- `STRIPE_WEBHOOK_SECRET` — from step 3 below (new).
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase dashboard → Project Settings → API
  → `service_role` secret key (new). Server only; never a `VITE_` variable.
- `APP_BASE_URL` — optional. If set, use
  `https://career-compass-ai-5798.lovable.app`. If unset, redirect URLs are
  derived from the request origin.

Republish in Lovable after changing secrets so the server picks them up.

## 3. Create the Stripe webhook endpoint (Stripe dashboard)

1. Stripe dashboard → **Developers → Webhooks → Add endpoint**.
2. Endpoint URL: `https://career-compass-ai-5798.lovable.app/api/stripe-webhook`
3. Events to send:
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
4. Copy the endpoint's **Signing secret** into Lovable as
   `STRIPE_WEBHOOK_SECRET` (step 2), then republish.

## 4. Enable the Stripe billing portal

Stripe dashboard → **Settings → Billing → Customer portal**: enable the
portal (cancel subscription + update payment method + invoices). The app's
"Manage billing" button (Account settings / dashboard after upgrade) opens
it; without this step the portal session request fails.

## 5. Redeploy the ElevenLabs edge function

The `elevenlabs-session` function now requires Pro, rate-limits session
starts (6/hour/user), and uses a CORS allowlist. Redeploy it from
`supabase/functions/elevenlabs-session/index.ts` (Supabase dashboard →
Edge Functions, or Lovable's function deploy). `SUPABASE_SERVICE_ROLE_KEY`
is provided to edge functions automatically. If a custom domain is added
later, set the function secret `ALLOWED_ORIGINS` to a comma-separated list
including it.

## 6. Verify in Stripe test mode before promoting checkout

No live test was possible from the build seat (no dashboard/test keys), so
verify end-to-end once, in test mode first if possible:

1. Sign in, use the free score, confirm a second score is blocked with the
   Pro message (server-side, not just UI).
2. Upgrade with a test card → land on `/dashboard?upgraded=1` → banner
   confirms Pro within seconds; tracker/voice/re-score unlock.
3. In Supabase, confirm the `subscriptions` row: `status=active`,
   `stripe_customer_id`/`stripe_subscription_id` set; `profiles.plan=pro`.
4. Account settings shows Pro + renewal date; **Manage billing** opens the
   portal; cancel there → webhook flips status, plan returns to free at
   period end (`cancel_at_period_end=true` until then).
5. Confirm a free account cannot start a voice session (403 PRO_REQUIRED)
   and cannot call interview turn/feedback directly.
6. Stripe dashboard → Webhooks → endpoint shows 2xx deliveries, no retries
   stuck. A 503 means secrets/migration are missing — Stripe will retry.

## Still owed outside this codebase

- Stripe payout bank account (Fayt) — payouts cannot land until added.
- Custom domain purchase (later tier) — update `APP_BASE_URL`,
  `ALLOWED_ORIGINS`, and the webhook endpoint URL when it lands.
