import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { checkRateLimit, rateLimitError } from "./rate-limit";
import { buildCheckoutForm, resolveAppBaseUrl } from "./entitlement";
import {
  entitlementStoreConfigured,
  getEntitlement,
  getEntitlementByCustomer,
  getStudentVerification,
  upsertEntitlement,
  upsertStudentVerification,
  verifiedUser,
} from "./entitlement.server";
import { isStudentEmail, studentVerificationDue } from "./pricing";

/**
 * Stripe subscription ($19.99/mo) + entitlement truth.
 *
 * Checkout stays honestly disabled until every piece that makes a payment
 * unlock Pro is configured: STRIPE_SECRET_KEY, STRIPE_PRICE_ID,
 * STRIPE_WEBHOOK_SECRET, and the Supabase entitlement store
 * (SUPABASE_SERVICE_ROLE_KEY + Tier 0 migration). Nobody pays for nothing.
 * APP_BASE_URL is required on a custom domain; when unset, redirect URLs
 * derive from the request only for trusted Lovable/localhost hosts (see
 * resolveAppBaseUrl) so spoofed Origin headers cannot steer Stripe.
 */
const NOT_LIVE_MESSAGE =
  "Subscriptions are not live yet. The free resume score is available now; Pro opens once billing is connected.";

function billingConfigured(): boolean {
  return Boolean(
    process.env["STRIPE_SECRET_KEY"] &&
      process.env["STRIPE_PRICE_ID"] &&
      process.env["STRIPE_WEBHOOK_SECRET"] &&
      entitlementStoreConfigured(),
  );
}

function requestBaseUrl(): string {
  try {
    const request = getRequest();
    const headers = request?.headers;
    return resolveAppBaseUrl({
      configured: process.env["APP_BASE_URL"],
      origin: headers?.get("origin"),
      forwardedHost: headers?.get("x-forwarded-host"),
      forwardedProto: headers?.get("x-forwarded-proto"),
      host: headers?.get("host"),
      requestUrl: request?.url,
    });
  } catch {
    return resolveAppBaseUrl({ configured: process.env["APP_BASE_URL"] });
  }
}

async function stripePost(
  path: string,
  form: URLSearchParams,
): Promise<Record<string, unknown> | null> {
  const secret = process.env["STRIPE_SECRET_KEY"];
  if (!secret) return null;
  try {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function stripeGet(path: string): Promise<Record<string, unknown> | null> {
  const secret = process.env["STRIPE_SECRET_KEY"];
  if (!secret) return null;
  try {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Find an existing Stripe customer for this user by verified email.
 * Only reuse one that is tagged with this user id, or that no other
 * account has claimed in the entitlement store.
 */
async function findCustomerByEmail(
  userId: string,
  email: string | null,
): Promise<string | null> {
  if (!email) return null;
  const body = await stripeGet(
    `customers?email=${encodeURIComponent(email)}&limit=10`,
  );
  const data = Array.isArray(body?.["data"]) ? (body["data"] as unknown[]) : [];
  for (const entry of data) {
    const customer = entry as { id?: unknown; metadata?: Record<string, unknown> };
    if (typeof customer.id !== "string") continue;
    if (customer.metadata?.["supabase_user_id"] === userId) return customer.id;
  }
  for (const entry of data) {
    const customer = entry as { id?: unknown; metadata?: Record<string, unknown> };
    if (typeof customer.id !== "string") continue;
    const tagged = customer.metadata?.["supabase_user_id"];
    if (typeof tagged === "string" && tagged && tagged !== userId) continue;
    const claimed = await getEntitlementByCustomer(customer.id);
    if (claimed.available && !claimed.row) return customer.id;
    if (claimed.row?.user_id === userId) return customer.id;
  }
  return null;
}

const accessTokenInput = z.string().max(4096).optional();

export const createCheckoutSession = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({
      accessToken: accessTokenInput,
      plan: z.enum(["pro", "student", "semester"]).optional(),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const planKind = data.plan ?? "pro";
    const priceEnv =
      planKind === "student"
        ? "STRIPE_PRICE_ID_STUDENT"
        : planKind === "semester"
          ? "STRIPE_PRICE_ID_SEMESTER"
          : "STRIPE_PRICE_ID";
    if (!billingConfigured() || !process.env[priceEnv]) {
      return {
        configured: false as const,
        url: null,
        message:
          planKind === "pro"
            ? NOT_LIVE_MESSAGE
            : "Student plans are not live yet. They open once student billing is connected.",
      };
    }
    const user = await verifiedUser(data.accessToken);
    if (!user) {
      return {
        configured: false as const,
        url: null,
        message: "Sign in first so Pro can be attached to your account.",
      };
    }
    if (planKind !== "pro") {
      const verification = await getStudentVerification(user.id);
      const current =
        verification.row &&
        verification.row.status === "verified" &&
        !studentVerificationDue(verification.row.verified_at);
      if (!current) {
        return {
          configured: false as const,
          url: null,
          message:
            "Verify your live student email first (Account → Student discount). Student status is re-checked quarterly.",
        };
      }
    }
    const r = checkRateLimit(`checkout:${user.id}`, 10, 60 * 60 * 1000);
    if (!r.allowed) throw rateLimitError(r.retryAfterSeconds);

    const entitlement = await getEntitlement(user.id);
    if (!entitlement.available) {
      return { configured: false as const, url: null, message: NOT_LIVE_MESSAGE };
    }
    if (entitlement.plan === "pro") {
      return {
        configured: false as const,
        url: null,
        message: "You already have a paid plan. Manage it from Account settings.",
      };
    }
    const baseUrl = requestBaseUrl();
    if (!baseUrl) {
      return { configured: false as const, url: null, message: NOT_LIVE_MESSAGE };
    }

    // Reuse the stored Stripe customer; otherwise create one now and store
    // the mapping before checkout so the webhook can attribute payment.
    let customerId = entitlement.row?.stripe_customer_id ?? null;
    if (!customerId) customerId = await findCustomerByEmail(user.id, user.email);
    if (!customerId) {
      const customerForm = new URLSearchParams({
        "metadata[supabase_user_id]": user.id,
      });
      if (user.email) customerForm.set("email", user.email);
      const customer = await stripePost("customers", customerForm);
      customerId = typeof customer?.["id"] === "string" ? customer["id"] : null;
      if (!customerId) throw new Error("Checkout could not be started. Please try again shortly.");
    }
    if (entitlement.row?.stripe_customer_id !== customerId) {
      const stored = await upsertEntitlement(user.id, {
        stripe_customer_id: customerId,
        ...(entitlement.row ? {} : { status: "none" }),
      });
      if (!stored) {
        return { configured: false as const, url: null, message: NOT_LIVE_MESSAGE };
      }
    }

    const form = buildCheckoutForm({
      priceId: process.env[priceEnv] as string,
      planKind,
      baseUrl,
      userId: user.id,
      customerId,
      email: user.email,
    });
    const session = await stripePost("checkout/sessions", form);
    const url = typeof session?.["url"] === "string" ? session["url"] : null;
    if (!url) throw new Error("Checkout could not be started. Please try again shortly.");
    return { configured: true as const, url, message: "" };
  });

export const createBillingPortalSession = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    if (!billingConfigured()) {
      return { configured: false as const, url: null, message: NOT_LIVE_MESSAGE };
    }
    const user = await verifiedUser(data.accessToken);
    if (!user) {
      return {
        configured: false as const,
        url: null,
        message: "Sign in first to manage billing.",
      };
    }
    const r = checkRateLimit(`portal:${user.id}`, 20, 60 * 60 * 1000);
    if (!r.allowed) throw rateLimitError(r.retryAfterSeconds);
    const entitlement = await getEntitlement(user.id);
    const customerId = entitlement.row?.stripe_customer_id;
    if (!entitlement.available || !customerId) {
      return {
        configured: false as const,
        url: null,
        message: "No billing account is attached to your account yet.",
      };
    }
    const baseUrl = requestBaseUrl();
    if (!baseUrl) return { configured: false as const, url: null, message: NOT_LIVE_MESSAGE };
    const session = await stripePost(
      "billing_portal/sessions",
      new URLSearchParams({ customer: customerId, return_url: `${baseUrl}/account` }),
    );
    const url = typeof session?.["url"] === "string" ? session["url"] : null;
    if (!url) throw new Error("Billing portal could not be opened. Please try again shortly.");
    return { configured: true as const, url, message: "" };
  });

/** Server-truth plan for the signed-in user; localStorage is only a cache. */
export const getMyEntitlement = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) {
      return {
        available: false,
        plan: "free" as const,
        status: "none",
        currentPeriodEnd: null as string | null,
        cancelAtPeriodEnd: false,
        freeScoreUsedAt: null as string | null,
        hasBillingAccount: false,
        planKind: null as string | null,
      };
    }
    const entitlement = await getEntitlement(user.id);
    return {
      available: entitlement.available,
      plan: entitlement.plan,
      status: entitlement.row?.status ?? "none",
      currentPeriodEnd: entitlement.row?.current_period_end ?? null,
      cancelAtPeriodEnd: entitlement.row?.cancel_at_period_end ?? false,
      freeScoreUsedAt: entitlement.row?.free_score_used_at ?? null,
      hasBillingAccount: Boolean(entitlement.row?.stripe_customer_id),
      planKind: entitlement.row?.plan_kind ?? null,
    };
  });

/**
 * Student verification (Tier 1.16): the signed-in account email itself must
 * be a confirmed, live student email (.edu / academic domain). Quarterly
 * re-verification: after 92 days the status reads as due and checkout for
 * student plans requires verifying again — dropping out or graduating
 * loses the discount at the next check.
 */
export const verifyStudentEmail = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) return { ok: false as const, message: "Sign in first, then verify your student email." };
    const r = checkRateLimit(`student-verify:${user.id}`, 10, 60 * 60 * 1000);
    if (!r.allowed) throw rateLimitError(r.retryAfterSeconds);
    if (!user.email || !isStudentEmail(user.email)) {
      return {
        ok: false as const,
        message:
          "Your account email is not a student email. Sign in (or create your account) with your school email — a .edu or academic address — then verify here.",
      };
    }
    if (!user.emailConfirmed) {
      return {
        ok: false as const,
        message: "Confirm your school email first (check your inbox for the confirmation link), then verify again.",
      };
    }
    const row = await upsertStudentVerification(user.id, user.email);
    if (!row) {
      return { ok: false as const, message: "Student verification is not available yet. Please try again later." };
    }
    return {
      ok: true as const,
      message: `Student status verified until ${row.next_due_at.slice(0, 10)}. We re-check quarterly.`,
      nextDueAt: row.next_due_at,
    };
  });

export const getStudentStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ accessToken: accessTokenInput }).parse(d))
  .handler(async ({ data }) => {
    const user = await verifiedUser(data.accessToken);
    if (!user) return { available: false, verified: false, due: false, nextDueAt: null as string | null, email: null as string | null };
    const verification = await getStudentVerification(user.id);
    const row = verification.row;
    return {
      available: verification.available,
      verified: Boolean(row && row.status === "verified"),
      due: Boolean(row && studentVerificationDue(row.verified_at)),
      nextDueAt: row?.next_due_at ?? null,
      email: row?.student_email ?? null,
    };
  });
