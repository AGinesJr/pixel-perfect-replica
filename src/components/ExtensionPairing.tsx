import { useState } from "react";
import { createExtensionPairingCode, revokeExtensionTokens } from "@/lib/extension.functions";
import { getValidSession } from "@/lib/supabase";

/**
 * Account-page pairing UI for the Badgester browser extension (Tier 3C).
 * Generates a single-use, 10-minute pairing code the user types into the
 * extension popup, and can revoke every paired extension at once.
 */
export function ExtensionPairing() {
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function withToken<T>(fn: (accessToken: string | undefined) => Promise<T>): Promise<T> {
    const session = await getValidSession();
    return fn(session?.access_token);
  }

  async function generate() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await withToken((accessToken) =>
        createExtensionPairingCode({ data: { accessToken } }),
      );
      if (result.ok) {
        setCode(result.code);
        setMessage("Enter this code in the extension popup within 10 minutes. It works once.");
      } else {
        setCode("");
        setError(result.message);
      }
    } catch {
      setError("Could not generate a pairing code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await withToken((accessToken) =>
        revokeExtensionTokens({ data: { accessToken } }),
      );
      if (result.ok) {
        setCode("");
        setMessage(result.message);
      } else {
        setError(result.message);
      }
    } catch {
      setError("Could not disconnect extensions. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-lg border bg-card p-6">
      <h2 className="text-lg font-semibold">Browser extension</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        Save a job posting to your tracker from the page you are viewing. The extension only reads a
        page when you click it, shows you every field before saving, and never applies for you.
      </p>
      {code && (
        <p className="mt-3 text-2xl font-bold tracking-[0.2em]" aria-label={`Pairing code ${code}`}>
          {code}
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void generate()}
          disabled={busy}
          className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-50"
        >
          {code ? "Generate a new pairing code" : "Generate pairing code"}
        </button>
        <button
          type="button"
          onClick={() => void revoke()}
          disabled={busy}
          className="h-10 rounded-md border border-destructive/40 px-4 text-sm font-semibold text-destructive disabled:opacity-50"
        >
          Disconnect all extensions
        </button>
      </div>
    </section>
  );
}
