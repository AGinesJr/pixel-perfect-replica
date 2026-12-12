# Tier 3 setup walls (Badgester)
Code merged disabled-safe; nothing purchased. Activation order:
1. Apply Supabase migrations in SQL Editor (after Tier 0-2): 20261212030000_tier3_tracker.sql, 20261212030200_tier3_extension.sql. Until applied: tracker rides Tier 1 JSONB sync; extension pairing shows not-available.
2. Lovable: confirm sync from main, Publish. Secrets already required from Tier 0-2 (SUPABASE_SERVICE_ROLE_KEY, Stripe, APP_BASE_URL) — extension endpoints + apply-prep/coaching reuse them; no new secrets.
3. Redeploy elevenlabs-session edge function (daily-rep purpose: 2-min reserve, own rate bucket). Until then voice reps reserve 15 min; paid-only either way.
4. Browser extension: load unpacked for test (extension/README.md). Store walls: Chrome Web Store $5 one-time developer fee (NOT paid — Fayt decision after Tier 3 testing), Edge/Firefox free, review timelines, Firefox gecko ID must swap to owned domain, privacy policy URL after domain lock-in. Generic positioning only, never job-board branded.
5. Live test checklist: tracker add/edit/delete/stale nudge + cross-device sync; match % with/without resume; apply-prep package saved to tracker; weekly recap share PNG; daily rep text (free) + voice (Pro); free-score warning + coaching-only after spend; extension pair -> save job -> tracker entry, revoke tokens.
