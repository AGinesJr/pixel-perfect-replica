# Tier 2 setup — guided apply, share links, profile links, zero-break security (Dec 12, 2026)

Wall steps only: dashboard work Fayt (or whoever holds the accounts) does
by hand. Tier 0 (`docs/tier0-billing-setup.md`) and Tier 1
(`docs/tier1-setup.md`) setup must already be complete. Nothing here
requires a purchase, a domain, or a new vendor.

Fixed values (unchanged from Tier 1):

- App URL: `https://career-compass-ai-5798.lovable.app`
- Supabase project ref: `huiyrimubbbeyqoywwjy`

## 1. Apply the Tier 2 migration (Supabase dashboard)

1. Supabase project → **SQL Editor**.
2. Paste and run `supabase/migrations/20261212020200_tier2_share_profile_links.sql`
   (profile link columns + `share_links` table). Idempotent; run once,
   after the Tier 1 migration.
3. Confirm in **Table Editor**: `profiles` has `linkedin_url`,
   `indeed_url`, `handshake_url`, `portfolio_url`, `share_profile_links`
   (default `false`); `share_links` exists with RLS enabled and **no**
   anon policy.
4. Until this runs, the app degrades honestly: profile links save in the
   browser only, and share-link creation says "not available yet".
   Nothing breaks.

## 2. APP_BASE_URL (Lovable secrets) — required, not optional

In the Lovable project's server-side secrets set:

- `APP_BASE_URL` = `https://career-compass-ai-5798.lovable.app`
  (exact production origin, no trailing slash)

Then republish. Why: Stripe success/return URLs come from this value.
When it is unset the app only trusts request-derived origins for
localhost / `*.lovable.app` / `*.lovable.dev` / `*.lovableproject.com`;
a spoofed `Origin` header for any other host is ignored and checkout
reports not-live rather than redirecting to an unverified site. On a
future custom domain, `APP_BASE_URL` must be updated to that domain in
the same change as the Supabase redirect URLs, Google JS origin,
`ALLOWED_ORIGINS`, and the Stripe webhook endpoint.

## 3. Redeploy the ElevenLabs edge function

`supabase/functions/elevenlabs-session/index.ts` changed order:
entitlement → session-start rate limit → minute-cap check → reserve
minutes → token (with the reservation refunded if ElevenLabs fails to
issue a token). Previously the rate limit ran after reserving, so every
429 burned 15 cap-minutes.

1. Redeploy from the Supabase dashboard → **Edge Functions** (or
   Lovable's function deploy).
2. Function secrets unchanged: `ELEVENLABS_API_KEY`,
   `ELEVENLABS_AGENT_ID`, optional `ALLOWED_ORIGINS`.
3. Verify: a free account still gets 403; the 7th start in an hour gets
   429 **without** the monthly minute counter moving.

## 4. GitHub: Dependabot, gitleaks, dependency audit

Code-side config ships in this tier (`.github/dependabot.yml`,
`.github/workflows/security.yml`, typecheck step in `ci.yml`). Account
side, once:

1. Repo → **Settings → Code security**: enable **Dependabot alerts**
   and **Dependabot security updates** if not already on. (Version
   update PRs come from the committed config; alerts are a repo
   setting.)
2. First `Security checks` run: the gitleaks job scans full history.
   A long-rotated Lovable key exists in old public history (rotated
   Dec 11, 2026 — the correct remedy; history is **not** rewritten,
   that would desync Lovable for no gain). If gitleaks flags that known
   historical value, allowlist that single finding by fingerprint in
   `.gitleaks.toml` — never a broad path/rule allowlist, and never
   paste the value anywhere.
3. The audit job runs `bun audit --audit-level=high` on PRs, pushes to
   main, and weekly. A red audit means a high/critical advisory landed:
   take the Dependabot PR or pin/override, don't silence the job.
4. Dependabot PRs never auto-merge. Merge only with CI + security
   checks green.

## 5. Security headers — verify live, CSP stays report-only for now

Every server response now carries `X-Content-Type-Options: nosniff`,
`Referrer-Policy`, `Permissions-Policy` (microphone self-only, for
voice), `Cross-Origin-Opener-Policy: same-origin-allow-popups`, HSTS on
https, and `Content-Security-Policy-Report-Only`. Deliberately **no**
`X-Frame-Options`: Lovable embeds the app preview in an iframe and
SAMEORIGIN/DENY would blank the editor preview; framing is covered by
`frame-ancestors` inside the report-only CSP instead.

After publishing, verify (browser devtools → Network → document
response, or `curl -I`):

- [ ] Headers above present on `/`, a job page, and `/share/<token>`.
- [ ] Lovable editor preview still loads (no blank frame).
- [ ] Voice interview still gets microphone access.
- [ ] Google/Outlook/LinkedIn sign-in still completes.
- [ ] Static assets: if the platform serves them outside the app
      server, confirm whether headers apply there too; note the result
      here before enforcing CSP.

CSP promotion path (later tier, not now): watch report-only violations
in devtools for real usage (Fonts, Supabase, ElevenLabs WebRTC, PWA
worker, Lovable preview), fix the policy or the code, and only then
rename the header to enforcing `Content-Security-Policy`.

## 6. Guided apply + share links — behavior to verify

- [ ] Practice job detail and live job cards show **Guided apply**:
      plain-text "Continue on Indeed" / "Continue at <company>" opens a
      new tab; the not-affiliated disclaimer is visible; no Indeed /
      LinkedIn / Handshake logos anywhere.
- [ ] Copy buttons copy the tailored summary, cover draft, and known
      answers; [bracketed] placeholders remain for authorization /
      salary / availability (never pre-answered).
- [ ] "I applied — log it" creates one tracker entry; tapping again
      updates it instead of duplicating.
- [ ] My Profile: link fields reject `http://`, non-brand hosts for
      LinkedIn/Indeed/Handshake, and save valid https links; the
      share opt-in checkbox defaults off.
- [ ] Share link: create → copy → open in a private window (no
      sign-in) → snapshot renders, **Print / save as PDF** produces a
      clean one-pager without site chrome; profile links appear only
      if opted in; email/phone never appear.
- [ ] Revoke the link → the same URL now shows "Link not available".
      The raw link is shown once at creation; a lost link means revoke
      + create a fresh one (the server stores only a hash).

## 7. Student-plan regression (column fix)

The student verification read/write now uses the real
`student_email` column (it previously queried a non-existent `email`
column and failed closed, so student checkout could never unlock).
After publishing: verify a `.edu` account (Account → Student discount),
confirm the `student_verifications` row shows the address under
`student_email`, and run one student checkout in test mode before
promoting student pricing.

## Still owed outside this codebase

- Everything in Tier 1's "still owed" list (Stripe payout bank,
  LinkedIn Page, secret-expiry reminders, custom domain after Tier 3).
- CSP enforcement decision after report-only observation (section 5).
- Unused shadcn UI components/deps beyond the two zero-reference
  packages removed this tier (`date-fns`, `@hookform/resolvers`):
  pruning the rest is a medium-risk Lovable-regen change, deferred
  deliberately — most remaining "unused" deps are only referenced by
  unused `src/components/ui/*` files.

## CI workflow wall (Dec 12)
Push token lacks GitHub `workflow` scope, so workflow files could not be pushed.
Copies ready to install: `docs/ci-workflows/security.yml` (gitleaks + bun audit)
and `docs/ci-workflows/ci-typecheck.patch`. Install via GitHub web UI
(.github/workflows/security.yml) or a token with workflow scope. Dependabot
config (.github/dependabot.yml) DID ship.
