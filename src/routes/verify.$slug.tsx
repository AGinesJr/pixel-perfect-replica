import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BadgeCheck, ShieldAlert } from "lucide-react";
import { BadgeCard } from "@/components/BadgeCard";
import { BadgeShare } from "@/components/BadgeShare";
import {
  BADGE_DISCLAIMER,
  badgeStatus,
  badgeVerifyUrl,
  formatBadgeDate,
  isBadgeSlug,
  type BadgeRecord,
} from "@/lib/badge";
import { fetchPublicBadge } from "@/lib/badge-api";

export const Route = createFileRoute("/verify/$slug")({
  head: () => ({
    meta: [
      { title: "Verify badge — Badgester" },
      {
        name: "description",
        content:
          "Public verification page for a Badgester Workforce Readiness Badge: general score, industry scores, issue and expiry dates, and revocation status.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: VerifyBadge,
});

/**
 * Public verification page — no sign-in. Answers only for a published badge
 * addressed by its unguessable slug (see get_public_badge RPC).
 */
function VerifyBadge() {
  const { slug } = Route.useParams();
  const [badge, setBadge] = useState<BadgeRecord | null>(null);
  const [state, setState] = useState<"loading" | "found" | "missing" | "error">("loading");
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  useEffect(() => {
    let active = true;
    if (!isBadgeSlug(slug)) {
      setState("missing");
      return;
    }
    fetchPublicBadge(slug)
      .then((row) => {
        if (!active) return;
        setBadge(row);
        setState(row ? "found" : "missing");
      })
      .catch(() => {
        if (active) setState("error");
      });
    return () => {
      active = false;
    };
  }, [slug]);

  if (state === "loading") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center text-sm text-muted-foreground">
        Checking this badge…
      </div>
    );
  }

  if (state !== "found" || !badge) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden />
        <h1 className="mt-4 text-2xl font-bold">Badge not found</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
          {state === "error"
            ? "Verification is temporarily unavailable. Please try again shortly."
            : "This verification link does not match a published Badgester badge. It may have been unpublished by its owner, or the link may be incomplete."}
        </p>
      </div>
    );
  }

  const status = badgeStatus(badge);
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:py-10 print:py-4">
      <header className="mb-6 flex items-start gap-3">
        <BadgeCheck
          className={`mt-1 h-8 w-8 shrink-0 ${status === "active" ? "text-lime-600" : "text-amber-600"}`}
          aria-hidden
        />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {status === "active"
              ? "Valid badge"
              : status === "revoked"
                ? "Revoked badge"
                : "Expired badge"}
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {status === "active"
              ? `Issued ${formatBadgeDate(badge.issuedAt)}, valid until ${formatBadgeDate(badge.expiresAt)}.`
              : status === "revoked"
                ? `This badge was revoked by its owner${badge.revokedAt ? ` on ${formatBadgeDate(badge.revokedAt)}` : ""} and should no longer be relied on.`
                : `This badge expired on ${formatBadgeDate(badge.expiresAt)}. Ask the holder for a current badge.`}
          </p>
        </div>
      </header>

      <BadgeCard
        displayName={badge.displayName}
        generalScore={badge.generalScore}
        industryScores={badge.industryScores}
        threshold={badge.threshold}
        badge={badge}
      />

      <section className="mt-6 rounded-2xl border p-5 text-sm leading-6">
        <h2 className="font-semibold">How to read this badge</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>
            The general score averages the holder&apos;s scored practice applications and mock
            interviews on Badgester.
          </li>
          <li>
            Every industry scoring at or above {badge.threshold}/100 is listed — not just the best
            one.
          </li>
          <li>Badges expire 12 months after issue and can be revoked by the holder.</li>
          <li>
            Credential ID <span className="break-all font-mono text-xs">{badge.slug}</span>
            {badge.vc
              ? " · This badge carries a signed Open Badges credential (download below)."
              : " · This page is the verification source of truth."}
          </li>
        </ul>
        <p className="mt-3 text-muted-foreground">{BADGE_DISCLAIMER}</p>
      </section>

      <div className="mt-6 print:hidden">
        <BadgeShare
          badge={badge}
          verifyUrl={badgeVerifyUrl(badge.slug, origin)}
          showLinkedIn={false}
        />
      </div>
    </div>
  );
}
