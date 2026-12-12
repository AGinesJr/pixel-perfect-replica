import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy } from "lucide-react";
import { buildShareSnapshot } from "@/lib/share";
import { createShareLink, listShareLinks, revokeShareLink } from "@/lib/share.functions";
import { getValidSession } from "@/lib/supabase";
import type { ProgressState } from "@/lib/progress";

type LinkRow = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
};

/**
 * Create / copy / revoke public share links for the score+resume
 * snapshot. The raw link is shown once at creation; afterwards only
 * metadata is listed (the server stores just a hash), so a lost link
 * means revoke + create a fresh one.
 */
export function ShareProfilePanel({ state }: { state: ProgressState }) {
  const create = useServerFn(createShareLink);
  const list = useServerFn(listShareLinks);
  const revoke = useServerFn(revokeShareLink);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [includeResume, setIncludeResume] = useState(false);
  const [expiry, setExpiry] = useState<"30" | "90" | "never">("90");
  const [freshUrl, setFreshUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const session = await getValidSession();
    if (!session) {
      setNotice(
        "Sign in to create a share link. The snapshot is stored against your account so you can revoke it.",
      );
      return;
    }
    try {
      const result = await list({ data: { accessToken: session.access_token } });
      if (result.ok) setLinks(result.links);
      else setNotice(result.message);
    } catch {
      // Listing is best-effort; creation surfaces its own errors.
    }
  }, [list]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onCreate() {
    setBusy(true);
    setNotice("");
    setFreshUrl("");
    try {
      const session = await getValidSession();
      if (!session) {
        setNotice("Sign in first to create a share link.");
        return;
      }
      const result = await create({
        data: {
          accessToken: session.access_token,
          expiresInDays: expiry === "never" ? null : expiry === "30" ? 30 : 90,
          snapshot: buildShareSnapshot(state, { includeResume }),
        },
      });
      if (!result.ok) {
        setNotice(result.message);
        return;
      }
      setFreshUrl(`${window.location.origin}${result.path}`);
      setNotice(
        "Link created. Copy it now — for your security it is shown only once. Anyone with the link can view the snapshot until it expires or you revoke it.",
      );
      await refresh();
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "The link could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function onRevoke(id: string) {
    setBusy(true);
    try {
      const session = await getValidSession();
      if (!session) return;
      const result = await revoke({ data: { accessToken: session.access_token, id } });
      setNotice(result.message);
      await refresh();
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "The link could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  const snapshot = buildShareSnapshot(state, { includeResume });

  return (
    <section className="mt-6 rounded-lg border bg-card p-6" aria-labelledby="share-heading">
      <h2 id="share-heading" className="text-xl font-semibold">
        Share your score &amp; resume
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        Create a public link to a one-page snapshot
        {snapshot.bestScore != null
          ? ` (best practice score ${snapshot.bestScore}/100${snapshot.bestScoreRole ? ` for ${snapshot.bestScoreRole}` : ""})`
          : " (score an application first to include a result)"}
        . It opens without sign-in and prints cleanly to PDF. Your email, phone, and street address
        are never included
        {state.shareProfileLinks
          ? "; your profile links are included because you opted in above."
          : "; profile links stay off unless you opt in above."}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex cursor-pointer items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={includeResume}
            onChange={(event) => setIncludeResume(event.target.checked)}
            className="h-4 w-4"
          />
          Include resume text
        </label>
        <label className="flex items-center gap-2 font-medium">
          Expires
          <select
            value={expiry}
            onChange={(event) => setExpiry(event.target.value as "30" | "90" | "never")}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value="30">in 30 days</option>
            <option value="90">in 90 days</option>
            <option value="never">never (revoke manually)</option>
          </select>
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onCreate()}
          className="h-10 rounded-md bg-primary px-5 font-semibold text-primary-foreground disabled:opacity-60"
        >
          {busy ? "Working…" : "Create share link"}
        </button>
      </div>
      {freshUrl && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3">
          <code className="min-w-0 flex-1 break-all text-sm">{freshUrl}</code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(freshUrl).catch(() => undefined);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2000);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold hover:bg-muted"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy link"}
          </button>
          <a
            href={freshUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-semibold text-primary underline"
          >
            Preview / print PDF
          </a>
        </div>
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      {links.length > 0 && (
        <ul className="mt-4 divide-y rounded-md border">
          {links.map((link) => {
            const dead =
              Boolean(link.revokedAt) ||
              (link.expiresAt != null && Date.parse(link.expiresAt) <= Date.now());
            return (
              <li
                key={link.id}
                className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
              >
                <span>
                  Created {new Date(link.createdAt).toLocaleDateString()}
                  {link.label ? ` · ${link.label}` : ""}
                  {" · "}
                  {link.revokedAt
                    ? "Revoked"
                    : link.expiresAt
                      ? `Expires ${new Date(link.expiresAt).toLocaleDateString()}`
                      : "No expiry"}
                </span>
                {!dead && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRevoke(link.id)}
                    className="h-8 rounded-md border px-3 text-xs font-semibold hover:bg-muted disabled:opacity-60"
                  >
                    Revoke
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
