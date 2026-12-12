import { useState } from "react";
import { Check, Copy, Download, ExternalLink } from "lucide-react";
import { linkedInAutofillUrl, linkedInFields, type BadgeRecord } from "@/lib/badge";
import { downloadBytes, renderBadgePng } from "@/lib/badge-canvas";
import { buildBadgePdf } from "@/lib/badge-pdf";
import { bakeCredentialIntoPng } from "@/lib/badge-png";
import { buildBadgeCredential, configuredIssuerDid, isPlaceholderDid } from "@/lib/badge-vc";

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      className="inline-flex min-h-9 items-center gap-1 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5" aria-hidden />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden />
      )}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * LinkedIn Licenses & certifications copy-paste flow + badge downloads
 * (PNG, baked PNG with embedded credential, PDF, credential JSON).
 */
export function BadgeShare({
  badge,
  verifyUrl,
  showLinkedIn = true,
}: {
  badge: BadgeRecord;
  verifyUrl: string;
  showLinkedIn?: boolean;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const fields = linkedInFields(badge, verifyUrl);
  const signed = Boolean(badge.vc);
  const credentialJson = JSON.stringify(
    badge.vc ?? buildBadgeCredential(badge, { verifyUrl }),
    null,
    2,
  );

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setBusy("");
    }
  }

  const downloadClass =
    "inline-flex min-h-11 items-center gap-2 rounded-lg border border-input px-4 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

  return (
    <div className="space-y-6">
      {showLinkedIn ? (
        <section aria-label="Add to LinkedIn" className="rounded-2xl border p-5">
          <h3 className="font-semibold">Add to LinkedIn — Licenses &amp; certifications</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            On LinkedIn: your profile → <strong>Add profile section</strong> →{" "}
            <strong>Licenses &amp; certifications</strong>, then paste each field below. The
            autofill button may pre-fill the form; if it opens blank, the copy-paste fields are the
            reliable path.
          </p>
          <dl className="mt-4 space-y-2">
            {fields.map((field) => (
              <div
                key={field.label}
                className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2"
              >
                <dt className="w-44 shrink-0 text-sm font-medium">{field.label}</dt>
                <dd className="min-w-0 flex-1 break-all text-sm">{field.value}</dd>
                <CopyButton value={field.value} label={field.label} />
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={linkedInAutofillUrl(badge, verifyUrl)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Try LinkedIn autofill <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
            <CopyButton
              label="all LinkedIn fields"
              value={fields.map((field) => `${field.label}: ${field.value}`).join("\n")}
            />
          </div>
        </section>
      ) : null}

      <section aria-label="Badge downloads" className="rounded-2xl border p-5">
        <h3 className="font-semibold">Downloads</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {signed
            ? "This badge has a signed Open Badges credential; the baked PNG embeds it."
            : isPlaceholderDid(configuredIssuerDid())
              ? "Open Badges signing is not switched on yet (it needs the Badgester domain), so the credential JSON and baked PNG are unsigned drafts. The verification page above is the source of truth."
              : "The credential JSON and baked PNG are unsigned until the badge-sign function runs."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className={downloadClass}
            disabled={busy !== ""}
            onClick={() =>
              void run("png", async () => {
                downloadBytes(
                  await renderBadgePng(badge, verifyUrl),
                  `badgester-badge-${badge.slug}.png`,
                  "image/png",
                );
              })
            }
          >
            <Download className="h-4 w-4" aria-hidden /> PNG image
          </button>
          <button
            type="button"
            className={downloadClass}
            disabled={busy !== ""}
            onClick={() =>
              void run("baked", async () => {
                const png = await renderBadgePng(badge, verifyUrl);
                downloadBytes(
                  bakeCredentialIntoPng(png, credentialJson),
                  `badgester-badge-${badge.slug}-baked.png`,
                  "image/png",
                );
              })
            }
          >
            <Download className="h-4 w-4" aria-hidden /> Baked PNG (Open Badges)
          </button>
          <button
            type="button"
            className={downloadClass}
            disabled={busy !== ""}
            onClick={() =>
              void run("pdf", async () => {
                downloadBytes(
                  buildBadgePdf(badge, verifyUrl),
                  `badgester-badge-${badge.slug}.pdf`,
                  "application/pdf",
                );
              })
            }
          >
            <Download className="h-4 w-4" aria-hidden /> PDF certificate
          </button>
          <button
            type="button"
            className={downloadClass}
            disabled={busy !== ""}
            onClick={() =>
              void run("json", async () => {
                downloadBytes(
                  new TextEncoder().encode(credentialJson),
                  `badgester-badge-${badge.slug}.json`,
                  "application/json",
                );
              })
            }
          >
            <Download className="h-4 w-4" aria-hidden /> Credential JSON
          </button>
        </div>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}
