# Tier 3C — Badgester browser extension: setup, store listing, privacy

Save-the-job-you're-viewing extension (pulled forward from Tier 4, Dec 12 2026).
Generic by design: works on any job posting page, no job-board branding,
no scraping, no bulk collection, no auto-apply. The user clicks the
extension, reviews the extracted fields, and only then saves to their own
Badgester tracker.

## What shipped in this branch

- `extension/` — Manifest V3 package (plain HTML/CSS/JS, no build step).
  Permissions are exactly `activeTab`, `scripting`, `storage`. **No host
  permissions, no background script, no content scripts.** The extractor
  (`extension/extractor.js`) is injected into the active tab only when the
  user clicks "Read this page"; it prefers schema.org `JobPosting` JSON-LD
  and falls back to visible DOM text (h1 / og:title / main).
- Pairing: signed-in user generates a single-use code (10-minute expiry)
  on **Account → Browser extension**; the popup exchanges it at
  `POST /api/extension/pair` for a bearer token stored in
  `chrome.storage.local`. Codes and tokens are stored server-side only as
  SHA-256 hashes (`extension_pairing_codes`, `extension_tokens`).
- `POST /api/extension/save-job` — bearer-token auth, per-user rate limit
  (60/hour; pairing attempts 10/hour/IP), full payload validation (same
  public-URL rules as paste-a-job-URL), appends a `Saved` entry to the
  existing `practice_data.tracker` JSONB with URL dedupe. The server never
  fetches the job URL.
- Revocation: **Account → Browser extension → Disconnect all extensions**
  revokes every token server-side; the popup also has a local disconnect.
- Migration: `supabase/migrations/20261212030200_tier3_extension.sql`
  (apply in the Supabase SQL Editor after Tier 2; until then the app and
  endpoints report an honest "not available yet").

## Walls / owner actions (nothing here was purchased)

1. **Chrome Web Store: $5 one-time developer registration fee — WALL.**
   Not paid. Requires a Google account with 2-Step Verification; new
   publishers are limited to 2 extensions. Fayt decides if/when to pay.
2. **Store reviews:** Chrome typically days (can stretch to weeks); Edge
   up to ~7 business days; Firefox signing often ≤24h unless manual
   review. Single-purpose + narrow permissions + privacy policy +
   data-use disclosure are the pass/fail items — all prepared below.
3. **APP_BASE_URL:** the extension asks the user for their Badgester app
   address at pairing time (no hardcoded domain — the Badgester domain is
   not locked in until after Tier 3 testing). For store listing/review,
   the production origin must be final: set `APP_BASE_URL` in the hosting
   environment to that exact https origin and give reviewers that address.
4. **Firefox extension ID:** `manifest.firefox.json` uses the placeholder
   `save-jobs@badgester.example`. Replace with an ID on a domain Fayt owns
   before AMO submission. The data-collection declaration
   (`websiteContent`, `authenticationInfo`) is already in that manifest.
5. **Safari:** skipped ($99/yr Apple Developer Program).

## Browser variants

- **Chrome:** submit `extension/` as-is (zip the folder contents).
- **Edge:** reuses the exact same MV3 package — Microsoft Edge Add-ons is
  free via Partner Center; upload the same zip.
- **Firefox:** copy `extension/`, replace `manifest.json` with
  `manifest.firefox.json` (adds gecko ID + data-collection declaration;
  `activeTab` + `scripting` need Firefox 128+). AMO submission is free.
  The popup code already handles both `chrome.*` and `browser.*` APIs.
- **Local testing (no store):** Chrome/Edge → `chrome://extensions` →
  Developer mode → Load unpacked → select `extension/`. Firefox →
  `about:debugging` → This Firefox → Load Temporary Add-on → pick the
  Firefox manifest copy.

## Privacy policy draft (host at a public URL before submitting)

> **Badgester — Save Jobs to Tracker: Privacy Policy**
>
> Last updated: [date]. Contact: [support email].
>
> **What the extension does.** When you click the extension on a job
> posting page and press "Read this page", it reads the visible job
> title, company, location, description, and page URL from that one tab
> so you can review them. Nothing is read at any other time: the
> extension has no background script, no content scripts, and no access
> to your browsing history or other tabs.
>
> **What is sent, and where.** Only when you press "Save to my tracker"
> are the fields you reviewed sent to your own Badgester account at the
> app address you entered when pairing. They are stored in your
> Badgester tracker so you can manage your job search. We do not sell
> data, show ads, or share your saved jobs with employers or job boards.
>
> **Pairing token.** To connect the extension to your account you enter
> a one-time code; the extension stores the resulting access token in
> your browser's local extension storage. It is sent only to your
> Badgester app address. You can revoke it at any time in Badgester →
> Account → Browser extension → Disconnect all extensions.
>
> **What we never collect.** Browsing history, pages you don't explicitly
> save, keystrokes, form entries, passwords, or analytics/telemetry of
> any kind. The extension never applies to jobs or interacts with page
> forms.
>
> **Data deletion.** Delete tracker entries in Badgester, disconnect the
> extension to revoke its token, or delete your Badgester account data
> from the Account page. Uninstalling the extension removes its locally
> stored token.

## Store listing copy draft

- **Name:** Badgester — Save Jobs to Tracker
- **Short description (≤132 chars):** Save the job posting you're viewing
  to your Badgester tracker with one click. You review every field first.
- **Category:** Productivity
- **Detailed description:**

  > Job hunting across a dozen tabs? Badgester — Save Jobs to Tracker
  > saves the posting you're already looking at straight into your
  > Badgester application tracker.
  >
  > 1. Open any job posting.
  > 2. Click the extension and press "Read this page".
  > 3. Check the title, company, location, and description it found —
  >    edit anything.
  > 4. Save. It lands in your tracker, ready to score against your
  >    resume and prep for interviews in Badgester.
  >
  > Private by design: the extension reads only the page you choose,
  > only when you click. No browsing-history access, no background
  > collection, no auto-apply — you stay in control of every application.
  > Works generically on job posting pages across the web.
  >
  > Requires a free Badgester account. Pair once with a one-time code
  > from Badgester → Account → Browser extension.

- **Permission justifications (for review forms):**
  - `activeTab` — read the job details from the tab the user is viewing,
    only after they click the extension. No standing access to any site.
  - `scripting` — inject the one-time extractor function into that tab
    when the user presses "Read this page".
  - `storage` — store the pairing token and the user's Badgester app
    address locally (`chrome.storage.local`, not synced).
  - No host permissions are requested. The only network calls are to the
    Badgester app address the user enters at pairing (pair + save).
- **Data-use disclosures:** collects "website content" (job fields the
  user reviews and saves) and "authentication information" (pairing
  token), transmitted to the user's own Badgester account; not sold, not
  used for advertising or creditworthiness; no remote code.

## Test-account instructions for store reviewers

> 1. Go to [APP_BASE_URL] and sign in with the test account:
>    email `[reviewer test email]`, password `[provided in the review
submission form — never commit real credentials]`.
> 2. Open **Account → Browser extension** and click **Generate pairing
>    code**.
> 3. Click the extension icon. Enter the app address `[APP_BASE_URL]`
>    and the pairing code, then **Connect**.
> 4. Open any public job posting page, click the extension, press
>    **Read this page**, review the fields, and press **Save to my
>    tracker**.
> 5. Back in Badgester, open the Dashboard tracker — the saved job is
>    there with stage "Saved". Saving the same posting again reports
>    "Already in your tracker" instead of duplicating it.
>
> The extension requires the account only to know whose tracker to save
> to; there is no paid functionality in the extension itself.

## Verification done in this branch

- Unit tests (`src/lib/extension.test.ts`): pairing-code format/
  normalization/rejection, token format, save-payload validation (unsafe
  URLs, markup stripping, caps), JobPosting JSON-LD parsing (incl.
  `@graph`, telecommute), tracker-entry build + URL dedupe.
- `npm test` and `npm run typecheck` green (see branch report).
- Not verified live: pairing/save against a real Supabase project (needs
  the migration applied + `SUPABASE_SERVICE_ROLE_KEY` in hosting env),
  and in-browser popup behavior (load unpacked per above).
