import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { checkRateLimit, rateLimitError } from "./rate-limit";

/**
 * Stripe subscription ($19/mo) structure. Wired to env placeholders:
 * STRIPE_SECRET_KEY + STRIPE_PRICE_ID_19 (+ APP_BASE_URL for redirects).
 * Until Fayt creates the Stripe account/price, checkout returns a clear
 * not-configured message. Entitlement truth must move server-side
 * (Stripe webhook -> Supabase) before charging real users; the client
 * plan flag is a UX gate only.
 */
export const createCheckoutSession = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        accessToken: z.string().max(4096).optional(),
        email: z.string().email().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const secret = process.env["STRIPE_SECRET_KEY"];
    const priceId = process.env["STRIPE_PRICE_ID_19"];
    if (!secret || !priceId) {
      return {
        configured: false as const,
        url: null,
        message:
          "Subscriptions are not live yet. The free resume score is available now; Pro opens once billing is connected.",
      };
    }
    const r = checkRateLimit(`checkout:${data.email ?? "anon"}`, 10, 60 * 60 * 1000);
    if (!r.allowed) throw rateLimitError(r.retryAfterSeconds);

    const base = (process.env["APP_BASE_URL"] ?? "").replace(/\/$/, "");
    const form = new URLSearchParams({
      mode: "subscription",
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      success_url: `${base}/dashboard?upgraded=1`,
      cancel_url: `${base}/dashboard`,
      allow_promotion_codes: "true",
    });
    if (data.email) form.set("customer_email", data.email);

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error("Checkout could not be started. Please try again shortly.");
    }
    const body = (await res.json()) as { url?: unknown };
    if (typeof body.url !== "string" || !body.url) {
      throw new Error("Checkout could not be started. Please try again shortly.");
    }
    return { configured: true as const, url: body.url, message: "" };
  });
