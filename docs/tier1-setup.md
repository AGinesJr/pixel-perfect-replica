# Tier 1 setup — auth providers, student pricing, voice caps (Dec 12, 2026)

Wall steps only: everything here is dashboard work Fayt (or whoever holds the
accounts) does by hand. Tier 1 code is useless until these are done, and
checkout for the new prices must not be promoted until the verification
checklist at the bottom passes. Tier 0 setup
(`docs/tier0-billing-setup.md`) must already be complete — entitlement
migration applied, webhook live, billing portal enabled.

Fixed values used throughout:

- App URL: `https://career-compass-ai-5798.lovable.app`
- Supabase project ref: `huiyrimubbbeyqoywwjy`
- Supabase auth callback (the one redirect URI every provider gets):
  `https://huiyrimubbbeyqoywwjy.supabase.co/auth/v1/callback`
- OAuth return page in the app: `/account`

## 0. Ground rules

- **No purchases in Tier 1.** No domain, no Apple Developer Program ($99/yr),
  no verification vendor. The Badgester domain lock-in happens only after
  Tier 3 + testing; until then the app stays on the `lovable.app` URL above,
  and every URL in this doc uses it.
- **Secrets never go in chat or git.** Client secrets, price IDs are fine to
  name but secret *values* move dashboard-to-dashboard by copy/paste only:
  provider dashboard → Supabase/Lovable secrets field. If a secret is ever
  pasted into chat, a commit, or a screenshot, rotate it before going live.
- Do the steps in order: migration → Supabase URL config → providers →
  Stripe prices → Lovable secrets + publish → ElevenLabs redeploy → verify.

## 1. Apply the Tier 1 migration (Supabase dashboard)

1. Open the Supabase project (`huiyrimubbbeyqoywwjy`) → **SQL Editor**.
2. Paste and run `supabase/migrations/20261212010000_tier1_student_voice.sql`
   (student verification + voice-usage tables/columns, on top of the Tier 0
   entitlement schema). Run it once, after the Tier 0 migration.
3. If it errors, stop and capture the error text (no secrets in it) — do not
   hand-edit tables to force it through.
4. Confirm in **Table Editor** that the new student-verification and
   voice-usage objects exist with RLS enabled, same posture as
   `subscriptions`: users read their own rows, writes are service-role only.

## 2. Supabase URL configuration + email auth

Supabase dashboard → **Authentication → URL Configuration**:

1. **Site URL:** `https://career-compass-ai-5798.lovable.app`
2. **Redirect URLs** — add exactly:
   - `https://career-compass-ai-5798.lovable.app/account`
   - `https://career-compass-ai-5798.lovable.app/**` (covers password-reset
     and email-confirmation returns with query/hash parameters)
   - `http://localhost:5173/account` (local dev only; harmless in prod)

   Anything not on this list silently falls back to the Site URL, which is
   the classic "reset link dumps me on the homepage" bug — if that happens,
   this list is the first place to look.

Supabase dashboard → **Authentication → Providers → Email**:

3. Enable **Email** provider (email + password signup/sign-in).
4. Turn **Confirm email ON**. Signup then requires clicking the confirmation
   link before first sign-in; the app already handles the
   "check your email" state.
5. Password reset uses the same provider: "Forgot password" sends the
   recovery email, and the link returns to the app via the redirect URLs
   above. No extra provider or SMTP setup is required to launch (Supabase
   built-in mailer), but note its low hourly send cap — if confirmation/reset
   emails start failing under real signup volume, custom SMTP is the fix,
   not a code change.
6. Leave email templates at defaults for Tier 1; only check that the
   confirmation and recovery templates still contain the
   `{{ .ConfirmationURL }}` link.

## 3. Google sign-in

Google Cloud Console (console.cloud.google.com), in the account that owns
the project:

1. Create/select a project for Workforce Prep.
2. **APIs & Services → OAuth consent screen:** User type **External**; app
   name "Workforce Prep"; support email + developer contact email set.
   Scopes: only `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile` — nothing else. Adding Gmail/Drive/etc.
   scopes is what triggers Google's painful sensitive-scope verification;
   sign-in scopes do not.
3. **Publish the app** (consent screen status: In production). Left in
   "Testing", only manually listed test users can sign in.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID:**
   type **Web application**.
   - Authorized JavaScript origin: `https://career-compass-ai-5798.lovable.app`
   - Authorized redirect URI:
     `https://huiyrimubbbeyqoywwjy.supabase.co/auth/v1/callback`
5. Copy the **Client ID** and **Client secret** straight into Supabase →
   **Authentication → Providers → Google**: enable it, paste both, save.
   Leave "Skip nonce checks" off (web flow doesn't need it).
6. Optional, not blocking: brand verification (name/logo on the consent
   screen) takes a few business days. Until the custom domain lands, the
   consent screen shows the `supabase.co` project domain — expected, not a
   misconfiguration.

## 4. Microsoft / Outlook sign-in (Supabase "Azure" provider)

Microsoft Entra admin center (entra.microsoft.com) → **App registrations →
New registration**:

1. Name: "Workforce Prep".
2. **Supported account types — the trap:** choose **"Accounts in any
   organizational directory (Any Microsoft Entra ID tenant — Multitenant)
   and personal Microsoft accounts (e.g. Skype, Xbox)"**.
   - Single-tenant (the default) = only Fayt's own directory can sign in.
   - Personal-only = work/school Outlook accounts are locked out.
   - Multitenant + personal is the only setting that covers consumer
     Outlook/Hotmail *and* school/work accounts. If this was created wrong,
     it cannot be widened later in some cases — delete and re-register
     rather than fighting it.
3. Redirect URI: platform **Web**, value
   `https://huiyrimubbbeyqoywwjy.supabase.co/auth/v1/callback`
   (for local dev, `localhost` works; `127.0.0.1` does not).
4. Register, then copy the **Application (client) ID** from Overview.
5. **Certificates & secrets → New client secret:** set the longest expiry
   offered, copy the secret **Value** immediately (the Secret ID is useless,
   and the value is shown once). **Calendar the expiry date** — when this
   secret dies, Outlook sign-in dies with it until rotated here and in
   Supabase.
6. **API permissions → Add a permission → Microsoft Graph → Delegated:**
   ensure `email` is present (plus `openid`/`profile` if offered). The app
   already requests the `email` scope on the authorize call — Supabase
   requires that claim for Azure sign-in — but the permission must exist on
   the registration. Grant admin consent if the button is available.
7. Supabase → **Authentication → Providers → Azure:** enable it, paste
   Client ID + secret Value. Tenant: leave the default (`common`) — that is
   what makes multitenant + personal accounts work. Do not paste a specific
   tenant GUID here.
8. Known gotcha: some Microsoft accounts return an unverified email domain
   (`xms_edov` claim). If a user signs in but lands without a usable email,
   the app's email-capture fallback (step 5.6) is the path — don't loosen
   provider settings to chase it.

## 5. LinkedIn sign-in (OIDC)

Prerequisite Fayt must do first: a **LinkedIn Page** for Workforce Prep
(Company Page) with a logo uploaded. The developer app has to be associated
with a Page — no Page, no app.

1. LinkedIn Developer Portal (developer.linkedin.com) → **Create app**:
   name "Workforce Prep", associate it with the Workforce Prep LinkedIn
   Page, upload the logo.
2. App → **Products** tab → request **"Sign In with LinkedIn using OpenID
   Connect"**. This is the self-serve OIDC product; it is the only LinkedIn
   product Tier 1 needs. (Headline/work history/connections are
   partner-gated APIs — not requested, not designed around.)
3. App → **Auth** tab → Authorized redirect URLs: add
   `https://huiyrimubbbeyqoywwjy.supabase.co/auth/v1/callback`
4. Confirm the OAuth scopes are exactly `openid`, `profile`, `email`.
5. Copy **Client ID** + **Client Secret** from the Auth tab into Supabase →
   **Authentication → Providers → LinkedIn (OIDC)**: enable, paste, save.
   - Naming trap: the provider is **LinkedIn (OIDC)**, id `linkedin_oidc`.
     The old `linkedin` provider was removed in Jan 2024 — if a guide
     mentions it, the guide is stale.
6. **Email is optional in LinkedIn's response** — `email` /
   `email_verified` may simply be absent even with the scope granted. The
   app must treat a LinkedIn sign-in with no email as signed-in-but-
   incomplete: prompt the user to add and confirm an email before billing,
   student verification, or anything email-dependent. Never invent or
   guess an email for them.
7. Copy rule: LinkedIn states OIDC sign-in "does not verify user
   identities" — never market it as identity verification anywhere in the
   app or badge copy.

## 6. Apple and Indeed sign-in: explicitly NOT offered

- **Apple / iCloud:** Supabase → Providers → **Apple stays disabled.** It
  needs the $99/yr Apple Developer Program, the heaviest setup of any
  provider, and a signing secret rotated every 6 months. Web-only apps are
  not required to offer it (that rule is for iOS App Store apps). Revisit
  only with an iOS app or proven demand. No "Sign in with iCloud" button
  ships in Tier 1.
- **Indeed:** there is nothing to enable. "Log in with Indeed" credentials
  go only to approved partners through a case-by-case, ATS-focused review,
  and Supabase has no Indeed provider. No "Sign in with Indeed" button
  ships. The only Indeed surface allowed is a plain-text outbound handoff
  link ("Search on Indeed") — no Indeed logo, no scraping, no framing, and
  the footer disclaimer that Workforce Prep is not affiliated with or
  endorsed by Indeed.

If either button is visible in the published app, that's a Tier 1 defect —
pull it before promoting.

## 7. Stripe prices to create

Stripe dashboard, **live mode**, same account as the existing $19.99 Pro
price. **Product catalog → Add product** twice:

1. **Workforce Prep Student** — price **$9.99 USD, recurring, monthly**.
   Copy the resulting **Price ID** (`price_…`).
2. **Workforce Prep Semester Pass** — price **$39.99 USD, one-time**.
   (~5 months of student access, no auto-renew — that's the headline
   student offer.) Copy the **Price ID**.

Rules:

- The existing Pro price ($19.99/mo, `STRIPE_PRICE_ID`) is untouched.
- Price IDs go into Lovable secrets (step 9) as `STRIPE_PRICE_ID_STUDENT`
  and `STRIPE_PRICE_ID_SEMESTER` — exact names, no suffix games (the Tier 0
  `_19` mismatch is why checkout silently failed).
- **Never mix modes:** a test-mode price ID with the live secret key (or
  vice versa) fails checkout. If verifying in test mode first, create
  mirror test prices and swap key + all three price IDs together, then
  swap back together.
- No new webhook endpoint: the Tier 0 endpoint
  (`/api/stripe-webhook`, events `checkout.session.completed`,
  `customer.subscription.updated`, `customer.subscription.deleted`)
  already covers both — the semester pass lands via
  `checkout.session.completed` since a one-time payment creates no
  subscription object.
- Billing portal (enabled in Tier 0) covers student-monthly cancel/update.
  The semester pass has nothing to cancel and must never auto-renew or
  convert into a subscription on its own.

## 8. Student verification — quarterly flow

DIY `.edu` email check at Tier 1 ($0). SheerID is enterprise-priced
(~$71k/yr median) and VerifyPass ($49/mo) only earns its place past ~50
student signups/month — neither is bought now.

Flow the setup must support end-to-end:

1. **Verify before checkout.** Student pricing unlocks only after the user
   confirms control of a `.edu` email address (confirmation link sent to
   that address; it does not have to be the sign-in email — Google/LinkedIn
   sign-ins verify their school address separately).
2. **Quarterly re-verification.** Verification is good for **3 months**
   (`verified_until` = verification date + 3 months), then the user
   re-confirms the same way. Quarterly, not annually: alumni keep `.edu`
   addresses, and a 3-month window is the leakage control that makes the
   $0 DIY check acceptable at $9.99.
3. **Lapse behavior:** when verification lapses, student checkout/renewal
   is blocked until re-verified — but a period already paid for is honored
   to its end (monthly: current period; semester pass: full ~5 months).
   Never claw back paid time over a lapsed verification; at period end the
   account falls back to free with a Pro upsell, not a silent charge at
   $19.99.
4. **4-year cap:** student pricing ends 4 years after first verification,
   re-verifications notwithstanding.
5. **Manual fallback:** community-college, bootcamp, and international
   students often lack `.edu` addresses. Route them to a manual review
   (school email on another domain, or enrollment proof sent to support)
   rather than a hard rejection — and rather than buying a vendor.
6. Record-keeping: verification email, verified date, and `verified_until`
   live in the Tier 1 migration's tables (service-role writes). The `.edu`
   address is never displayed publicly or put on a badge.

## 9. Voice caps (the cost control)

ElevenLabs voice is ~$0.08/min all-in; scoring is under a cent. Voice is
the margin, so caps are hard, server-enforced, and checked before a
session starts — not UI hints:

- **Free:** no voice sessions (403, as in Tier 0).
- **Student ($9.99/mo and semester pass): 90 voice minutes/month.**
- **Pro ($19.99/mo): 180 voice minutes/month** (fair-use ceiling; break-even
  at $19.99 is ~224 min, so 180 keeps every Pro user margin-positive).
- Session-start rate limit stays **6 starts/hour/user** (Tier 0) on top of
  the minute caps.
- Usage is metered per user per calendar month in the Tier 1 voice-usage
  table; hitting the cap blocks new sessions with a clear message and the
  reset date — it never silently bills overage. Minute-pack upsells are a
  later tier, not a Tier 1 setting.
- ElevenLabs agent stays on a mini/flash-class LLM model — agent model
  choice moves per-minute cost more than anything else in this doc.

## 10. Lovable secrets + publish

In the Lovable project (Career Compass Ai) server-side secrets, confirm/set
(values pasted directly from the source dashboards, never via chat/git):

Already set in Tier 0 — confirm still present, don't retype:

- `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` ($19.99 Pro),
  `STRIPE_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`
- `APP_BASE_URL` = `https://career-compass-ai-5798.lovable.app` (if set)

New in Tier 1:

- `STRIPE_PRICE_ID_STUDENT` — $9.99/mo recurring price ID (step 7.1)
- `STRIPE_PRICE_ID_SEMESTER` — $39.99 one-time price ID (step 7.2)

Client-side (build-time, public by design — the only `VITE_` values):

- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (or
  `VITE_SUPABASE_ANON_KEY`). Never a service-role/secret key in a `VITE_`
  variable; it ships to every browser.

Existing job-feed secrets (`ADZUNA_APP_ID`, `ADZUNA_APP_KEY`,
`JSEARCH_API_KEY`, etc.) are untouched by Tier 1.

Then **republish in Lovable** so the server picks up the new secrets and
the Tier 1 build. Secrets changed without a republish = old values still
serving.

## 11. Redeploy the ElevenLabs edge function

The `elevenlabs-session` function changes in Tier 1 (student entitlement +
minute caps join the Tier 0 Pro check and 6/hour rate limit):

1. Redeploy from `supabase/functions/elevenlabs-session/index.ts`
   (Supabase dashboard → **Edge Functions**, or Lovable's function deploy).
2. Function secrets (Supabase → Edge Functions → Secrets) confirm:
   `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID`. `SUPABASE_URL` /
   `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are provided to edge
   functions automatically.
3. `ALLOWED_ORIGINS` only if overriding the built-in allowlist (which
   already includes the `lovable.app` URL). When the custom domain
   eventually lands (post-Tier 3), it must be added here, to Supabase
   redirect URLs, to `APP_BASE_URL`, and to the Stripe webhook endpoint —
   all four, same change.

## 12. Verification checklist (all must pass before promoting Tier 1)

Auth:

- [ ] Email signup → confirmation email arrives → link lands back in the
      app signed-in-able; unconfirmed account cannot sign in.
- [ ] Password reset → recovery email → link returns to the app (not the
      homepage) → new password works, old password rejected.
- [ ] Google sign-in with a non-test Gmail account → lands on `/account`
      signed in.
- [ ] Outlook sign-in with a **personal** Microsoft account AND, if
      available, a work/school account → both land signed in with an email
      attached. (Personal-only success + work failure = wrong account-type
      setting in step 4.2.)
- [ ] LinkedIn sign-in → lands signed in; repeat with an account whose
      email is withheld if possible → app prompts to add/confirm email
      instead of breaking or inventing one.
- [ ] No Apple/iCloud button, no Indeed button anywhere in the published
      app; Supabase Apple provider shows disabled.

Billing + student:

- [ ] Unverified account cannot check out at student prices; `.edu`
      verification flow completes and unlocks both student offers.
- [ ] Student monthly checkout ($9.99) → entitlement active, plan shows
      student, renewal date ~1 month out; cancel in billing portal →
      access until period end, then free.
- [ ] Semester pass checkout ($39.99 one-time) → entitlement active with
      end date ~5 months out, **no subscription object** in Stripe, no
      renewal scheduled.
- [ ] Pro checkout ($19.99) still works exactly as in Tier 0 (regression).
- [ ] Supabase `subscriptions` row matches Stripe for each case above;
      webhook deliveries in Stripe dashboard are 2xx, none stuck retrying.
- [ ] Verification record shows `verified_until` ≈ +3 months; an account
      with lapsed verification is blocked from student renewal but keeps
      already-paid access.

Voice:

- [ ] Free account voice start → 403.
- [ ] Student account voice works; usage counter increments; at 90 min the
      next start is blocked with cap message + reset date.
- [ ] Pro account voice works against the 180-min cap.
- [ ] 7th session start within an hour is rate-limited even under the
      minute cap.

## Still owed outside this codebase

- Stripe payout bank account (Fayt) — from Tier 0, still required for
  payouts to land.
- LinkedIn Page + logo (step 5 prerequisite) if not already created.
- Calendar reminders: Microsoft client-secret expiry (step 4.5); Google
  brand verification follow-up (optional, step 3.6).
- Custom domain (Badgester) — **not Tier 1**; only after Tier 3 + testing.
  When it lands, update: Supabase Site URL + redirect URLs, Google JS
  origin, `APP_BASE_URL`, `ALLOWED_ORIGINS`, Stripe webhook endpoint.
- Custom SMTP for Supabase auth email if built-in mailer caps bite
  (step 2.5).
