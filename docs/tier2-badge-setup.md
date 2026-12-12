# Tier 2 badge setup — Workforce Readiness Badge v1 (Dec 12, 2026)

What ships in code (this branch):

- **One badge**: general score on top + **every** industry score ≥ **70**
  underneath (threshold constant `BADGE_INDUSTRY_THRESHOLD` in
  `src/lib/badge.ts`). A badge publishes only when at least one industry
  clears 70; the general score always shows as-is. Valid **12 months**,
  owner can unpublish or permanently revoke.
- **Owner page** `/badge` (linked from Dashboard → Milestones): preview from
  practice scores, publish, LinkedIn Licenses & certifications copy-paste
  fields (+ autofill attempt), PNG / baked PNG / PDF / credential JSON
  downloads, unpublish, revoke.
- **Public verification page** `/verify/<slug>` — no sign-in. Shows scores,
  issued/expiry dates, valid/expired/revoked status, and the
  not-a-license / not-affiliated disclaimer. `noindex`.
- **Open Badges 3.0 eligibility**: self-issued W3C VC JSON-LD builder
  (`src/lib/badge-vc.ts`), salted email-hash recipient, Bitstring Status
  List revocation structure, baked PNG (credential JSON in an `openbadges`
  iTXt chunk), and an Ed25519 signing edge function
  (`supabase/functions/badge-sign/`) that is **disabled-safe** until a real
  domain + key exist.

## Wall 1 — Apply the migration (required for publish/verify)

Supabase dashboard → SQL Editor → run, after the Tier 0 + Tier 1 migrations:

```
supabase/migrations/20261212020100_tier2_badge.sql
```

It creates `public.badges` (RLS: owner read/write own rows, column grants so
owners can never write `vc`/`vc_jwt`/`status_list_index`; guard trigger makes
credential fields immutable and revocation one-way), the
`get_public_badge(p_slug)` RPC (the **only** public read path — anon has no
table access, so published badges cannot be enumerated; a badge answers only
to its exact unguessable slug), and `public.badge_status_lists`.
Idempotent; safe to re-run. Verify in Table Editor that `badges` exists with
RLS enabled.

Until this is applied, `/badge` still previews scores and explains itself;
publishing fails with a clear error. Nothing else breaks.

## Wall 2 — Nothing else for v1

Publish → verify page → LinkedIn copy-paste → PNG/PDF all work on the
current `lovable.app` URL with the existing Supabase config. LinkedIn
autofill (`linkedin.com/profile/add?startTask=CERTIFICATION_NAME&…`) is a
corroborated issuer pattern but LinkedIn doesn't guarantee pre-fill for
every account — the UI presents copy-paste as the reliable path.

## Wall 3 — Open Badges signing (only after the domain lock-in)

**Do not buy a domain for this.** Signing waits for the post-Tier-3 domain
decision. Until then `BADGE_ISSUER_DID` stays unset/placeholder, the
badge-sign function returns `503 {enabled:false}`, and credential JSON /
baked PNG downloads are labeled unsigned drafts. When the domain exists:

1. **Generate the Ed25519 keypair** (local machine, never commit the private
   key):
   ```sh
   openssl genpkey -algorithm ed25519 -out badge-signing-key.pem
   # PKCS#8 DER, base64 — this is the secret value:
   openssl pkcs8 -topk8 -nocrypt -in badge-signing-key.pem -outform DER | base64 -w0
   # Public key (for the DID document):
   openssl pkey -in badge-signing-key.pem -pubout -outform DER | tail -c 32 | base64 -w0
   ```
   The last command prints the raw 32-byte public key, base64. Convert to
   base64url for the JWK `x` value (`+`→`-`, `/`→`_`, strip `=`).
2. **Host the did:web document** at `https://<domain>/.well-known/did.json`:
   ```json
   {
     "@context": ["https://www.w3.org/ns/did/v1"],
     "id": "did:web:<domain>",
     "verificationMethod": [
       {
         "id": "did:web:<domain>#key-1",
         "type": "JsonWebKey2020",
         "controller": "did:web:<domain>",
         "publicKeyJwk": { "kty": "OKP", "crv": "Ed25519", "x": "<base64url public key>" }
       }
     ],
     "assertionMethod": ["did:web:<domain>#key-1"],
     "authentication": ["did:web:<domain>#key-1"]
   }
   ```
   Serve over HTTPS with `Content-Type: application/json`. (Path-based DIDs
   like `did:web:<domain>:badges` resolve to `/badges/did.json` instead.)
3. **Set function secrets** (Supabase dashboard → Edge Functions →
   badge-sign → Secrets, or CLI):
   ```sh
   supabase secrets set BADGE_ISSUER_DID=did:web:<domain>
   supabase secrets set BADGE_SIGNING_KEY_PKCS8_B64=<base64 from step 1>
   supabase secrets set APP_BASE_URL=https://<domain>
   # optional, once a stable status-list URL is hosted:
   supabase secrets set BADGE_STATUS_LIST_URL=https://<domain>/status/badge-revocation
   ```
   `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.
   Also set `VITE_BADGE_ISSUER_DID=did:web:<domain>` in the app env so
   client-built credential drafts carry the real issuer.
4. **Deploy the function**: `supabase functions deploy badge-sign`
   (keep JWT verification on; the function also checks the caller owns the
   badge). POST `{badgeId}` with the owner's session token signs and stores
   `vc` + `vc_jwt` on the row; GET serves the signed Bitstring Status List
   credential built from revoked rows.
5. **Verify**: sign a test badge, decode the JWT, check the signature
   against the DID document's public key, revoke the badge, confirm its
   status-list bit flips and the verify page shows REVOKED.

Key custody rules: private key lives only in Supabase function secrets (and
an offline backup the owner controls). If it ever appears in git/chat/a
screenshot, rotate: generate a new key, publish `#key-2` in the DID
document, update the secret, re-sign active badges.

## Trust limits (state them, don't hide them)

- Scores come from the holder's own practice applications/mock interviews,
  computed client-side and stored on the badge row at publish. The guard
  trigger freezes them after issue, and signing attests the stored record —
  but this is **not a proctored assessment**, and the credential, PDF, and
  verify page all say so.
- A future hardening step is server-side score recomputation in the signing
  function from `practice_data` before signing; v1 signs the issued record
  after threshold/ownership/expiry checks.
- The recipient email is never stored raw: only `sha256$…` of
  `salt + normalized email`, with a per-badge random salt.
