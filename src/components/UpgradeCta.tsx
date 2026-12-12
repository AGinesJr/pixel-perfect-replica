import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { createBillingPortalSession, createCheckoutSession } from "@/lib/billing.functions";
import { getValidSession } from "@/lib/supabase";

type PlanChoice = "pro" | "student" | "semester";
const PLAN_CHOICES: { id: PlanChoice; name: string; price: string; detail: string }[] = [
  { id: "pro", name: "Pro", price: "$19.99/mo", detail: "180 voice minutes/mo. Cancel anytime." },
  { id: "student", name: "Student", price: "$9.99/mo", detail: "90 voice minutes/mo. Verified student email, re-checked quarterly." },
  { id: "semester", name: "Student Semester Pass", price: "$39.99 once", detail: "4 months, 90 voice minutes/mo. No auto-renew." },
];

/** Pricing ladder (Tier 1.16). Free tier: one resume score. */
export function UpgradeCta({ feature }: { feature: string }) {
  const checkout = useServerFn(createCheckoutSession);
  const [busy, setBusy] = useState<PlanChoice | null>(null);
  const [message, setMessage] = useState("");

  async function upgrade(plan: PlanChoice) {
    setBusy(plan);
    setMessage("");
    try {
      const session = await getValidSession();
      if (!session) {
        setMessage("Sign in first so your plan can be attached to your account.");
        return;
      }
      const result = await checkout({ data: { accessToken: session.access_token, plan } });
      if (result.configured && result.url) {
        window.location.assign(result.url);
        return;
      }
      setMessage(result.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Checkout could not be started.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl border border-primary/30 bg-primary/5 p-5">
      <h3 className="font-semibold">{feature} is part of a paid plan</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        Your first resume score is free. Paid plans unlock re-scoring after you fix the gaps, voice
        mock interviews for the exact job, and the application tracker. No ads, ever.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {PLAN_CHOICES.map((choice) => (
          <div key={choice.id} className="rounded-lg border bg-card p-4">
            <p className="font-semibold">{choice.name}</p>
            <p className="mt-1 text-lg font-bold">{choice.price}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{choice.detail}</p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void upgrade(choice.id)}
              className="mt-3 inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              {busy === choice.id ? "Opening checkout…" : `Choose ${choice.name}`}
            </button>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Student plans need a verified live student email — verify under Account → Student discount. Status is re-checked quarterly.
      </p>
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
