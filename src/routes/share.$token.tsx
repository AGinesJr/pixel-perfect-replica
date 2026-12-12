import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ExternalLink, Printer } from "lucide-react";
import { getSharedProfile, type SharedProfileResult } from "@/lib/share.functions";
import { PROFILE_LINK_LABELS, type ProfileLinkKind } from "@/lib/profile-links";

export const Route = createFileRoute("/share/$token")({
  head: () => ({
    meta: [
      { title: "Shared profile — Badgester" },
      { name: "description", content: "A candidate-shared practice score and resume snapshot." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SharePage,
});

/**
 * Public share page: renders the immutable snapshot behind the token.
 * No sign-in, no live account data. Print view (browser Print → Save as
 * PDF) is the PDF export — no server rendering or third-party service.
 */
function SharePage() {
  const { token } = Route.useParams();
  const fetchShared = useServerFn(getSharedProfile);
  const [result, setResult] = useState<SharedProfileResult | null>(null);

  useEffect(() => {
    let active = true;
    fetchShared({ data: { token } })
      .then((value) => {
        if (active) setResult(value);
      })
      .catch(() => {
        if (active) {
          setResult({
            ok: false,
            message: "This share link is not available. It may have been revoked or expired.",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [fetchShared, token]);

  if (!result) {
    return <div className="p-10 text-center text-muted-foreground">Loading shared profile…</div>;
  }
  if (!result.ok) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">Link not available</h1>
        <p className="mt-2 text-muted-foreground">{result.message}</p>
        <Link to="/" className="mt-4 inline-block font-semibold text-primary underline">
          Go to Badgester
        </Link>
      </div>
    );
  }

  const { snapshot } = result;
  const linkEntries = (Object.entries(snapshot.links) as [ProfileLinkKind, string][]).filter(
    ([, url]) => Boolean(url),
  );
  const initials =
    snapshot.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "BG";

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 print:py-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-muted-foreground">
          Shared {new Date(result.createdAt).toLocaleDateString()}
          {result.expiresAt ? ` · expires ${new Date(result.expiresAt).toLocaleDateString()}` : ""}
        </p>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          <Printer className="h-4 w-4" aria-hidden="true" /> Print / save as PDF
        </button>
      </div>

      <article className="rounded-xl border bg-card p-6 print:border-0 print:p-0 md:p-8">
        <div className="flex items-center gap-4">
          <div
            aria-hidden="true"
            className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-primary/10 text-xl font-bold text-primary"
          >
            {initials}
          </div>
          <div>
            <h1 className="text-3xl font-bold">{snapshot.name || "Badgester candidate"}</h1>
            {snapshot.location && <p className="text-muted-foreground">{snapshot.location}</p>}
          </div>
        </div>

        {snapshot.bestScore != null && (
          <section className="mt-6 rounded-lg border bg-background p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">
                Practice application score
                {snapshot.bestScoreRole ? ` — ${snapshot.bestScoreRole}` : ""}
              </h2>
              <p className="font-display text-3xl font-bold">
                {snapshot.bestScore}
                <span className="text-base text-muted-foreground">/100</span>
              </p>
            </div>
            <div className="mt-3 h-2 w-full rounded bg-muted" aria-hidden="true">
              <div className="h-2 rounded bg-primary" style={{ width: `${snapshot.bestScore}%` }} />
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Best of {snapshot.applicationsScored} scored practice{" "}
              {snapshot.applicationsScored === 1 ? "application" : "applications"} on Badgester
              (Workforce Prep). This is a practice-simulation result shared by the candidate — not a
              credential, certification, or employer decision.
            </p>
            {snapshot.strengths.length > 0 && (
              <>
                <h3 className="mt-4 font-semibold">Strengths noted</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                  {snapshot.strengths.map((strength) => (
                    <li key={strength}>{strength}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        {linkEntries.length > 0 && (
          <section className="mt-6">
            <h2 className="text-lg font-semibold">Profiles</h2>
            <ul className="mt-2 space-y-1.5 text-sm">
              {linkEntries.map(([kind, url]) => (
                <li key={kind}>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-primary underline"
                  >
                    {PROFILE_LINK_LABELS[kind]} profile
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <span className="ml-2 break-all text-muted-foreground print:inline">{url}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Links provided by the candidate. Badgester is not affiliated with or endorsed by
              LinkedIn, Indeed, or Handshake.
            </p>
          </section>
        )}

        {snapshot.resume && (
          <section className="mt-6">
            <h2 className="text-lg font-semibold">Resume</h2>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg border bg-background p-4 font-sans text-sm leading-6 print:border-0 print:p-0">
              {snapshot.resume}
            </pre>
          </section>
        )}

        <div className="mt-8 border-t pt-4 text-xs leading-5 text-muted-foreground">
          Snapshot shared by the candidate via Badgester (Workforce Prep) on{" "}
          {new Date(result.createdAt).toLocaleDateString()}. Content is candidate-provided and may
          not reflect later updates; the candidate can revoke this link at any time.
        </div>
      </article>
    </main>
  );
}
