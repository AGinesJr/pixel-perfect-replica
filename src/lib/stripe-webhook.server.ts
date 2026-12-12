/**
 * Stripe webhook endpoint handler (POST /api/stripe-webhook), invoked from
 * src/server.ts before the TanStack handler so the raw body is preserved
 * for signature verification.
 *
 * Fail-closed contract: without STRIPE_WEBHOOK_SECRET or a readable
 * entitlement store we return 503 so Stripe retries later instead of the
 * event being silently dropped after a customer paid.
 */
import {
  derivePlan,
  stripeWebhookAction,
  subscriptionFields,
  verifyStripeSignature,
} from "./entitlement";
import {
  entitlementStoreConfigured,
  getEntitlementByCustomer,
  recordWebhookEvent,
  syncProfilePlan,
  upsertEntitlement,
  webhookEventSeen,
} from "./entitlement.server";

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function fetchStripeSubscription(subscriptionId: string): Promise<unknown | null> {
  const secret = process.env["STRIPE_SECRET_KEY"];
  if (!secret) return null;
  try {
    const res = await fetch(
      `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
      {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function handleStripeWebhook(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const secret = process.env["STRIPE_WEBHOOK_SECRET"];
  if (!secret || !entitlementStoreConfigured()) {
    return json({ error: "Billing webhook is not configured yet." }, 503);
  }
  const payload = await request.text();
  const verified = await verifyStripeSignature({
    payload,
    signatureHeader: request.headers.get("stripe-signature"),
    secret,
  });
  if (!verified) return json({ error: "Invalid signature." }, 400);

  let event: unknown;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "Invalid payload." }, 400);
  }
  const action = stripeWebhookAction(event);
  if (!action) return json({ received: true, ignored: true }, 200);
  if (action.eventId && (await webhookEventSeen(action.eventId))) {
    return json({ received: true, duplicate: true }, 200);
  }

  // Resolve the Supabase user: event metadata first, then the stored
  // customer mapping (subscription events may lack metadata on old subs).
  let userId = action.userId;
  if (!userId && action.customerId) {
    const byCustomer = await getEntitlementByCustomer(action.customerId);
    if (!byCustomer.available) {
      return json({ error: "Entitlement store unavailable." }, 503);
    }
    userId = byCustomer.row?.user_id ?? null;
  }
  if (!userId) {
    // Nothing to attribute this to; ack so Stripe stops retrying, but log it.
    console.error("Stripe webhook without attributable user", action.type, action.eventId);
    return json({ received: true, unattributed: true }, 200);
  }

  let { status, priceId, currentPeriodEnd, cancelAtPeriodEnd } = action;
  const planKind =
    action.planKind === "student" || action.planKind === "semester" || action.planKind === "pro"
      ? action.planKind
      : null;
  // One-time semester pass: paid checkout grants 4 months, no auto-renew.
  if (
    action.type === "checkout.session.completed" &&
    planKind === "semester" &&
    !action.subscriptionId
  ) {
    if (action.paymentStatus !== "paid") {
      return json({ received: true, ignored: "semester-unpaid" }, 200);
    }
    const end = new Date();
    end.setMonth(end.getMonth() + 4);
    status = "active";
    currentPeriodEnd = end.toISOString();
    cancelAtPeriodEnd = true;
  }
  // Checkout completion carries no subscription status; fetch it so plan
  // reflects Stripe truth (active/trialing) rather than assuming payment.
  if (action.type === "checkout.session.completed" && action.subscriptionId) {
    const subscription = await fetchStripeSubscription(action.subscriptionId);
    if (!subscription) {
      return json({ error: "Could not confirm subscription with Stripe." }, 503);
    }
    const fields = subscriptionFields(subscription);
    status = fields.status;
    priceId = fields.priceId;
    currentPeriodEnd = fields.currentPeriodEnd;
    cancelAtPeriodEnd = fields.cancelAtPeriodEnd;
  }

  const written = await upsertEntitlement(userId, {
    ...(action.customerId ? { stripe_customer_id: action.customerId } : {}),
    ...(action.subscriptionId ? { stripe_subscription_id: action.subscriptionId } : {}),
    ...(status ? { status } : {}),
    ...(priceId ? { price_id: priceId } : {}),
    ...(currentPeriodEnd ? { current_period_end: currentPeriodEnd } : {}),
    ...(cancelAtPeriodEnd !== null ? { cancel_at_period_end: cancelAtPeriodEnd } : {}),
    ...(planKind ? { plan_kind: planKind } : {}),
  });
  if (!written) return json({ error: "Entitlement store unavailable." }, 503);

  if (status) {
    const plan = derivePlan({ status, current_period_end: currentPeriodEnd });
    await syncProfilePlan(userId, plan, action.customerId);
  }
  await recordWebhookEvent(action.eventId, action.type);
  return json({ received: true }, 200);
}
