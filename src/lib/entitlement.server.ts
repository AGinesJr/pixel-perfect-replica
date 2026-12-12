/**
 * Server-only entitlement I/O: Supabase token verification + service-role
 * reads/writes against public.subscriptions (the entitlement truth).
 *
 * Degradation contract: when SUPABASE_SERVICE_ROLE_KEY is unset or the
 * Tier 0 migration has not been applied yet, reads report
 * `available: false` instead of throwing, so the app keeps working on the
 * free tier and checkout stays honestly disabled. Nothing here ever treats
 * an unreadable store as Pro.
 */
import { derivePlan, type EntitlementRow, type Plan } from "./entitlement";

export type VerifiedUser = { id: string; email: string | null };

function supabaseUrl(): string | null {
  const url = process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
  return url ? url.replace(/\/$/, "") : null;
}
function publishableKey(): string | null {
  return (
    process.env["SUPABASE_PUBLISHABLE_KEY"] ??
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ??
    process.env["SUPABASE_ANON_KEY"] ??
    process.env["VITE_SUPABASE_ANON_KEY"] ??
    null
  );
}
function serviceRoleKey(): string | null {
  return process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? null;
}

export function entitlementStoreConfigured(): boolean {
  return Boolean(supabaseUrl() && serviceRoleKey());
}

/** Verifies a Supabase access token server-side. Returns the user or null. */
export async function verifiedUser(
  accessToken: string | undefined,
): Promise<VerifiedUser | null> {
  if (!accessToken) return null;
  const url = supabaseUrl();
  const key = publishableKey();
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: unknown; email?: unknown };
    if (typeof body.id !== "string" || !body.id) return null;
    return { id: body.id, email: typeof body.email === "string" ? body.email : null };
  } catch {
    return null;
  }
}

async function serviceRest(
  path: string,
  init: { method: string; body?: unknown; prefer?: string },
): Promise<Response | null> {
  const url = supabaseUrl();
  const key = serviceRoleKey();
  if (!url || !key) return null;
  try {
    return await fetch(`${url}/rest/v1/${path}`, {
      method: init.method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(init.prefer ? { Prefer: init.prefer } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return null;
  }
}

const ROW_SELECT =
  "user_id,stripe_customer_id,stripe_subscription_id,status,price_id,current_period_end,cancel_at_period_end,free_score_used_at";

export type EntitlementLookup = {
  available: boolean;
  row: EntitlementRow | null;
  plan: Plan;
};

export async function getEntitlement(userId: string): Promise<EntitlementLookup> {
  const res = await serviceRest(
    `subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=${ROW_SELECT}`,
    { method: "GET" },
  );
  if (!res || !res.ok) return { available: false, row: null, plan: "free" };
  const rows = (await res.json().catch(() => null)) as EntitlementRow[] | null;
  if (!Array.isArray(rows)) return { available: false, row: null, plan: "free" };
  const row = rows[0] ?? null;
  return { available: true, row, plan: derivePlan(row) };
}

export async function getEntitlementByCustomer(
  customerId: string,
): Promise<EntitlementLookup> {
  const res = await serviceRest(
    `subscriptions?stripe_customer_id=eq.${encodeURIComponent(customerId)}&select=${ROW_SELECT}`,
    { method: "GET" },
  );
  if (!res || !res.ok) return { available: false, row: null, plan: "free" };
  const rows = (await res.json().catch(() => null)) as EntitlementRow[] | null;
  if (!Array.isArray(rows)) return { available: false, row: null, plan: "free" };
  const row = rows[0] ?? null;
  return { available: true, row, plan: derivePlan(row) };
}

/**
 * Upsert the entitlement row for a user. Only provided fields are written,
 * so a webhook status update never clobbers free_score_used_at. Returns
 * false when the store is unavailable (caller decides whether to fail).
 */
export async function upsertEntitlement(
  userId: string,
  fields: Partial<{
    stripe_customer_id: string | null;
    stripe_subscription_id: string | null;
    status: string;
    price_id: string | null;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
    free_score_used_at: string | null;
  }>,
): Promise<boolean> {
  const res = await serviceRest("subscriptions?on_conflict=user_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { user_id: userId, ...fields },
  });
  return Boolean(res?.ok);
}

/** Mirror plan/customer onto profiles when a profile row already exists. */
export async function syncProfilePlan(
  userId: string,
  plan: Plan,
  customerId: string | null,
): Promise<void> {
  // PATCH only: never insert an empty profile (it would overwrite local
  // profile fields on the next cloud sync). Subscriptions is the truth.
  await serviceRest(`profiles?user_id=eq.${encodeURIComponent(userId)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { plan, ...(customerId ? { stripe_customer_id: customerId } : {}) },
  });
}

/**
 * Atomically claim the one free score. Returns:
 * - "claimed": this call consumed it
 * - "used": it was already consumed
 * - "unavailable": store unreadable; caller degrades to a tight rate limit
 */
export async function claimFreeScore(
  userId: string,
): Promise<{ result: "claimed"; claimedAt: string } | { result: "used" | "unavailable" }> {
  const now = new Date().toISOString();
  // Conditional update first: only succeeds while free_score_used_at is null.
  const patch = await serviceRest(
    `subscriptions?user_id=eq.${encodeURIComponent(userId)}&free_score_used_at=is.null`,
    {
      method: "PATCH",
      prefer: "return=representation",
      body: { free_score_used_at: now },
    },
  );
  if (!patch || !patch.ok) return { result: "unavailable" };
  const patched = (await patch.json().catch(() => [])) as unknown[];
  if (Array.isArray(patched) && patched.length > 0) {
    void mirrorFreeScore(userId, now);
    return { result: "claimed", claimedAt: now };
  }
  // No row updated: either no entitlement row yet, or already used.
  const lookup = await getEntitlement(userId);
  if (!lookup.available) return { result: "unavailable" };
  if (lookup.row) return { result: "used" };
  // Insert-if-absent (never merge): a concurrent claim's timestamp must win.
  const insert = await serviceRest("subscriptions?on_conflict=user_id", {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: { user_id: userId, status: "none", free_score_used_at: now },
  });
  if (!insert || !insert.ok) return { result: "unavailable" };
  // Re-read to confirm we won any insert race with a concurrent claim.
  const confirm = await getEntitlement(userId);
  if (confirm.row?.free_score_used_at === now) {
    void mirrorFreeScore(userId, now);
    return { result: "claimed", claimedAt: now };
  }
  return { result: confirm.available ? "used" : "unavailable" };
}

async function mirrorFreeScore(userId: string, usedAt: string): Promise<void> {
  await serviceRest(`profiles?user_id=eq.${encodeURIComponent(userId)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { free_score_used_at: usedAt },
  });
}

export async function recordWebhookEvent(eventId: string, type: string): Promise<boolean> {
  if (!eventId) return false;
  const res = await serviceRest("stripe_webhook_events?on_conflict=id", {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: { id: eventId, type },
  });
  return Boolean(res?.ok);
}

export async function webhookEventSeen(eventId: string): Promise<boolean> {
  if (!eventId) return false;
  const res = await serviceRest(
    `stripe_webhook_events?id=eq.${encodeURIComponent(eventId)}&select=id`,
    { method: "GET" },
  );
  if (!res || !res.ok) return false;
  const rows = (await res.json().catch(() => [])) as unknown[];
  return Array.isArray(rows) && rows.length > 0;
}

/** Release a free-score claim when the AI call it guarded fails. */
export async function releaseFreeScore(userId: string, claimedAt: string): Promise<void> {
  await serviceRest(
    `subscriptions?user_id=eq.${encodeURIComponent(userId)}&free_score_used_at=eq.${encodeURIComponent(claimedAt)}`,
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: { free_score_used_at: null },
    },
  );
  await serviceRest(
    `profiles?user_id=eq.${encodeURIComponent(userId)}&free_score_used_at=eq.${encodeURIComponent(claimedAt)}`,
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: { free_score_used_at: null },
    },
  );
}
