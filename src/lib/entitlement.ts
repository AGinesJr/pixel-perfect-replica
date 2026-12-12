/**
 * Pure entitlement / billing logic shared by server functions and unit tests.
 * No secrets, no network, no process.env reads live here — callers pass values
 * in. Server-only I/O lives in entitlement.server.ts.
 */

export type Plan = "free" | "pro";

export type SubscriptionStatus =
  | "none"
  | "incomplete"
  | "incomplete_expired"
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "paused";

export type EntitlementRow = {
  user_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: SubscriptionStatus | string;
  price_id: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  free_score_used_at: string | null;
  plan_kind?: string | null;
};

/** Grace after period end so a delayed renewal webhook does not lock out a payer. */
export const ENTITLEMENT_GRACE_MS = 72 * 60 * 60 * 1000;

export function derivePlan(
  row: Pick<EntitlementRow, "status" | "current_period_end"> | null | undefined,
  now: number = Date.now(),
): Plan {
  if (!row) return "free";
  if (row.status !== "active" && row.status !== "trialing") return "free";
  if (row.current_period_end) {
    const end = Date.parse(row.current_period_end);
    if (Number.isFinite(end) && end + ENTITLEMENT_GRACE_MS <= now) return "free";
  }
  return "pro";
}

export type EvaluateDecision =
  | { allowed: true; reason: "pro" | "free-score" | "entitlement-unavailable" }
  | { allowed: false; reason: "free-score-used" | "login-required" };

/**
 * Decide whether an evaluate (resume score) call may proceed.
 * `entitlementAvailable=false` means the server could not read the
 * entitlement store (migration/secrets not applied yet): degrade to the
 * tight anonymous-style budget instead of breaking the free funnel, and
 * never treat that state as Pro.
 */
export function evaluateDecision(input: {
  userId: string | null;
  row: EntitlementRow | null;
  entitlementAvailable: boolean;
  now?: number;
}): EvaluateDecision {
  if (!input.userId) return { allowed: true, reason: "entitlement-unavailable" };
  if (!input.entitlementAvailable) return { allowed: true, reason: "entitlement-unavailable" };
  if (derivePlan(input.row, input.now) === "pro") return { allowed: true, reason: "pro" };
  if (input.row?.free_score_used_at) return { allowed: false, reason: "free-score-used" };
  return { allowed: true, reason: "free-score" };
}

export type CoachingDecision = {
  allowed: true;
  /** Budget tier the caller must enforce with the rate limiter. */
  budget: "pro" | "free" | "anonymous" | "entitlement-unavailable";
};

/**
 * Coaching-only feedback (Tier 3 free-tier softening) is open to every
 * tier — it is the free practice path after the one numeric score — but
 * the budget differs: Pro roomy, free accounts a daily allowance,
 * anonymous callers the same tight per-IP budget as the free score.
 * An unreadable entitlement store never upgrades anyone to Pro; it
 * degrades to the tight budget instead of closing the free path.
 */
export function coachingDecision(input: {
  userId: string | null;
  row: EntitlementRow | null;
  entitlementAvailable: boolean;
  now?: number;
}): CoachingDecision {
  if (!input.userId) return { allowed: true, budget: "anonymous" };
  if (!input.entitlementAvailable) return { allowed: true, budget: "entitlement-unavailable" };
  if (derivePlan(input.row, input.now) === "pro") return { allowed: true, budget: "pro" };
  return { allowed: true, budget: "free" };
}

/** Normalize a candidate base URL; returns "" when unusable. */
export function normalizeBaseUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value.trim());
    const isLocal =
      url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) return "";
    return url.origin;
  } catch {
    return "";
  }
}

/**
 * Hosts trusted for the request-derived fallback below: local dev and the
 * Lovable hosting domains the app actually runs on. Anything else must be
 * named explicitly in APP_BASE_URL.
 */
function isTrustedFallbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".lovable.app") ||
    host.endsWith(".lovable.dev") ||
    host.endsWith(".lovableproject.com")
  );
}

function normalizeFallbackBaseUrl(value: string | null | undefined): string {
  const normalized = normalizeBaseUrl(value);
  if (!normalized) return "";
  try {
    return isTrustedFallbackHost(new URL(normalized).hostname) ? normalized : "";
  } catch {
    return "";
  }
}

/**
 * Resolve the public base URL for Stripe redirects.
 *
 * A valid APP_BASE_URL (operator-configured, any https origin) always
 * wins and is REQUIRED in production on a custom domain. When it is
 * unset, the fallback derives from the incoming request (Origin header,
 * then forwarded host/proto, then the request URL) — but only for
 * trusted fallback hosts (localhost / *.lovable.app / *.lovable.dev /
 * *.lovableproject.com). Origin and forwarded-host headers are
 * attacker-controllable, so trusting them for arbitrary hosts would let
 * a crafted request point Stripe's success/return URL at a phishing
 * site. An untrusted fallback resolves to "" and billing reports
 * not-live instead of redirecting somewhere unverified.
 */
export function resolveAppBaseUrl(input: {
  configured?: string | null | undefined;
  origin?: string | null | undefined;
  forwardedHost?: string | null | undefined;
  forwardedProto?: string | null | undefined;
  host?: string | null | undefined;
  requestUrl?: string | null | undefined;
}): string {
  const configured = normalizeBaseUrl(input.configured);
  if (configured) return configured;
  const origin = normalizeFallbackBaseUrl(input.origin);
  if (origin) return origin;
  const host = (input.forwardedHost || input.host || "").split(",")[0]?.trim();
  if (host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    const proto = (input.forwardedProto || "https").split(",")[0]?.trim().toLowerCase();
    const fromHost = normalizeFallbackBaseUrl(`${proto === "http" ? "http" : "https"}://${host}`);
    if (fromHost) return fromHost;
  }
  return normalizeFallbackBaseUrl(input.requestUrl);
}

export function buildCheckoutForm(input: {
  priceId: string;
  baseUrl: string;
  userId: string;
  customerId?: string | null | undefined;
  email?: string | null | undefined;
  /** pro/student = recurring subscription; semester = one-time pass. */
  planKind?: "pro" | "student" | "semester" | undefined;
}): URLSearchParams {
  const planKind = input.planKind ?? "pro";
  const form = new URLSearchParams({
    mode: planKind === "semester" ? "payment" : "subscription",
    "line_items[0][price]": input.priceId,
    "line_items[0][quantity]": "1",
    success_url: `${input.baseUrl}/dashboard?upgraded=1`,
    cancel_url: `${input.baseUrl}/dashboard`,
    allow_promotion_codes: "true",
    client_reference_id: input.userId,
    "metadata[supabase_user_id]": input.userId,
    "metadata[plan_kind]": planKind,
    ...(planKind === "semester"
      ? {}
      : {
          "subscription_data[metadata][supabase_user_id]": input.userId,
          "subscription_data[metadata][plan_kind]": planKind,
        }),
  });
  if (input.customerId) {
    form.set("customer", input.customerId);
  } else if (input.email) {
    form.set("customer_email", input.email);
  }
  return form;
}

/** Parse a Stripe-Signature header into timestamp + v1 signatures. */
export function parseStripeSignatureHeader(
  header: string | null | undefined,
): { timestamp: number; signatures: string[] } | null {
  if (!header) return null;
  let timestamp = NaN;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, ...rest] = part.trim().split("=");
    const value = rest.join("=").trim();
    if (key === "t") timestamp = Number(value);
    if (key === "v1" && value) signatures.push(value);
  }
  if (!Number.isFinite(timestamp) || signatures.length === 0) return null;
  return { timestamp, signatures };
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify a Stripe webhook signature (HMAC-SHA256 over `${t}.${payload}`)
 * using Web Crypto so it runs on Workers and Node alike.
 */
export async function verifyStripeSignature(input: {
  payload: string;
  signatureHeader: string | null | undefined;
  secret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): Promise<boolean> {
  const parsed = parseStripeSignatureHeader(input.signatureHeader);
  if (!parsed || !input.secret) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? 300;
  if (Math.abs(now - parsed.timestamp) > tolerance) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(input.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${parsed.timestamp}.${input.payload}`),
  );
  const expected = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return parsed.signatures.some((signature) => timingSafeEqualHex(signature, expected));
}

export type StripeWebhookAction = {
  eventId: string;
  type: string;
  /** Supabase user id when the event carries one (checkout / subscription metadata). */
  userId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  /** Subscription status when the event object is a subscription. */
  status: string | null;
  priceId: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean | null;
  planKind: string | null;
  /** checkout.session.completed payment_status, when present. */
  paymentStatus: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
function asString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/**
 * Extract the entitlement-relevant fields from a Stripe event. Returns null
 * for event types we do not act on. Pure: unit-tested with mocked events.
 */
export function stripeWebhookAction(event: unknown): StripeWebhookAction | null {
  const root = asRecord(event);
  const type = asString(root["type"]);
  const eventId = asString(root["id"]) ?? "";
  if (!type) return null;
  const object = asRecord(asRecord(root["data"])["object"]);
  const metadata = asRecord(object["metadata"]);
  const metadataUserId = asString(metadata["supabase_user_id"]);

  if (type === "checkout.session.completed") {
    return {
      eventId,
      type,
      userId: asString(object["client_reference_id"]) ?? metadataUserId,
      customerId: asString(object["customer"]),
      subscriptionId: asString(object["subscription"]),
      status: null,
      priceId: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: null,
      planKind: asString(metadata["plan_kind"]),
      paymentStatus: asString(object["payment_status"]),
    };
  }
  if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const items = asRecord(object["items"]);
    const firstItem = asRecord(Array.isArray(items["data"]) ? items["data"][0] : null);
    const price = asRecord(firstItem["price"]);
    // Newer Stripe API versions put current_period_end on the item.
    const periodEndSeconds =
      typeof object["current_period_end"] === "number"
        ? (object["current_period_end"] as number)
        : typeof firstItem["current_period_end"] === "number"
          ? (firstItem["current_period_end"] as number)
          : null;
    return {
      eventId,
      type,
      userId: metadataUserId,
      customerId: asString(object["customer"]),
      subscriptionId: asString(object["id"]),
      status: type === "customer.subscription.deleted" ? "canceled" : asString(object["status"]),
      priceId: asString(price["id"]),
      currentPeriodEnd: periodEndSeconds
        ? new Date(periodEndSeconds * 1000).toISOString()
        : null,
      cancelAtPeriodEnd:
        typeof object["cancel_at_period_end"] === "boolean"
          ? (object["cancel_at_period_end"] as boolean)
          : null,
      planKind: asString(metadata["plan_kind"]),
      paymentStatus: null,
    };
  }
  return null;
}

/** Extract subscription fields from a Stripe subscription object (REST fetch). */
export function subscriptionFields(subscription: unknown): {
  status: string | null;
  priceId: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean | null;
  customerId: string | null;
  userId: string | null;
} {
  const object = asRecord(subscription);
  const items = asRecord(object["items"]);
  const firstItem = asRecord(Array.isArray(items["data"]) ? items["data"][0] : null);
  const price = asRecord(firstItem["price"]);
  const periodEndSeconds =
    typeof object["current_period_end"] === "number"
      ? (object["current_period_end"] as number)
      : typeof firstItem["current_period_end"] === "number"
        ? (firstItem["current_period_end"] as number)
        : null;
  return {
    status: asString(object["status"]),
    priceId: asString(price["id"]),
    currentPeriodEnd: periodEndSeconds ? new Date(periodEndSeconds * 1000).toISOString() : null,
    cancelAtPeriodEnd:
      typeof object["cancel_at_period_end"] === "boolean"
        ? (object["cancel_at_period_end"] as boolean)
        : null,
    customerId: asString(object["customer"]),
    userId: asString(asRecord(object["metadata"])["supabase_user_id"]),
  };
}
