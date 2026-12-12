/**
 * Server-only HTTP endpoints for the Badgester browser extension (Tier 3C).
 *
 * POST /api/extension/pair     { code }            -> { token } (once)
 * POST /api/extension/save-job Bearer <token> job  -> tracker entry
 *
 * Pairing codes are created by a signed-in user in the app
 * (extension.functions.ts), stored only as SHA-256 hashes, expire in
 * 10 minutes, and are single-use: consumption is one conditional UPDATE,
 * so two racing pair attempts cannot both succeed. Extension tokens are
 * likewise stored only as hashes and can be revoked from the account page.
 *
 * Auth is a bearer token, never cookies, so CORS can safely allow any
 * origin (the extension's origin differs per browser/store). Nothing here
 * fetches the job URL — the payload is what the user saw and confirmed.
 */
import { serviceRest } from "./entitlement.server";
import { checkRateLimit } from "./rate-limit";
import {
  buildTrackerEntry,
  isExtensionToken,
  mergeTrackerEntry,
  normalizePairingCode,
  validateSaveJobPayload,
} from "./extension";

const NOT_READY =
  "The browser extension is not available yet. It turns on once the Tier 3 database update is applied.";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...extra },
  });
}

export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newExtensionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `bge_${b64}`;
}

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

async function readJson(request: Request): Promise<unknown> {
  // Cap body size: a job payload is a few KB; anything huge is abuse.
  const text = await request.text().catch(() => "");
  if (!text || text.length > 64_000) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function handlePair(request: Request): Promise<Response> {
  const limit = checkRateLimit(`extension-pair:${clientIp(request)}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return json({ ok: false, message: "Too many pairing attempts. Try again later." }, 429, {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }
  const body = (await readJson(request)) as { code?: unknown } | null;
  const code = normalizePairingCode(body?.code);
  // One generic message: never reveal whether a code exists/expired/was used.
  const invalid = json(
    {
      ok: false,
      message: "That pairing code is not valid. Generate a fresh code in Badgester and try again.",
    },
    401,
  );
  if (!code) return invalid;

  const nowIso = new Date().toISOString();
  // Atomic single-use consumption: only an unused, unexpired row matches.
  const consume = await serviceRest(
    `extension_pairing_codes?code_hash=eq.${await hashSecret(code)}&used_at=is.null&expires_at=gt.${encodeURIComponent(nowIso)}`,
    { method: "PATCH", prefer: "return=representation", body: { used_at: nowIso } },
  );
  if (!consume) return json({ ok: false, message: NOT_READY }, 503);
  if (!consume.ok) return json({ ok: false, message: NOT_READY }, 503);
  const rows = (await consume.json().catch(() => [])) as Array<{ user_id?: unknown }>;
  const userId =
    Array.isArray(rows) && typeof rows[0]?.user_id === "string" ? rows[0].user_id : null;
  if (!userId) return invalid;

  const token = newExtensionToken();
  const insert = await serviceRest("extension_tokens", {
    method: "POST",
    prefer: "return=minimal",
    body: { user_id: userId, token_hash: await hashSecret(token), label: "Browser extension" },
  });
  if (!insert || !insert.ok) return json({ ok: false, message: NOT_READY }, 503);
  // Raw token returned exactly once; only its hash is stored.
  return json({ ok: true, token });
}

async function handleSaveJob(request: Request): Promise<Response> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const unauthorized = json(
    {
      ok: false,
      message: "This extension is not paired. Pair it again from your Badgester account page.",
    },
    401,
  );
  if (!isExtensionToken(token)) return unauthorized;

  const tokenHash = await hashSecret(token);
  const lookup = await serviceRest(
    `extension_tokens?token_hash=eq.${tokenHash}&revoked_at=is.null&select=id,user_id&limit=1`,
    { method: "GET" },
  );
  if (!lookup) return json({ ok: false, message: NOT_READY }, 503);
  if (!lookup.ok) return json({ ok: false, message: NOT_READY }, 503);
  const tokenRows = (await lookup.json().catch(() => [])) as Array<{
    id?: unknown;
    user_id?: unknown;
  }>;
  const row = Array.isArray(tokenRows) ? tokenRows[0] : undefined;
  if (!row || typeof row.user_id !== "string" || typeof row.id !== "string") return unauthorized;
  const userId = row.user_id;

  const limit = checkRateLimit(`extension-save:${userId}`, 60, 60 * 60 * 1000);
  if (!limit.allowed) {
    return json({ ok: false, message: "Too many saves in the last hour. Try again later." }, 429, {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }

  const validation = validateSaveJobPayload(await readJson(request));
  if (!validation.ok) return json({ ok: false, message: validation.message }, 400);

  // Append to the existing tracker JSONB on practice_data (Tier 1 store).
  const existing = await serviceRest(
    `practice_data?user_id=eq.${encodeURIComponent(userId)}&select=tracker&limit=1`,
    { method: "GET" },
  );
  if (!existing || !existing.ok) return json({ ok: false, message: NOT_READY }, 503);
  const practiceRows = (await existing.json().catch(() => [])) as Array<{ tracker?: unknown }>;
  const currentTracker = Array.isArray(practiceRows) ? practiceRows[0]?.tracker : undefined;

  const entry = buildTrackerEntry(validation.job, crypto.randomUUID(), new Date().toISOString());
  const { tracker, duplicate } = mergeTrackerEntry(currentTracker, entry);
  if (duplicate) {
    return json({ ok: true, duplicate: true, message: "Already in your tracker." });
  }

  // Upsert: creates the practice_data row for users who paired before
  // ever syncing; merge-duplicates only writes the columns provided.
  const write = await serviceRest("practice_data?on_conflict=user_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { user_id: userId, tracker, updated_at: new Date().toISOString() },
  });
  if (!write || !write.ok) return json({ ok: false, message: NOT_READY }, 503);

  // Best-effort last-used stamp; never fail the save over it.
  void serviceRest(`extension_tokens?id=eq.${encodeURIComponent(row.id)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { last_used_at: new Date().toISOString() },
  });

  return json({
    ok: true,
    duplicate: false,
    entryId: entry.id,
    message: "Saved to your Badgester tracker.",
  });
}

/** Entry point wired in src/server.ts for /api/extension/*. */
export async function handleExtensionApi(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "POST") {
    return json({ ok: false, message: "Method not allowed." }, 405);
  }
  const pathname = new URL(request.url).pathname;
  if (pathname === "/api/extension/pair") return handlePair(request);
  if (pathname === "/api/extension/save-job") return handleSaveJob(request);
  return json({ ok: false, message: "Not found." }, 404);
}
