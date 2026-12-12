# Tier 3 B setup — apply-with-prep, weekly recap, daily rep, free-tier softening (Dec 12, 2026)

No purchases, no new vendor, no new secrets, **no database migration**.
Tier 0–2 setup must already be complete. Everything below degrades
honestly (disabled-safe) until its step is done.

## What shipped

1. **Apply-with-prep package** — on a real job's guided-apply panel:
   tailored resume bullets + cover draft + 3 likely interview
   questions, saved into that job's tracker entry notes. AI call is a
   server function (`applyPrepPackage`), Pro-gated server-side,
   rate-limited 10/hour/user, same timeout/validation as existing AI.
   Unknowns stay `[bracketed]`; nothing is invented. Free path: the
   local guided-apply drafts above it, explained in the panel.
2. **Weekly recap card** — dashboard, next to the daily rep. Built
   only from recorded activity (local + cloud merged progress):
   applications practiced, tracker moves, score change, streak, XP,
   quests, reps. Shareable 1200×630 canvas PNG (stats only — no name,
   resume, or employer details). No new dependencies.
3. **Daily rep** — one 60-second question a day on the dashboard.
   Text is free for everyone; voice is paid-only and goes through the
   existing ElevenLabs entitlement + monthly-cap flow (fail-closed),
   hard-capped at 90 seconds client-side. Either mode banks +15 XP
   once a day and keeps the streak alive.
4. **Free-tier softening** — the apply page warns before the one free
   numeric score is spent (explicit acknowledgment checkbox). After
   it, practice stays open with free coaching-only feedback
   (strengths/gaps/fix-it plan, no numeric score anywhere), budgeted
   server-side: free accounts 10/day, anonymous 3/hour/IP, Pro 20/hour.
   Coaching never claims the free score.

## Wall steps

1. **Redeploy the `elevenlabs-session` Supabase Edge Function** from
   `supabase/functions/elevenlabs-session/index.ts`. This is the only
   deploy step. It adds `{ purpose: "daily_rep" }` handling: same Pro
   check, same monthly cap, same fail-closed behavior — a daily rep
   just reserves 2 cap-minutes instead of a full interview's 15, with
   its own 3/hour start limit.
   - Until redeployed, voice reps still work for paid users but
     reserve 15 minutes each (the old function ignores `purpose`).
     Nothing breaks and nobody unpaid gets voice; the cap just drains
     faster. Redeploy before promoting voice reps.
2. **Republish the app** (Lovable) so the new server functions
   (`applyPrepPackage`, `coachingFeedback`) go live. They reuse the
   existing `LOVABLE_API_KEY` AI gateway configuration — no new secret.
   - Until republished, the new UI simply is not present; after
     publishing, if the AI key were missing the panels show the same
     "AI is not configured" error as scoring does today.
3. **No migration**: daily reps ride in the existing engagement JSON,
   prep packages in tracker-entry notes, both already synced by the
   Tier 1/2 cloud progress store. Older clients ignore the new fields.

## Verification after publish

- Free account: apply page shows the free-score warning + checkbox;
  after scoring once, the same page offers free coaching (no number)
  instead of a wall.
- Pro account: build a prep package from a real job; confirm it lands
  in the tracker entry notes on the dashboard, stage unchanged.
- Dashboard: daily rep text banks +15 XP once; weekly recap numbers
  match the week's activity; share image downloads/posts.
- Pro voice rep: completes inside ~90s; `voice_usage.minutes_reserved`
  increases by 2, not 15. Free account: no voice button, text rep
  offered instead; direct token request still returns 403.
