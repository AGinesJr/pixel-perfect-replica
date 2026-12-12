// ElevenLabs voice-session token issuer.
//
// Tier 0 hardening: Pro entitlement is required (subscriptions table via
// service role), session starts are rate-limited per user, and CORS is an
// allowlist instead of "*". Set ALLOWED_ORIGINS (comma-separated) in the
// function secrets to override the defaults for a custom domain.
//
// Tier 3 daily rep: callers may pass { purpose: "daily_rep" } for the
// 60-second question of the day. Entitlement, rate limit, and the
// monthly cap are identical and fail-closed; only the reservation is
// smaller (2 minutes instead of 15), matching the client's hard
// 90-second session cap. Unknown purposes are rejected.
import { createClient } from "npm:@supabase/supabase-js@2";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://career-compass-ai-5798.lovable.app",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
];

function allowedOrigins(): string[] {
  const configured = Deno.env.get("ALLOWED_ORIGINS");
  if (!configured) return DEFAULT_ALLOWED_ORIGINS;
  return configured
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin")?.replace(/\/$/, "");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    Vary: "Origin",
  };
  if (origin && allowedOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

// Per-instance fixed-window limiter: bounds credit burn from one account
// even before a shared store exists. 6 session starts per hour.
const RATE_LIMIT = 6;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const buckets = new Map<string, { count: number; resetAt: number }>();

function rateLimited(userId: string, limit: number = RATE_LIMIT): boolean {
  const now = Date.now();
  const bucket = buckets.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= 10000) {
      for (const [key, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(key);
      }
    }
    buckets.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  if (bucket.count >= limit) return true;
  bucket.count += 1;
  return false;
}

Deno.serve(async (req: Request) => {
  const headers = corsHeaders(req);
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  // Browser callers from non-allowlisted origins get no CORS grant; reject
  // explicitly so the failure is diagnosable instead of a silent CORS error.
  const origin = req.headers.get("Origin")?.replace(/\/$/, "");
  if (origin && !allowedOrigins().includes(origin)) {
    return jsonResponse({ error: "Origin not allowed." }, 403);
  }

  // Optional purpose; absent body = full interview (back-compat).
  let purpose = "interview";
  try {
    const body = (await req.clone().json().catch(() => null)) as
      | { purpose?: unknown }
      | null;
    if (body && body.purpose !== undefined) {
      if (body.purpose !== "interview" && body.purpose !== "daily_rep") {
        return jsonResponse({ error: "Unknown voice session purpose." }, 400);
      }
      purpose = body.purpose;
    }
  } catch {
    // Unparseable body: treat as a plain interview request.
  }
  const reserveMinutes = purpose === "daily_rep" ? 2 : 15;

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Sign in to start a voice interview." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseKey =
      Deno.env.get("SUPABASE_ANON_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const elevenLabsKey = Deno.env.get("ELEVENLABS_API_KEY");
    const agentId = Deno.env.get("ELEVENLABS_AGENT_ID");

    if (!supabaseUrl || !supabaseKey) {
      console.error("Supabase URL or public key is missing.");
      return jsonResponse({ error: "Voice interviews are not configured." }, 500);
    }
    if (!elevenLabsKey || !agentId) {
      console.error("ElevenLabs secrets are missing.");
      return jsonResponse({ error: "Voice interviews are not configured." }, 500);
    }

    // Validate the caller's Supabase access token.
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return jsonResponse(
        { error: "Your session is invalid. Please sign in again." },
        401,
      );
    }

    // Pro check against server entitlement truth. Fail closed: without a
    // readable subscriptions row nobody burns ElevenLabs credits.
    if (!serviceRoleKey) {
      console.error("SUPABASE_SERVICE_ROLE_KEY is missing.");
      return jsonResponse({ error: "Voice interviews are not configured." }, 500);
    }
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: rows, error: entitlementError } = await admin
      .from("subscriptions")
      .select("status,current_period_end,plan_kind")
      .eq("user_id", data.user.id)
      .limit(1);
    if (entitlementError) {
      console.error("Entitlement lookup failed:", entitlementError.message);
      return jsonResponse(
        { error: "Voice interviews are not available right now." },
        503,
      );
    }
    const row = rows?.[0] as
      | { status?: string; current_period_end?: string | null; plan_kind?: string | null }
      | undefined;
    const graceMs = 72 * 60 * 60 * 1000;
    const periodOk =
      !row?.current_period_end ||
      Date.parse(row.current_period_end) + graceMs > Date.now();
    const isPro =
      (row?.status === "active" || row?.status === "trialing") && periodOk;
    if (!isPro) {
      return jsonResponse(
        {
          error:
            "Voice mock interviews are a paid feature. Upgrade to Pro ($19.99/month) or the Student plan ($9.99/month) to unlock them.",
          code: "PRO_REQUIRED",
        },
        403,
      );
    }

    // Session-start rate limit BEFORE reserving minutes: checking after
    // the reserve burned cap-minutes on every 429. Daily reps get their
    // own smaller bucket so rep retries cannot eat interview starts.
    if (
      purpose === "daily_rep"
        ? rateLimited(`${data.user.id}:daily_rep`, 3)
        : rateLimited(data.user.id)
    ) {
      return jsonResponse(
        { error: "Voice session limit reached for now. Try again later." },
        429,
      );
    }

    // Monthly voice-minute caps (Tier 1.16): Pro 180, Student/Semester 90.
    // Reserve the session up front (15 min interview / 2 min daily rep);
    // fail closed when the usage store is unavailable so credits cannot
    // burn unbounded.
    const capMinutes = row?.plan_kind === "student" || row?.plan_kind === "semester" ? 90 : 180;
    const month = new Date().toISOString().slice(0, 7);
    const { data: usageRows, error: usageError } = await admin
      .from("voice_usage")
      .select("minutes_reserved,sessions")
      .eq("user_id", data.user.id)
      .eq("month", month)
      .limit(1);
    if (usageError) {
      console.error("Voice usage lookup failed:", usageError.message);
      return jsonResponse({ error: "Voice interviews are not available right now." }, 503);
    }
    const used = usageRows?.[0]?.minutes_reserved ?? 0;
    if (used + reserveMinutes > capMinutes) {
      return jsonResponse(
        {
          error: `You have used your ${capMinutes} voice minutes for this month. They reset next month.`,
          code: "VOICE_CAP_REACHED",
        },
        403,
      );
    }
    const { error: reserveError } = await admin.from("voice_usage").upsert(
      {
        user_id: data.user.id,
        month,
        minutes_reserved: used + reserveMinutes,
        sessions: (usageRows?.[0]?.sessions ?? 0) + 1,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,month" },
    );
    if (reserveError) {
      console.error("Voice usage reserve failed:", reserveError.message);
      return jsonResponse({ error: "Voice interviews are not available right now." }, 503);
    }

    // Request a short-lived WebRTC token. Never send the API key to the browser.
    const tokenUrl = new URL(
      "https://api.elevenlabs.io/v1/convai/conversation/token",
    );
    tokenUrl.searchParams.set("agent_id", agentId);
    tokenUrl.searchParams.set("participant_name", data.user.id);

    const elevenLabsResponse = await fetch(tokenUrl, {
      method: "GET",
      headers: { "xi-api-key": elevenLabsKey },
    });

    const refundReservation = async () => {
      // Best-effort, guarded on the exact reserved total so a concurrent
      // session's reservation is never clobbered.
      await admin
        .from("voice_usage")
        .update({
          minutes_reserved: used,
          sessions: usageRows?.[0]?.sessions ?? 0,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", data.user.id)
        .eq("month", month)
        .eq("minutes_reserved", used + reserveMinutes);
    };

    if (!elevenLabsResponse.ok) {
      await refundReservation();
      const upstreamDetails = await elevenLabsResponse.text().catch(() => "");
      console.error(
        "ElevenLabs token request failed:",
        elevenLabsResponse.status,
        upstreamDetails.slice(0, 1000),
      );
      return jsonResponse(
        {
          error:
            "ElevenLabs could not start a session. Check your agent configuration.",
          code: "ELEVENLABS_TOKEN_REQUEST_FAILED",
          upstreamStatus: elevenLabsResponse.status,
        },
        502,
      );
    }

    const result = await elevenLabsResponse.json();
    if (typeof result.token !== "string" || !result.token) {
      await refundReservation();
      console.error("ElevenLabs returned no session token.");
      return jsonResponse({ error: "No voice session token was returned." }, 502);
    }

    return jsonResponse({
      token: result.token,
      conversationId: result.conversation_id ?? null,
    });
  } catch (error) {
    console.error(
      "elevenlabs-session failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return jsonResponse(
      { error: "Unable to start the voice interview right now." },
      500,
    );
  }
});
