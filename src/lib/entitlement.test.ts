import { describe, expect, it } from "vitest";
import {
  buildCheckoutForm,
  derivePlan,
  evaluateDecision,
  resolveAppBaseUrl,
  stripeWebhookAction,
  subscriptionFields,
  verifyStripeSignature,
  type EntitlementRow,
} from "./entitlement";

const row = (overrides: Partial<EntitlementRow> = {}): EntitlementRow => ({
  user_id: "user-1",
  stripe_customer_id: "cus_1",
  stripe_subscription_id: "sub_1",
  status: "active",
  price_id: "price_1",
  current_period_end: new Date(Date.now() + 86_400_000).toISOString(),
  cancel_at_period_end: false,
  free_score_used_at: null,
  ...overrides,
});

describe("derivePlan", () => {
  it("is pro only for active/trialing within period (+grace)", () => {
    expect(derivePlan(row())).toBe("pro");
    expect(derivePlan(row({ status: "trialing" }))).toBe("pro");
    expect(derivePlan(row({ status: "canceled" }))).toBe("free");
    expect(derivePlan(row({ status: "past_due" }))).toBe("free");
    expect(derivePlan(row({ status: "none" }))).toBe("free");
    expect(derivePlan(null)).toBe("free");
    const longPast = new Date(Date.now() - 30 * 86_400_000).toISOString();
    expect(derivePlan(row({ current_period_end: longPast }))).toBe("free");
    const justPast = new Date(Date.now() - 3_600_000).toISOString();
    expect(derivePlan(row({ current_period_end: justPast }))).toBe("pro");
  });
});

describe("evaluateDecision", () => {
  it("allows pro, allows one free score, blocks the second", () => {
    expect(
      evaluateDecision({ userId: "u", row: row(), entitlementAvailable: true }),
    ).toEqual({ allowed: true, reason: "pro" });
    expect(
      evaluateDecision({
        userId: "u",
        row: row({ status: "none" }),
        entitlementAvailable: true,
      }),
    ).toEqual({ allowed: true, reason: "free-score" });
    expect(
      evaluateDecision({
        userId: "u",
        row: row({ status: "none", free_score_used_at: "2026-12-12T00:00:00Z" }),
        entitlementAvailable: true,
      }),
    ).toEqual({ allowed: false, reason: "free-score-used" });
    expect(
      evaluateDecision({ userId: "u", row: null, entitlementAvailable: true }),
    ).toEqual({ allowed: true, reason: "free-score" });
  });

  it("degrades (never pro) when the entitlement store is unavailable", () => {
    expect(
      evaluateDecision({ userId: "u", row: row(), entitlementAvailable: false }),
    ).toEqual({ allowed: true, reason: "entitlement-unavailable" });
  });
});

describe("resolveAppBaseUrl", () => {
  it("prefers a valid APP_BASE_URL, else derives from the request", () => {
    expect(
      resolveAppBaseUrl({
        configured: "https://example.com/",
        origin: "https://other.example",
      }),
    ).toBe("https://example.com");
    expect(resolveAppBaseUrl({ origin: "https://career-compass-ai-5798.lovable.app" })).toBe(
      "https://career-compass-ai-5798.lovable.app",
    );
    expect(
      resolveAppBaseUrl({
        forwardedHost: "career-compass-ai-5798.lovable.app",
        forwardedProto: "https",
      }),
    ).toBe("https://career-compass-ai-5798.lovable.app");
    expect(
      resolveAppBaseUrl({ requestUrl: "https://career-compass-ai-5798.lovable.app/dashboard?x=1" }),
    ).toBe("https://career-compass-ai-5798.lovable.app");
  });

  it("never trusts attacker-controllable headers for untrusted hosts", () => {
    // Origin / forwarded-host spoofing must not steer Stripe redirects.
    expect(resolveAppBaseUrl({ origin: "https://evil.example" })).toBe("");
    expect(
      resolveAppBaseUrl({ forwardedHost: "evil.example", forwardedProto: "https" }),
    ).toBe("");
    expect(resolveAppBaseUrl({ requestUrl: "https://evil.example/dashboard" })).toBe("");
    expect(resolveAppBaseUrl({ origin: "https://lovable.app.evil.example" })).toBe("");
    // …but an operator-configured custom domain still wins outright.
    expect(
      resolveAppBaseUrl({ configured: "https://app.example.com", origin: "https://evil.example" }),
    ).toBe("https://app.example.com");
  });

  it("rejects non-https (except localhost) and junk", () => {
    expect(resolveAppBaseUrl({ configured: "http://evil.example" })).toBe("");
    expect(resolveAppBaseUrl({ configured: "not a url" })).toBe("");
    expect(resolveAppBaseUrl({ origin: "http://localhost:5173" })).toBe(
      "http://localhost:5173",
    );
    expect(resolveAppBaseUrl({})).toBe("");
  });
});

describe("buildCheckoutForm", () => {
  it("attributes checkout to the user and reuses the customer", () => {
    const form = buildCheckoutForm({
      priceId: "price_1999",
      baseUrl: "https://app.example.com",
      userId: "user-1",
      customerId: "cus_1",
      email: "a@example.com",
    });
    expect(form.get("mode")).toBe("subscription");
    expect(form.get("line_items[0][price]")).toBe("price_1999");
    expect(form.get("client_reference_id")).toBe("user-1");
    expect(form.get("metadata[supabase_user_id]")).toBe("user-1");
    expect(form.get("subscription_data[metadata][supabase_user_id]")).toBe("user-1");
    expect(form.get("customer")).toBe("cus_1");
    expect(form.get("customer_email")).toBeNull();
    expect(form.get("success_url")).toBe("https://app.example.com/dashboard?upgraded=1");
    expect(form.get("cancel_url")).toBe("https://app.example.com/dashboard");
  });
});

async function sign(payload: string, secret: string, timestamp: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${payload}`),
  );
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `t=${timestamp},v1=${hex}`;
}

describe("verifyStripeSignature", () => {
  it("accepts a valid signature and rejects tampering/staleness", async () => {
    const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const secret = "whsec_test";
    const now = 1_700_000_000;
    const header = await sign(payload, secret, now);
    await expect(
      verifyStripeSignature({ payload, signatureHeader: header, secret, nowSeconds: now }),
    ).resolves.toBe(true);
    await expect(
      verifyStripeSignature({
        payload: payload.replace("evt_1", "evt_2"),
        signatureHeader: header,
        secret,
        nowSeconds: now,
      }),
    ).resolves.toBe(false);
    await expect(
      verifyStripeSignature({
        payload,
        signatureHeader: header,
        secret: "whsec_wrong",
        nowSeconds: now,
      }),
    ).resolves.toBe(false);
    await expect(
      verifyStripeSignature({
        payload,
        signatureHeader: header,
        secret,
        nowSeconds: now + 10_000,
      }),
    ).resolves.toBe(false);
    await expect(
      verifyStripeSignature({ payload, signatureHeader: null, secret, nowSeconds: now }),
    ).resolves.toBe(false);
  });
});

describe("stripeWebhookAction (mocked events)", () => {
  it("maps checkout.session.completed", () => {
    const action = stripeWebhookAction({
      id: "evt_1",
      type: "checkout.session.completed",
      data: {
        object: {
          client_reference_id: "user-1",
          customer: "cus_1",
          subscription: "sub_1",
          metadata: { supabase_user_id: "user-1" },
        },
      },
    });
    expect(action).toMatchObject({
      eventId: "evt_1",
      userId: "user-1",
      customerId: "cus_1",
      subscriptionId: "sub_1",
    });
  });

  it("maps subscription updated/deleted with period end", () => {
    const updated = stripeWebhookAction({
      id: "evt_2",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_1",
          customer: "cus_1",
          status: "active",
          cancel_at_period_end: true,
          current_period_end: 1_800_000_000,
          metadata: { supabase_user_id: "user-1" },
          items: { data: [{ price: { id: "price_1999" } }] },
        },
      },
    });
    expect(updated).toMatchObject({
      userId: "user-1",
      status: "active",
      priceId: "price_1999",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(1_800_000_000_000).toISOString(),
    });
    const deleted = stripeWebhookAction({
      id: "evt_3",
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_1", customer: "cus_1", status: "canceled" } },
    });
    expect(deleted?.status).toBe("canceled");
    expect(deleted?.userId).toBeNull();
  });

  it("ignores unrelated events and junk", () => {
    expect(stripeWebhookAction({ id: "evt_4", type: "invoice.paid", data: { object: {} } })).toBeNull();
    expect(stripeWebhookAction(null)).toBeNull();
    expect(stripeWebhookAction({})).toBeNull();
  });
});

describe("subscriptionFields", () => {
  it("reads item-level current_period_end (newer Stripe API)", () => {
    const fields = subscriptionFields({
      status: "trialing",
      customer: "cus_9",
      cancel_at_period_end: false,
      metadata: { supabase_user_id: "user-9" },
      items: {
        data: [{ price: { id: "price_1999" }, current_period_end: 1_800_000_000 }],
      },
    });
    expect(fields).toMatchObject({
      status: "trialing",
      customerId: "cus_9",
      userId: "user-9",
      priceId: "price_1999",
      currentPeriodEnd: new Date(1_800_000_000_000).toISOString(),
    });
  });
});
