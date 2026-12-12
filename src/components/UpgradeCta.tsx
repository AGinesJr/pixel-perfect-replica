import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { createBillingPortalSession, createCheckoutSession } from "@/lib/billing.functions";
import { getValidSession } from "@/lib/supabase";

/** $19.99/mo Pro upgrade. Free tier: one resume score. Pro: re-scores, voice mock, tracker. */
export function UpgradeCta({ feature }: { feature: string }) {
  const checkout = useServerFn(createCheckoutSession);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function upgrade() {
    setBusy(true);
    setMessage("");
    try {
      const session = await getValidSession();
      if (!session) {
        setMessage("Sign in first so Pro can be attached to your account.");
        return;
      }
      const result = await checkout({ data: { accessToken: session.access_token } });
      if (result.configured && result.url) {
        window.location.assign(result.url);
        return;
      }
      setMessage(result.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Checkout could not be started.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-primary/30 bg-primary/5 p-5">
      <h3 className="font-semibold">{feature} is part of Pro — $19.99/month</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        Your first resume score is free. Pro unlocks re-scoring after you fix the gaps, voice mock
        interviews for the exact job, and the application tracker. Cancel anytime from Account
        settings. No ads, ever.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void upgrade()}
        className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-primary px-5 font-semibold text-primary-foreground disabled:opacity-60"
      >
        {busy ? "Opening checkout…" : "Upgrade to Pro — $19.99/mo"}
      </button>
      {message && <p className="mt-3 text-sm text-muted-foreground">{message}</p>}
    </div>
  );
}

/** Opens the Stripe billing portal (cancel, payment method, invoices). */
export function ManageBillingButton() {
  const portal = useServerFn(createBillingPortalSession);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function openPortal() {
    setBusy(true);
    setMessage("");
    try {
      const session = await getValidSession();
      if (!session) {
        setMessage("Sign in first to manage billing.");
        return;
      }
      const result = await portal({ data: { accessToken: session.access_token } });
      if (result.configured && result.url) {
        window.location.assign(result.url);
        return;
      }
      setMessage(result.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Billing portal could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => void openPortal()}
        className="inline-flex min-h-10 items-center rounded-lg border border-border px-4 text-sm font-semibold hover:border-primary/60 disabled:opacity-60"
      >
        {busy ? "Opening billing…" : "Manage billing"}
      </button>
      {message && <span className="text-sm text-muted-foreground">{message}</span>}
    </span>
  );
}
